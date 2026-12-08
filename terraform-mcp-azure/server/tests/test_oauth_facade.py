"""OAuth facade for "Dynamic discovery": an MCP client that knows only the server URL must be able to
discover, register, authorize and get a token - and nothing here may become an open redirect, a secret
leak, or a way around token validation."""
import base64
import hashlib
import io
import json
from urllib.parse import parse_qs, urlsplit

import pytest
from starlette.testclient import TestClient

import server
from conftest import ALICE, CONNECTOR, FakeTerraform, jwt_settings, mint, signing_key
from tfmcp.config import ConfigError
from tfmcp.oauth_facade import describe_uri, power_platform_redirect
from tfmcp.storage import MemoryStore

BASE = "https://mcp.contoso.example"
REDIRECT = "https://global.consent.azure-apim.net/redirect"
SECRET = "s3cr3t~Connector.Value-0123456789"
SCOPE = "api://mcp-api/access_as_user"
HEAD = {"Accept": "application/json, text/event-stream", "Content-Type": "application/json"}
TENANT_URL = "https://login.microsoftonline.com/22222222-2222-2222-2222-222222222222/oauth2/v2.0"
STATE_KEY = "k" * 20 + "0123456789abcdef0123456789abcdef"
CALLBACK = f"{BASE}/oauth/callback"
PER_CONNECTOR = "https://global.consent.azure-apim.net/redirect/cr1a2-5fazure-20terraform-20mcp-5f0123456789abcdef"
REGIONAL = "https://europe-002.consent.azure-apim.net/redirect/cr1a2_azure-terraform.mcp"
DYN = dict(CONNECTOR_AUTH="dynamic", PUBLIC_BASE_URL=BASE, CONNECTOR_CLIENT_ID=CONNECTOR, CONNECTOR_CLIENT_SECRET=SECRET, OAUTH_SCOPE=SCOPE,
           FACADE_STATE_KEY=STATE_KEY)


class Entra:
    """Stands in for Entra's token endpoint."""

    def __init__(self):
        self.calls, self.answer, self.down = [], None, False

    def __call__(self, url, form):
        if self.down:
            raise TimeoutError(f"timeout talking to idp with {form['client_secret']}")
        self.calls.append((url, dict(form)))
        if self.answer:
            return self.answer
        return 200, {"token_type": "Bearer", "expires_in": 3599, "access_token": mint(ALICE), "refresh_token": "rt-abc",
                     "scope": SCOPE, "client_secret": "must-not-pass", "foo": "bar"}


class Clock:
    def __init__(self):
        self.shift = 0.0

    def __call__(self):
        import time
        return time.time() + self.shift


def make(**over):
    class C:
        pass
    x = C()
    x.settings = jwt_settings(TFMCP_ROLE="frontend", **{**DYN, **over})
    x.rt = server.build(x.settings, data=MemoryStore(), state=MemoryStore(), audit_store=MemoryStore(), control=MemoryStore(),
                        tf=FakeTerraform(), price_fetch=lambda u, p: {"Items": []})
    x.log = io.StringIO()
    x.rt.audit.stream = x.log
    x.entra = Entra()
    x.clock = Clock()
    x.app = server.create_app(x.rt, fetch_jwks=lambda: signing_key()[1], oauth_post=x.entra, oauth_clock=x.clock)
    return x


def events(x, kind=None):
    out = [json.loads(line) for line in x.log.getvalue().splitlines()]
    return [e for e in out if kind is None or e["type"] == kind]


def sign_in(x, redirect=REDIRECT, state="st-123", entra_code="entra-code-1", **entra_answer):
    """/authorize -> (Entra, played by the test) -> /oauth/callback. Returns the callback response."""
    r = x.http.get("/authorize", params=auth_params(redirect_uri=redirect, state=state))
    assert r.status_code == 302, r.text
    q = {k: v[0] for k, v in parse_qs(urlsplit(r.headers["location"]).query).items()}
    assert q["redirect_uri"] == CALLBACK
    back = entra_answer or {"code": entra_code}
    return x.http.get("/oauth/callback", params={**back, "state": q["state"]})


def client_code(x, redirect=REDIRECT, entra_code="entra-code-1"):
    r = sign_in(x, redirect=redirect, entra_code=entra_code)
    assert r.status_code == 302, r.text
    return parse_qs(urlsplit(r.headers["location"]).query)["code"][0]


@pytest.fixture
def c():
    x = make()
    with TestClient(x.app, follow_redirects=False) as client:
        x.http = client
        yield x


def pkce():
    verifier = "v" * 64
    return verifier, base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()


def auth_params(**over):
    p = {"client_id": CONNECTOR, "redirect_uri": REDIRECT, "response_type": "code", "state": "st-123",
         "code_challenge": pkce()[1], "code_challenge_method": "S256"}
    p.update(over)
    return {k: v for k, v in p.items() if v is not None}


def token_form(**over):
    f = {"grant_type": "authorization_code", "client_id": CONNECTOR, "code": "code-xyz", "redirect_uri": REDIRECT, "code_verifier": pkce()[0]}
    f.update(over)
    return {k: v for k, v in f.items() if v is not None}


def test_full_discovery_flow_like_an_mcp_client(c):
    # 1. the client knows only the URL
    r = c.http.post("/mcp", headers=HEAD, json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
    assert r.status_code == 401
    www = r.headers["www-authenticate"]
    assert www == f'Bearer resource_metadata="{BASE}/.well-known/oauth-protected-resource", scope="{SCOPE}"'
    # 2. protected-resource metadata -> authorization server
    prm = c.http.get("/.well-known/oauth-protected-resource").json()
    assert prm == c.http.get("/.well-known/oauth-protected-resource/mcp").json()
    assert prm["resource"] == f"{BASE}/mcp" and prm["authorization_servers"] == [BASE] and prm["bearer_methods_supported"] == ["header"]
    # 3. authorization-server metadata (both discovery styles + OIDC name)
    meta = c.http.get("/.well-known/oauth-authorization-server").json()
    assert meta == c.http.get("/.well-known/openid-configuration").json() == c.http.get("/.well-known/oauth-authorization-server/mcp").json()
    assert meta["issuer"] == BASE and meta["authorization_endpoint"] == f"{BASE}/authorize" and meta["token_endpoint"] == f"{BASE}/token"
    assert meta["registration_endpoint"] == f"{BASE}/register" and meta["code_challenge_methods_supported"] == ["S256"]
    assert "none" in meta["token_endpoint_auth_methods_supported"] and meta["response_types_supported"] == ["code"]
    assert meta["grant_types_supported"] == ["authorization_code", "refresh_token"]
    # 4. dynamic client registration - with the per-connector redirect URI Copilot Studio really sends
    reg = c.http.post("/register", json={"client_name": "MCP client", "redirect_uris": [PER_CONNECTOR], "token_endpoint_auth_method": "none"})
    assert reg.status_code == 201 and reg.headers["cache-control"] == "no-store"
    body = reg.json()
    assert body["client_id"] == CONNECTOR and body["token_endpoint_auth_method"] == "none" and body["redirect_uris"] == [PER_CONNECTOR]
    assert "client_secret" not in body and SECRET not in reg.text and STATE_KEY not in reg.text
    assert body["client_name"] == "MCP client" and body["grant_types"] == ["authorization_code", "refresh_token"] and body["response_types"] == ["code"]
    assert body["scope"] == f"{SCOPE} offline_access" and isinstance(body["client_id_issued_at"], int)
    # 5. authorize -> redirect to Entra for OUR tenant with forced scope and PKCE; 'resource' dropped.
    #    Entra is sent back to OUR callback (the one URI registered in Entra); the client's URI and state are inside a signed state
    r = c.http.get("/authorize", params=auth_params(redirect_uri=PER_CONNECTOR, scope="https://graph.microsoft.com/.default openid", resource=f"{BASE}/mcp"))
    assert r.status_code == 302
    loc = urlsplit(r.headers["location"])
    q = {k: v[0] for k, v in parse_qs(loc.query).items()}
    assert f"{loc.scheme}://{loc.netloc}{loc.path}" == f"{TENANT_URL}/authorize"
    signed = q.pop("state")
    assert q == {"client_id": CONNECTOR, "response_type": "code", "redirect_uri": CALLBACK, "response_mode": "query",
                 "scope": f"{SCOPE} offline_access", "code_challenge": pkce()[1], "code_challenge_method": "S256"}
    assert signed != "st-123" and STATE_KEY not in signed
    # 5b. the user signs in; Entra redirects the browser to our callback, which sends it on to the client's own URI
    r = c.http.get("/oauth/callback", params={"code": "entra.code-1", "state": signed, "session_state": "x"})
    assert r.status_code == 302 and r.headers["cache-control"] == "no-store"
    loc = urlsplit(r.headers["location"])
    assert f"{loc.scheme}://{loc.netloc}{loc.path}" == PER_CONNECTOR
    back = {k: v[0] for k, v in parse_qs(loc.query).items()}
    assert set(back) == {"code", "state"} and back["state"] == "st-123" and back["code"] != "entra.code-1"
    # 6. token: proxied to the fixed Entra URL with the secret added server-side and OUR callback as redirect_uri
    r = c.http.post("/token", data=token_form(code=back["code"], redirect_uri=PER_CONNECTOR, resource=f"{BASE}/mcp",
                                              scope="https://graph.microsoft.com/.default"))
    assert r.status_code == 200 and r.headers["cache-control"] == "no-store"
    tok = r.json()
    assert set(tok) == {"access_token", "token_type", "expires_in", "refresh_token", "scope"}       # unknown fields are not passed on
    url, sent = c.entra.calls[0]
    assert url == f"{TENANT_URL}/token"
    assert sent == {"client_id": CONNECTOR, "client_secret": SECRET, "grant_type": "authorization_code", "code": "entra.code-1",
                    "redirect_uri": CALLBACK, "code_verifier": pkce()[0], "scope": f"{SCOPE} offline_access"}
    # 7. the token works on /mcp
    r = c.http.post("/mcp", headers={**HEAD, "Authorization": "Bearer " + tok["access_token"]}, json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
    assert r.status_code == 200 and len(r.json()["result"]["tools"]) == 8
    # refresh
    r = c.http.post("/token", data={"grant_type": "refresh_token", "client_id": CONNECTOR, "refresh_token": "rt-abc", "scope": "anything"})
    assert r.status_code == 200 and c.entra.calls[1][1] == {"client_id": CONNECTOR, "client_secret": SECRET, "grant_type": "refresh_token",
                                                            "refresh_token": "rt-abc", "scope": f"{SCOPE} offline_access"}


def test_no_tool_is_reachable_without_a_valid_token(c):
    for headers in ({}, {"Authorization": "Bearer not-a-jwt"}, {"Authorization": "Bearer " + mint(ALICE, aud="api://other")},
                    {"Authorization": "Bearer " + mint(ALICE, azp="another-client")}, {"X-MS-CLIENT-PRINCIPAL-ID": ALICE.oid, "X-MS-CLIENT-PRINCIPAL-NAME": "alice"}):
        for method, params in (("tools/list", None), ("tools/call", {"name": "whoami", "arguments": {}}), ("initialize", {})):
            body = {"jsonrpc": "2.0", "id": 1, "method": method, **({"params": params} if params is not None else {})}
            r = c.http.post("/mcp", headers={**HEAD, **headers}, json=body)
            assert r.status_code == 401 and "resource_metadata=" in r.headers["www-authenticate"]
            assert ('error="invalid_token"' in r.headers["www-authenticate"]) == ("Authorization" in headers)
    assert c.http.get("/mcp").status_code == 401 and c.http.delete("/mcp").status_code == 401


@pytest.mark.parametrize("uri", ["https://evil.example/redirect", "https://global.consent.azure-apim.net/redirect/../evil",
                                 "https://global.consent.azure-apim.net/redirect?x=1", "https://global.consent.azure-apim.net/redirect#frag",
                                 "https://global.consent.azure-apim.net.evil.example/redirect", "http://global.consent.azure-apim.net/redirect",
                                 "https://GLOBAL.consent.azure-apim.net/redirect", "https://global.consent.azure-apim.net/redirect/",
                                 "javascript:alert(1)", "//evil.example", "",
                                 # look-alikes of the Power Platform consent host
                                 "https://consent.azure-apim.net.evil.com/redirect", "https://evil-consent.azure-apim.net/redirect",
                                 "https://consent.azure-apim.net/redirect", "https://a.b.consent.azure-apim.net/redirect",
                                 "https://global.consent.azure-apim.net.evil.com/redirect/x", "https://global.consent.azure-apim.netx/redirect",
                                 "https://global.consent.azure-apim.net:8443/redirect", "https://global.consent.azure-apim.net:443/redirect",
                                 "https://user@global.consent.azure-apim.net/redirect", "https://global.consent.azure-apim.net@evil.com/redirect",
                                 "https://evil.com#@global.consent.azure-apim.net/redirect", "https://evil.com/?global.consent.azure-apim.net/redirect",
                                 "https://evil.com\\@global.consent.azure-apim.net/redirect", "https://global.consent.azure-apim.net\\.evil.com/redirect",
                                 # path tricks
                                 "https://global.consent.azure-apim.net/redirect/..", "https://global.consent.azure-apim.net/redirect/.",
                                 "https://global.consent.azure-apim.net/redirect/a/b", "https://global.consent.azure-apim.net/redirect/a/",
                                 "https://global.consent.azure-apim.net/redirect/%2e%2e", "https://global.consent.azure-apim.net/redirect%2Fx",
                                 "https://global.consent.azure-apim.net/redirect/a%2Fb", "https://global.consent.azure-apim.net/redirect/a;b",
                                 "https://global.consent.azure-apim.net/redirectx", "https://global.consent.azure-apim.net//redirect",
                                 "https://global.consent.azure-apim.net/Redirect", "https://global.consent.azure-apim.net/redirect/" + "a" * 129,
                                 "https://global.consent.azure-apim.net/redirect/a b", "https://global.consent.azure-apim.net/redirect\n",
                                 "https://global.consent.azure-apim.net/redirect/x\n", " https://global.consent.azure-apim.net/redirect",
                                 # upper case, IDN and unicode look-alikes, odd labels
                                 "HTTPS://global.consent.azure-apim.net/redirect", "https://Europe-002.consent.azure-apim.net/redirect",
                                 "https://glob\u0430l.consent.azure-apim.net/redirect", "https://global.consent.azure-apim\uff0enet/redirect",
                                 "https://global.consent.\u0430zure-apim.net/redirect", "https://global\u3002consent.azure-apim.net/redirect",
                                 "https://-bad.consent.azure-apim.net/redirect", "https://bad-.consent.azure-apim.net/redirect",
                                 "https://.consent.azure-apim.net/redirect", "https://" + "a" * 64 + ".consent.azure-apim.net/redirect",
                                 "https://global.consent.azure-apim.net./redirect", "https://[::1]/redirect", "https://global_x.consent.azure-apim.net/redirect"])
def test_redirect_uri_must_match_exactly_everywhere(c, uri):
    r = c.http.post("/register", json={"redirect_uris": [REDIRECT, uri]})
    assert r.status_code == 400 and r.json()["error"] == "invalid_redirect_uri"
    assert not c.settings.redirect_policy == "exact" and not power_platform_redirect(uri)
    r = c.http.get("/authorize", params=auth_params(redirect_uri=uri))
    assert r.status_code == 400 and "location" not in r.headers            # never redirects to an unknown place
    r = c.http.post("/token", data=token_form(redirect_uri=uri))
    assert r.status_code == 400 and r.json()["error"] == "invalid_grant" and c.entra.calls == []
    assert len(events(c, "oauth_rejected")) == 3 and all(e["refused_redirect_uris"] == [describe_uri(uri)] for e in events(c, "oauth_rejected"))


@pytest.mark.parametrize("over,error", [
    (dict(client_id="someone-else"), "invalid_client"),
    (dict(response_type="token"), "unsupported_response_type"),
    (dict(code_challenge=None), "invalid_request"),
    (dict(code_challenge_method="plain"), "invalid_request"),
    (dict(code_challenge_method=None), "invalid_request"),
    (dict(code_challenge="short"), "invalid_request"),
    (dict(state="s" * 2049), "invalid_request"),
])
def test_authorize_rejects_bad_requests_without_redirecting(c, over, error):
    r = c.http.get("/authorize", params=auth_params(**over))
    assert r.status_code == 400 and r.json()["error"] == error and "location" not in r.headers


def test_authorize_never_redirects_anywhere_but_entra(c):
    two = c.http.get(f"/authorize?client_id={CONNECTOR}&redirect_uri={REDIRECT}&redirect_uri=https://evil.example&response_type=code"
                     f"&state=s&code_challenge={pkce()[1]}&code_challenge_method=S256")
    assert two.status_code == 400
    for extra in ({"authorization_endpoint": "https://evil.example"}, {"tenant": "common"}, {"domain_hint": "evil.example"},
                  {"client_secret": "x"}, {"response_mode": "form_post"}, {"prompt": "<script>"}, {"nonce": "n"}):
        r = c.http.get("/authorize", params={**auth_params(), **extra})
        assert r.status_code == 302 and r.headers["location"].startswith(f"{TENANT_URL}/authorize?")
        assert not set(extra) & set(parse_qs(urlsplit(r.headers["location"]).query)) - {"response_mode"}
        assert "evil.example" not in r.headers["location"] and "script" not in r.headers["location"]
        assert parse_qs(urlsplit(r.headers["location"]).query)["redirect_uri"] == [CALLBACK]
    ok = c.http.get("/authorize", params={**auth_params(), "prompt": "login", "login_hint": "alice@contoso.com"})
    assert "prompt=login" in ok.headers["location"] and "login_hint=alice%40contoso.com" in ok.headers["location"]


def test_urls_come_from_configuration_not_from_the_host_header(c):
    spoof = {"Host": "evil.example", "X-Forwarded-Host": "evil.example", "X-Forwarded-Proto": "http", "Forwarded": "host=evil.example"}
    texts = [c.http.get("/.well-known/oauth-protected-resource", headers=spoof).text,
             c.http.get("/.well-known/oauth-authorization-server", headers=spoof).text,
             c.http.post("/mcp", headers={**HEAD, **spoof}, json={}).headers["www-authenticate"],
             c.http.get("/authorize", params=auth_params(), headers=spoof).headers["location"]]
    assert all("evil.example" not in t for t in texts) and BASE in texts[0] and BASE in texts[2]


def test_token_endpoint_input_handling(c):
    assert c.http.post("/token", json=token_form()).status_code == 415                               # wrong content type
    assert c.http.post("/token", data=token_form(client_id="other")).json()["error"] == "invalid_client"
    assert c.http.post("/token", data=token_form(grant_type="client_credentials")).json()["error"] == "unsupported_grant_type"
    assert c.http.post("/token", data=token_form(grant_type="password", username="a", password="b")).json()["error"] == "unsupported_grant_type"
    assert c.http.post("/token", data=token_form(code_verifier=None)).json()["error"] == "invalid_request"
    assert c.http.post("/token", data=token_form(code=None)).json()["error"] == "invalid_request"
    assert c.http.post("/token", data={"grant_type": "refresh_token", "client_id": CONNECTOR}).json()["error"] == "invalid_request"
    big = c.http.post("/token", data=token_form(code="A" * 9000))
    assert big.status_code == 413 and c.entra.calls == []
    assert c.http.post("/register", content=b"x" * 9000, headers={"Content-Type": "application/json"}).status_code == 413
    assert c.http.post("/register", data={"redirect_uris": REDIRECT}).status_code == 415
    assert c.http.post("/register", json=["not", "an", "object"]).status_code == 400
    assert c.http.get("/token").status_code == 405 and c.http.get("/register").status_code == 405 and c.http.post("/authorize").status_code == 405


def test_entra_errors_and_outages_are_mapped_without_leaking(c):
    code = client_code(c)
    c.entra.answer = (400, {"error": "invalid_grant", "error_description": "AADSTS70008: The provided authorization code has expired.", "trace_id": "t", "correlation_id": "x"})
    r = c.http.post("/token", data=token_form(code=code))
    assert r.status_code == 400 and r.json() == {"error": "invalid_grant", "error_description": "The authorization code or refresh token has expired: "
                                                 "sign in again (create the connection again). Entra ID said: AADSTS70008: The provided authorization code has expired."}
    assert events(c, "oauth_token")[-1]["aadsts"] == "AADSTS70008" and "trace_id" not in r.text
    c.entra.answer = (500, {"unexpected": True})
    assert c.http.post("/token", data=token_form(code=code)).json()["error"] == "server_error"
    c.entra.answer = (200, {"token_type": "Bearer"})                       # 200 without a token is not success
    assert c.http.post("/token", data=token_form(code=code)).status_code == 400
    c.entra.down = True
    r = c.http.post("/token", data=token_form(code=code))
    assert r.status_code == 503 and r.json()["error"] == "temporarily_unavailable" and SECRET not in r.text
    assert SECRET not in c.log.getvalue()


def test_secret_codes_and_tokens_never_appear_in_responses_logs_or_audit(c):
    responses = [c.http.get(p).text for p in ("/.well-known/oauth-protected-resource", "/.well-known/oauth-authorization-server", "/.well-known/openid-configuration")]
    responses.append(c.http.post("/register", json={"redirect_uris": [REDIRECT]}).text)
    responses.append(c.http.get("/authorize", params=auth_params()).headers["location"])
    code = client_code(c, entra_code="super-secret-code")
    t = c.http.post("/token", data=token_form(code=code, code_verifier="V" * 50))
    assert t.status_code == 200 and c.entra.calls[-1][1]["code"] == "super-secret-code"
    responses.append(t.text)
    responses.append(c.http.post("/token", data=token_form(client_id="x", code="super-secret-code")).text)
    c.entra.answer = (400, {"error": "invalid_client", "error_description": f"bad secret {SECRET}"})    # even if the IdP echoed it
    c.rt.audit.emit({"type": "x", "note": f"someone logged {SECRET}"})
    log = c.log.getvalue()
    blobs = "".join(v[0].decode() for v in c.rt.audit.store._data.values())
    for text in responses + [log, blobs]:
        assert SECRET not in text and STATE_KEY not in text
    for text in (log, blobs):
        assert "super-secret-code" not in text and "rt-abc" not in text and t.json()["access_token"] not in text and "V" * 50 not in text
    events = [json.loads(line) for line in log.splitlines()]
    assert {"oauth_client_registered", "oauth_token", "oauth_rejected", "oauth_callback"} <= {e["type"] for e in events}
    assert "repr" not in repr(c.settings) or SECRET not in repr(c.settings)
    assert SECRET not in repr(c.settings) and STATE_KEY not in repr(c.settings)


def test_rate_limits_per_client_address(c):
    codes = [c.http.post("/register", json={"redirect_uris": [REDIRECT]}, headers={"X-Forwarded-For": "203.0.113.9"}).status_code for _ in range(32)]
    assert codes[:30] == [201] * 30 and codes[30:] == [429, 429]
    assert c.http.post("/register", json={"redirect_uris": [REDIRECT]}, headers={"X-Forwarded-For": "203.0.113.10"}).status_code == 201
    code = client_code(c)
    # many users share the few Power Platform addresses: 300 token requests a minute from one address must pass
    codes = [c.http.post("/token", data=token_form(code=code), headers={"X-Forwarded-For": "203.0.113.9"}).status_code for _ in range(302)]
    assert codes.count(200) == 300 and codes[-1] == 429
    assert any(json.loads(line)["type"] == "oauth_rate_limited" for line in c.log.getvalue().splitlines())


def test_manual_mode_exposes_none_of_this_and_approval_service_is_unaffected():
    manual = server.build(jwt_settings(TFMCP_ROLE="frontend"), data=MemoryStore(), state=MemoryStore(), audit_store=MemoryStore(),
                          control=MemoryStore(), tf=FakeTerraform())
    manual.audit.stream = io.StringIO()
    with TestClient(server.create_app(manual, fetch_jwks=lambda: signing_key()[1])) as http:
        for path in ("/.well-known/oauth-protected-resource", "/.well-known/oauth-authorization-server", "/authorize", "/oauth/callback"):
            assert http.get(path).status_code == 401
        assert http.post("/register", json={}).status_code == 401 and http.post("/token", data={}).status_code == 401
        assert http.post("/mcp", json={}).headers["www-authenticate"] == "Bearer"
    back = server.build(jwt_settings(TFMCP_ROLE="approval", **DYN), data=MemoryStore(), state=MemoryStore(), audit_store=MemoryStore(),
                        control=MemoryStore(), tf=FakeTerraform())
    back.audit.stream = io.StringIO()
    with TestClient(server.create_app(back, fetch_jwks=lambda: signing_key()[1])) as http:
        assert http.get("/.well-known/oauth-authorization-server").status_code == 404 and http.post("/token", data={}).status_code == 404
        assert http.get("/oauth/callback?code=x&state=y").status_code == 404
        assert http.get("/api/pending", headers={"Authorization": "Bearer " + mint(ALICE)}).status_code == 401     # MCP-audience token still useless here


def test_dynamic_mode_configuration_is_validated():
    for bad in (dict(PUBLIC_BASE_URL="http://mcp.contoso.example"), dict(PUBLIC_BASE_URL="https://mcp.contoso.example/path"),
                dict(PUBLIC_BASE_URL=""), dict(CONNECTOR_CLIENT_SECRET=""), dict(OAUTH_SCOPE=""), dict(AUTH_MODE="easyauth"),
                dict(REDIRECT_URIS="https://*.example.com/cb"), dict(REDIRECT_URIS="http://example.com/cb"),
                dict(REDIRECT_URIS="https://example.com/cb#x"), dict(REDIRECT_URIS="https://example.com/cb?a=1"), dict(CONNECTOR_AUTH="magic"),
                dict(FACADE_STATE_KEY=""), dict(FACADE_STATE_KEY="too-short"), dict(REDIRECT_POLICY="any"), dict(REDIRECT_POLICY="*")):
        with pytest.raises(ConfigError):
            jwt_settings(**{**DYN, **bad})
    s = jwt_settings(**{**DYN, "REDIRECT_URIS": "https://a.example/cb, https://b.example/cb", "PUBLIC_BASE_URL": ""},
                     CONTAINER_APP_NAME="ca-x", CONTAINER_APP_ENV_DNS_SUFFIX="happy.eastus2.azurecontainerapps.io")
    assert s.redirect_uris == ["https://a.example/cb", "https://b.example/cb"] and s.public_base_url == "https://ca-x.happy.eastus2.azurecontainerapps.io"


@pytest.mark.parametrize("uri", [REDIRECT, PER_CONNECTOR, REGIONAL, "https://unitedstates-002.consent.azure-apim.net/redirect",
                                 "https://global.consent.azure-apim.net/redirect/a", "https://global.consent.azure-apim.net/redirect/" + "a" * 128,
                                 "https://global.consent.azure-apim.net/redirect/shared_azure-2dterraform-2dmcp-5f1234.v2"])
def test_power_platform_redirect_family_is_accepted_end_to_end(c, uri):
    assert c.settings.redirect_policy == "power-platform" and power_platform_redirect(uri)
    assert c.http.post("/register", json={"redirect_uris": [uri]}).status_code == 201
    code = client_code(c, redirect=uri)
    assert c.http.post("/token", data=token_form(code=code, redirect_uri=uri)).status_code == 200
    assert c.entra.calls[0][1]["redirect_uri"] == CALLBACK and c.entra.calls[0][1]["code"] == "entra-code-1"


def test_exact_policy_accepts_only_the_listed_uris():
    x = make(REDIRECT_POLICY="exact", REDIRECT_URIS=f"{REDIRECT},https://copilot.example/cb")
    with TestClient(x.app, follow_redirects=False) as x.http:
        for uri in (REDIRECT, "https://copilot.example/cb"):
            assert x.http.post("/register", json={"redirect_uris": [uri]}).status_code == 201
            assert x.http.get("/authorize", params=auth_params(redirect_uri=uri)).status_code == 302
        for uri in (PER_CONNECTOR, REGIONAL, "https://copilot.example/cb/x"):
            r = x.http.post("/register", json={"redirect_uris": [uri]})
            assert r.status_code == 400 and r.json()["error"] == "invalid_redirect_uri" and "policy 'exact'" in r.json()["error_description"]
            assert x.http.get("/authorize", params=auth_params(redirect_uri=uri)).status_code == 400
            assert x.http.post("/token", data=token_form(redirect_uri=uri)).json()["error"] == "invalid_grant"
    # the extra URIs also work under the default policy
    y = make(REDIRECT_URIS=f"{REDIRECT},https://copilot.example/cb")
    with TestClient(y.app, follow_redirects=False) as y.http:
        assert y.http.post("/register", json={"redirect_uris": ["https://copilot.example/cb", PER_CONNECTOR]}).status_code == 201


def test_refused_redirect_uri_is_shown_first_and_logged_without_query_or_secrets(c):
    nasty = "https://user:pw@evil.example:8443/cb/<script>?code=topsecret&x=1#frag"
    for r in (c.http.post("/register", json={"redirect_uris": [nasty]}), c.http.get("/authorize", params=auth_params(redirect_uri=nasty)),
              c.http.post("/token", data=token_form(redirect_uri=nasty))):
        text = r.json()["error_description"]
        assert r.status_code == 400 and text.startswith("https://evil.example:8443/cb/_script_ is not an allowed redirect_uri")
        assert "topsecret" not in r.text and "pw@" not in r.text and "frag" not in r.text and "<" not in text
        assert "-ExtraRedirectUris" in text
    rejected = events(c, "oauth_rejected")
    assert [e["endpoint"] for e in rejected] == ["register", "authorize", "token"]
    for e in rejected:
        assert e["refused_redirect_uris"] == ["https://evil.example:8443/cb/_script_"] and e["redirect_policy"] == "power-platform"
    assert "topsecret" not in c.log.getvalue() and "pw@" not in c.log.getvalue()
    # odd input never breaks the answer
    assert describe_uri(None) == "(not a string)" and describe_uri("") == "(empty)" and describe_uri("https://[bad/x?q=1") == "https://[bad/x"
    assert len(describe_uri("https://a.example/" + "a" * 900)) == 203 and describe_uri("ht\x00tp s://x\u202e/é") == "ht_tp_s://x_/_"
    r = c.http.post("/register", json={"redirect_uris": [{"a": 1}, 5, "https://evil.example/a", "https://evil.example/b", "https://evil.example/c"]})
    assert r.status_code == 400 and r.json()["error_description"].startswith("(not a string), (not a string), https://evil.example/a is not")
    assert c.http.post("/register", json={"redirect_uris": [REDIRECT] * 21}).status_code == 400
    r = c.http.post("/register", json={"redirect_uris": ["https://GLOBAL.consent.azure-apim.net:443/redirect/X"]})
    assert r.json()["error_description"].startswith("https://GLOBAL.consent.azure-apim.net:443/redirect/X is not")      # shown as written


def _state_of(c, **over):
    r = c.http.get("/authorize", params=auth_params(**over))
    assert r.status_code == 302
    return parse_qs(urlsplit(r.headers["location"]).query)["state"][0]


def _forge(payload: dict, key: str) -> str:
    import hmac
    body = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode()).rstrip(b"=").decode()
    mac = base64.urlsafe_b64encode(hmac.new(key.encode(), ("authorize-state\n" + body).encode(), hashlib.sha256).digest()).rstrip(b"=").decode()
    return f"{body}.{mac}"


def _payload(state: str) -> dict:
    body = state.split(".")[0]
    return json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))


def test_callback_only_redirects_with_a_valid_signed_state(c):
    good = _state_of(c, redirect_uri=PER_CONNECTOR)
    data = _payload(good)
    assert data["ru"] == PER_CONNECTOR and data["st"] == "st-123" and data["cid"] == CONNECTOR and data["exp"] - data["iat"] == 600
    assert data["cc"] == hashlib.sha256(pkce()[1].encode()).hexdigest()[:32]
    body, mac = good.split(".")
    evil = {**data, "ru": "https://evil.example/cb"}
    other = _state_of(c, redirect_uri=REDIRECT)
    bad_states = [
        "", "x", "a.b", "a.b.c", body, body + ".", "." + mac, good[:-2] + ("AA" if not good.endswith("AA") else "BB"),
        body[:-2] + ("AA" if not body.endswith("AA") else "BB") + "." + mac,
        _forge(evil, "another-key-another-key-another-key-0000"),            # attacker signs with a key of their own
        _forge(evil, STATE_KEY).split(".")[0] + "." + mac,                    # new payload, old signature
        body + "." + other.split(".")[1],                                     # signature of a state for another redirect URI
        _forge({**data, "cid": "someone-else"}, STATE_KEY),                   # correctly signed but for another client
        _forge({**data, "v": 2}, STATE_KEY), _forge({**data, "exp": data["exp"] + 86400}, STATE_KEY),     # wrong version / stretched lifetime
        _forge({**data, "st": 5}, STATE_KEY), _forge(["not", "a", "dict"], STATE_KEY), "st-123", "A" * 7000,
    ]
    for state in bad_states:
        for extra in ({"code": "c"}, {"error": "access_denied"}):
            r = c.http.get("/oauth/callback", params={**extra, "state": state})
            assert r.status_code == 400 and "location" not in r.headers and r.json()["error"] == "invalid_request", state
    assert c.http.get("/oauth/callback", params={"code": "c"}).status_code == 400                          # no state at all
    assert c.http.get(f"/oauth/callback?code=c&state={good}&state={good}").status_code == 400            # two states
    assert c.http.get("/oauth/callback", params={"state": good}).status_code == 400                        # neither code nor error
    assert c.http.get(f"/oauth/callback?code=a&code=b&state={good}").status_code == 400
    assert c.http.get("/oauth/callback", params={"state": good, "code": "A" * 5000}).status_code == 400
    assert c.http.post("/oauth/callback", data={"state": good, "code": "c"}).status_code == 405
    # request parameters cannot steer the target: only the signed redirect URI counts
    r = c.http.get("/oauth/callback", params={"code": "c", "state": good, "redirect_uri": "https://evil.example/cb", "ru": "https://evil.example"},
                   headers={"Host": "evil.example", "X-Forwarded-Host": "evil.example", "Referer": "https://evil.example/"})
    assert r.status_code == 302 and r.headers["location"].startswith(PER_CONNECTOR + "?code=") and "evil.example" not in r.headers["location"]
    assert r.headers["referrer-policy"] == "no-referrer"
    assert SECRET not in c.log.getvalue() and STATE_KEY not in c.log.getvalue()


def test_state_expires_after_ten_minutes(c):
    state = _state_of(c)
    c.clock.shift = 599
    assert c.http.get("/oauth/callback", params={"code": "c", "state": state}).status_code == 302
    c.clock.shift = 601
    r = c.http.get("/oauth/callback", params={"code": "c", "state": state})
    assert r.status_code == 400 and "expired" in r.json()["error_description"] and "location" not in r.headers
    c.clock.shift = -120                                                        # a state "from the future" is not accepted either
    assert c.http.get("/oauth/callback", params={"code": "c", "state": state}).status_code == 400


def test_state_signed_with_another_key_or_for_a_stricter_policy_is_refused(c):
    state = _state_of(c, redirect_uri=PER_CONNECTOR)
    other = make(FACADE_STATE_KEY="z" * 40)                                      # e.g. after -RotateFacadeKey
    with TestClient(other.app, follow_redirects=False) as http:
        assert http.get("/oauth/callback", params={"code": "c", "state": state}).status_code == 400
    strict = make(REDIRECT_POLICY="exact")                                      # same key, policy tightened in the meantime
    with TestClient(strict.app, follow_redirects=False) as http:
        r = http.get("/oauth/callback", params={"code": "c", "state": state})
        assert r.status_code == 400 and "location" not in r.headers and r.json()["error_description"].startswith(PER_CONNECTOR)


def test_callback_passes_identity_provider_errors_on_safely(c):
    r = sign_in(c, redirect=PER_CONNECTOR, state="client state/1&x=y", error="access_denied",
                error_description="AADSTS65004: User declined to consent.\r\nSet-Cookie: x=1 \u202e<b>", code="must-not-pass", extra="x")
    assert r.status_code == 302 and "\r" not in r.headers["location"] and "\n" not in r.headers["location"]
    loc = urlsplit(r.headers["location"])
    assert f"{loc.scheme}://{loc.netloc}{loc.path}" == PER_CONNECTOR
    q = {k: v[0] for k, v in parse_qs(loc.query).items()}
    assert set(q) == {"error", "error_description", "state"} and q["error"] == "access_denied" and q["state"] == "client state/1&x=y"
    assert q["error_description"] == "AADSTS65004: User declined to consent.  Set-Cookie: x=1  <b>"
    r = sign_in(c, error="https://evil.example/?x", error_description="d" * 5000)
    q = {k: v[0] for k, v in parse_qs(urlsplit(r.headers["location"]).query).items()}
    assert q["error"] == "server_error" and len(q["error_description"]) == 300 and r.headers["location"].startswith(REDIRECT + "?")
    assert [e["outcome"] for e in events(c, "oauth_callback")] == ["error", "error"]


def test_code_is_bound_to_the_redirect_uri_used_at_authorize(c):
    code = client_code(c, redirect=PER_CONNECTOR, entra_code="entra.code.with.dots")
    assert code.startswith("f1.") and code.endswith(".entra.code.with.dots")
    # the same code with another (allowed) redirect URI, a bare Entra code, or a changed code is refused before Entra is asked
    for form in (token_form(code=code, redirect_uri=REDIRECT), token_form(code=code, redirect_uri=REGIONAL),
                 token_form(code="entra.code.with.dots", redirect_uri=PER_CONNECTOR), token_form(code=code + "x", redirect_uri=PER_CONNECTOR),
                 token_form(code="f1..entra.code.with.dots", redirect_uri=PER_CONNECTOR), token_form(code="f1.abc.", redirect_uri=PER_CONNECTOR)):
        r = c.http.post("/token", data=form)
        assert r.status_code == 400 and r.json()["error"] == "invalid_grant"
    assert c.entra.calls == []
    r = c.http.post("/token", data=token_form(code=code, redirect_uri=PER_CONNECTOR))
    assert r.status_code == 200 and c.entra.calls[0][1]["code"] == "entra.code.with.dots" and c.entra.calls[0][1]["redirect_uri"] == CALLBACK
    assert "entra.code.with.dots" not in c.log.getvalue()


def test_any_replica_can_finish_a_sign_in_started_on_another(c):
    state = _state_of(c, redirect_uri=PER_CONNECTOR)
    replica = make()                                                            # same settings, nothing shared in memory
    with TestClient(replica.app, follow_redirects=False) as http:
        r = http.get("/oauth/callback", params={"code": "entra-code-9", "state": state})
        assert r.status_code == 302
        code = parse_qs(urlsplit(r.headers["location"]).query)["code"][0]
    assert c.http.post("/token", data=token_form(code=code, redirect_uri=PER_CONNECTOR)).status_code == 200


# ---------------------------------------------------------------------------------------------------------------
# v2.3.7: clients that behave like the Power Platform connector behind Copilot Studio (a server-side, confidential
# OAuth client that keeps refresh tokens), next to public MCP clients.
def basic(client_id, secret):
    from urllib.parse import quote_plus
    return {"Authorization": "Basic " + base64.b64encode(f"{quote_plus(client_id)}:{quote_plus(secret)}".encode()).decode()}


def test_power_platform_like_confidential_client_end_to_end(c):
    # discovery says which client authentication methods the token endpoint takes
    meta = c.http.get("/.well-known/oauth-authorization-server").json()
    assert meta["token_endpoint_auth_methods_supported"] == ["client_secret_post", "client_secret_basic", "none"]
    assert meta["response_modes_supported"] == ["query"] and meta["scopes_supported"] == [SCOPE, "offline_access"]
    for path in ("/.well-known/openid-configuration/mcp", "/mcp/.well-known/openid-configuration", "/mcp/.well-known/oauth-authorization-server"):
        assert c.http.get(path).json() == meta
    assert c.http.get("/mcp/.well-known/oauth-protected-resource").json()["authorization_servers"] == [BASE]
    # registration WITHOUT token_endpoint_auth_method (RFC 7591 default: client_secret_basic) -> a facade secret
    reg = c.http.post("/register", json={"client_name": "Azure Terraform MCP (Copilot Studio)", "redirect_uris": [PER_CONNECTOR],
                                         "grant_types": ["authorization_code", "refresh_token"], "response_types": ["code"]},
                      headers={"User-Agent": "PowerPlatform-Connectors/1.0"})
    body = reg.json()
    assert reg.status_code == 201 and body["token_endpoint_auth_method"] == "client_secret_basic" and body["client_secret_expires_at"] == 0
    secret = body["client_secret"]
    assert secret.startswith("fcs1.") and secret != SECRET and SECRET not in reg.text and STATE_KEY not in reg.text
    assert body["client_name"] == "Azure Terraform MCP (Copilot Studio)" and body["client_id"] == CONNECTOR
    assert set(body) == {"client_id", "client_id_issued_at", "client_secret", "client_secret_expires_at", "redirect_uris",
                         "token_endpoint_auth_method", "grant_types", "response_types", "scope", "client_name"}
    # authorize: NO scope requested, resource present -> the API scope is sent to Entra, resource is not
    r = c.http.get("/authorize", params=auth_params(redirect_uri=PER_CONNECTOR, resource=f"{BASE}/mcp"))
    q = {k: v[0] for k, v in parse_qs(urlsplit(r.headers["location"]).query).items()}
    assert q["scope"] == f"{SCOPE} offline_access" and "resource" not in q
    code = parse_qs(urlsplit(c.http.get("/oauth/callback", params={"code": "entra-code-pp", "state": q["state"]}).headers["location"]).query)["code"][0]
    # token: client id + secret in the Basic header, no client_id in the body, resource present, no scope
    form = {"grant_type": "authorization_code", "code": code, "redirect_uri": PER_CONNECTOR, "code_verifier": pkce()[0], "resource": f"{BASE}/mcp"}
    r = c.http.post("/token", data=form, headers=basic(CONNECTOR, secret))
    assert r.status_code == 200 and r.headers["content-type"].startswith("application/json"), r.text
    tok = r.json()
    assert tok["token_type"] == "Bearer" and tok["refresh_token"] == "rt-abc" and tok["expires_in"] == 3599 and "id_token" not in tok
    sent = c.entra.calls[-1][1]
    assert sent == {"client_id": CONNECTOR, "client_secret": SECRET, "grant_type": "authorization_code", "code": "entra-code-pp",
                    "redirect_uri": CALLBACK, "code_verifier": pkce()[0], "scope": f"{SCOPE} offline_access"}      # Entra secret, no resource
    # the token works on /mcp
    r = c.http.post("/mcp", headers={**HEAD, "Authorization": "Bearer " + tok["access_token"]}, json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
    assert r.status_code == 200 and len(r.json()["result"]["tools"]) == 8
    # later: refresh with Basic, no redirect_uri, no scope, resource present
    r = c.http.post("/token", data={"grant_type": "refresh_token", "refresh_token": "rt-abc", "resource": f"{BASE}/mcp"}, headers=basic(CONNECTOR, secret))
    assert r.status_code == 200 and r.json()["refresh_token"] == "rt-abc"
    assert c.entra.calls[-1][1] == {"client_id": CONNECTOR, "client_secret": SECRET, "grant_type": "refresh_token", "refresh_token": "rt-abc",
                                    "scope": f"{SCOPE} offline_access"}
    # the same client with the secret in the body (client_secret_post) works too
    r = c.http.post("/token", data={"grant_type": "refresh_token", "refresh_token": "rt-abc", "client_id": CONNECTOR, "client_secret": secret})
    assert r.status_code == 200
    # one log line per step, with the facts needed for a diagnosis and nothing secret
    log = c.log.getvalue()
    assert secret not in log and SECRET not in log and "entra-code-pp" not in log and "rt-abc" not in log and tok["access_token"] not in log
    reg_event = events(c, "oauth_client_registered")[-1]
    assert reg_event["auth_method"] == "client_secret_basic" and reg_event["auth_method_requested"] == "None" and reg_event["user_agent"] == "PowerPlatform-Connectors/1.0"
    auth_event = events(c, "oauth_authorize")[-1]
    assert auth_event["scope_requested"] == "(none)" and auth_event["resource"] == "this server" and auth_event["redirect_uri"] == PER_CONNECTOR
    assert [(e["grant"], e["client_auth"], e["outcome"], e["resource"]) for e in events(c, "oauth_token")] == [
        ("authorization_code", "client_secret_basic", "ok", "this server"), ("refresh_token", "client_secret_basic", "ok", "this server"),
        ("refresh_token", "client_secret_post", "ok", "absent")]
    assert events(c, "oauth_token")[0]["refresh_token_returned"] is True
    assert [e["outcome"] for e in events(c, "mcp_auth")] == ["ok"] and events(c, "mcp_auth")[0]["roles"] == ["requester"]


def test_state_is_optional_and_pkce_can_be_made_optional_for_clients_that_cannot():
    x = make()
    with TestClient(x.app, follow_redirects=False) as x.http:
        # no state from the client: accepted, and none is invented on the way back
        r = x.http.get("/authorize", params=auth_params(state=None))
        assert r.status_code == 302
        signed = parse_qs(urlsplit(r.headers["location"]).query)["state"][0]
        back = parse_qs(urlsplit(x.http.get("/oauth/callback", params={"code": "c1", "state": signed}).headers["location"]).query)
        assert set(back) == {"code"}
        # default: PKCE is mandatory, and the refusal says what to do
        r = x.http.get("/authorize", params=auth_params(code_challenge=None, code_challenge_method=None))
        assert r.status_code == 400 and "-AllowClientsWithoutPkce" in r.json()["error_description"] and events(x, "oauth_rejected")[-1]["pkce"] == "absent"
        assert x.http.post("/token", data=token_form(code=back["code"][0], code_verifier=None)).status_code == 400
    y = make(PKCE_REQUIRED="false")
    with TestClient(y.app, follow_redirects=False) as y.http:
        r = y.http.get("/authorize", params=auth_params(code_challenge=None, code_challenge_method=None))
        q = {k: v[0] for k, v in parse_qs(urlsplit(r.headers["location"]).query).items()}
        assert r.status_code == 302 and "code_challenge" not in q and "code_challenge_method" not in q and events(y, "oauth_authorize")[-1]["pkce"] == "none"
        code = parse_qs(urlsplit(y.http.get("/oauth/callback", params={"code": "c2", "state": q["state"]}).headers["location"]).query)["code"][0]
        assert y.http.post("/token", data=token_form(code=code, code_verifier=None)).status_code == 200
        assert "code_verifier" not in y.entra.calls[-1][1] and y.entra.calls[-1][1]["code"] == "c2"
        # a client that does send PKCE still gets it passed through; a broken challenge is still refused
        assert "code_challenge=" in y.http.get("/authorize", params=auth_params()).headers["location"]
        assert y.http.get("/authorize", params=auth_params(code_challenge_method="plain")).status_code == 400
        assert y.http.get("/authorize", params=auth_params(code_challenge="short")).status_code == 400


@pytest.mark.parametrize("asked,issued,has_secret", [("client_secret_post", "client_secret_post", True), ("client_secret_basic", "client_secret_basic", True),
                                                     ("none", "none", False), (None, "client_secret_basic", True),
                                                     ("private_key_jwt", "client_secret_basic", True)])
def test_registration_honours_the_requested_client_authentication(c, asked, issued, has_secret):
    meta = {"redirect_uris": [PER_CONNECTOR], **({"token_endpoint_auth_method": asked} if asked else {})}
    body = c.http.post("/register", json=meta).json()
    assert body["token_endpoint_auth_method"] == issued and ("client_secret" in body) == has_secret and (body.get("client_secret_expires_at") == 0) == has_secret
    assert body["client_name"] == "Azure Terraform MCP connector"
    code = client_code(c, redirect=PER_CONNECTOR)
    extra = {"client_secret": body["client_secret"]} if has_secret else {}
    assert c.http.post("/token", data=token_form(code=code, redirect_uri=PER_CONNECTOR, **extra)).status_code == 200


def test_client_authentication_at_the_token_endpoint(c):
    secret = c.http.post("/register", json={"redirect_uris": [REDIRECT], "token_endpoint_auth_method": "client_secret_post"}).json()["client_secret"]
    code = client_code(c)
    refresh = {"grant_type": "refresh_token", "refresh_token": "rt-abc"}
    good = [dict(data={**refresh, "client_id": CONNECTOR}),                                               # public client
            dict(data={**refresh, "client_id": CONNECTOR, "client_secret": secret}),                       # client_secret_post
            dict(data=refresh, headers=basic(CONNECTOR, secret)),                                          # client_secret_basic
            dict(data={**refresh, "client_id": CONNECTOR}, headers=basic(CONNECTOR, secret)),              # id in both places, equal
            dict(data=refresh, headers={"Authorization": basic(CONNECTOR, secret)["Authorization"].replace("Basic", "basic")}),
            dict(data=refresh, headers=basic(CONNECTOR, "")),                                              # Basic with an empty secret = public
            dict(data=refresh),                                                                            # nothing at all: there is one client
            dict(data=token_form(code=code, client_secret=secret))]
    for kw in good:
        assert c.http.post("/token", **kw).status_code == 200, kw
    other = make(FACADE_STATE_KEY="z" * 40)
    with TestClient(other.app) as http:
        foreign = http.post("/register", json={"redirect_uris": [REDIRECT]}).json()["client_secret"]
    n = len(c.entra.calls)
    bad = [dict(data={**refresh, "client_id": "someone-else"}), dict(data={**refresh, "client_id": CONNECTOR, "client_secret": "guessed"}),
           dict(data={**refresh, "client_id": CONNECTOR, "client_secret": SECRET}),                        # even the real Entra secret is not a facade secret
           dict(data={**refresh, "client_id": CONNECTOR, "client_secret": foreign}),                       # issued with another key (after -RotateFacadeKey)
           dict(data={**refresh, "client_id": CONNECTOR, "client_secret": secret + "x"}),
           dict(data={**refresh, "client_id": CONNECTOR, "client_secret": "fcs1.1." + secret.split(".")[2]}),
           dict(data=refresh, headers=basic("someone-else", secret)), dict(data=refresh, headers=basic(CONNECTOR, "wrong")),
           dict(data={**refresh, "client_id": "someone-else"}, headers=basic(CONNECTOR, secret)),         # body and header disagree
           dict(data=refresh, headers={"Authorization": "Basic !!!not-base64!!!"}), dict(data=refresh, headers={"Authorization": "Basic " + base64.b64encode(b"\xff\xfe").decode()})]
    for kw in bad:
        r = c.http.post("/token", **kw)
        assert r.status_code == 401 and r.json()["error"] == "invalid_client", kw
        assert ("www-authenticate" in r.headers) == ("headers" in kw)
    assert len(c.entra.calls) == n and SECRET not in c.log.getvalue() and secret not in c.log.getvalue() and "guessed" not in c.log.getvalue()
    rejected = events(c, "oauth_rejected")
    assert rejected[-1]["client_auth"] == "client_secret_basic" and rejected[0]["grant"] == "refresh_token" and "not issued by this server" in rejected[1]["detail"]
    # a bearer token in the Authorization header is not client authentication
    assert c.http.post("/token", data={**refresh, "client_id": CONNECTOR}, headers={"Authorization": "Bearer x"}).status_code == 200


@pytest.mark.parametrize("text,code,hint", [
    ("AADSTS65001: The user or administrator has not consented to use the application with ID 'x' named 'y'.", "AADSTS65001", "Grant admin consent"),
    ("AADSTS50105: Your administrator has configured the application to block users unless they are specifically granted access.", "AADSTS50105", "allowed Entra group"),
    ("AADSTS53003: Access has been blocked by Conditional Access policies.", "AADSTS53003", "Conditional Access"),
    ("AADSTS9999999: something new", "AADSTS9999999", ""), ("no code here", "", "")])
def test_entra_error_codes_are_named_in_the_log_and_explained_to_the_client(c, text, code, hint):
    r = sign_in(c, redirect=PER_CONNECTOR, error="access_denied", error_description=text + " Trace ID: 0000 Timestamp: 2026-01-01")
    q = {k: v[0] for k, v in parse_qs(urlsplit(r.headers["location"]).query).items()}
    assert r.status_code == 302 and q["error"] == "access_denied" and text in q["error_description"] and hint in q["error_description"]
    assert q["error_description"].startswith(text) == (not hint)
    event = events(c, "oauth_callback")[-1]
    assert event["aadsts"] == code and (hint in event["hint"]) and event["outcome"] == "error" and text[:60] in event["detail"]
    # the same codes at the token endpoint (Entra answers /token with JSON)
    wrapped = client_code(c)
    c.entra.answer = (401 if code == "AADSTS7000215" else 400, {"error": "invalid_grant", "error_description": text, "error_codes": [65001], "trace_id": "t"})
    r = c.http.post("/token", data=token_form(code=wrapped))
    assert r.status_code == 400 and r.json()["error"] == "invalid_grant" and text in r.json()["error_description"] and hint in r.json()["error_description"]
    event = events(c, "oauth_token")[-1]
    assert event["aadsts"] == code and event["outcome"] == "refused by Entra ID" and event["client_auth"] == "none" and text[:60] in event["detail"]


def test_wrong_connector_secret_at_entra_is_reported_as_such(c):
    c.entra.answer = (401, {"error": "invalid_client", "error_description": "AADSTS7000215: Invalid client secret provided."})
    r = c.http.post("/token", data=token_form(code=client_code(c)))
    assert r.status_code == 401 and r.json()["error"] == "invalid_client" and "-RotateConnectorSecret" in r.json()["error_description"]
    assert "re-run Install.cmd" in r.json()["error_description"] and "replaces it automatically" in r.json()["error_description"]
    assert events(c, "oauth_token")[-1]["aadsts"] == "AADSTS7000215" and SECRET not in c.log.getvalue()
    # v2.3.8: what the token exchange learned is visible on /healthz at once (no second request to Entra for a minute)
    calls = len(c.entra.calls)
    assert c.http.get("/healthz").json() == {"status": "ok", "connector_secret": "invalid", "connector_secret_error": "AADSTS7000215"}
    assert len(c.entra.calls) == calls


# v2.3.8: the server asks Entra ID itself whether the connector secret it holds is accepted (client credentials; the
# token is thrown away) and shows the answer on /healthz - that is how the installer sees what the RUNNING replicas hold.
def test_healthz_reports_whether_entra_accepts_the_connector_secret(c):
    r = c.http.get("/healthz")
    assert r.status_code == 200 and r.json() == {"status": "ok", "connector_secret": "ok"} and r.headers["cache-control"] == "no-store"
    url, form = c.entra.calls[-1]
    assert url == TENANT_URL + "/token" and form == {"client_id": CONNECTOR, "client_secret": SECRET, "grant_type": "client_credentials",
                                                     "scope": "https://graph.microsoft.com/.default"}
    assert c.http.get("/healthz").json()["connector_secret"] == "ok" and len(c.entra.calls) == 1, "an accepted secret is not asked about again"
    assert events(c, "oauth_connector_secret")[-1]["outcome"] == "ok"
    assert SECRET not in c.log.getvalue() and "access_token" not in r.text and "eyJ" not in c.log.getvalue() + r.text


@pytest.mark.parametrize("code, state", [("AADSTS7000215", "invalid"), ("AADSTS7000222", "expired")])
def test_healthz_and_log_say_loudly_that_the_connector_secret_is_rejected(c, code, state):
    c.entra.answer = (401, {"error": "invalid_client", "error_description": f"{code}: Invalid client secret provided. Trace ID: 0"})
    r = c.http.get("/healthz")
    assert r.status_code == 200 and r.json() == {"status": "ok", "connector_secret": state, "connector_secret_error": code}
    event = events(c, "oauth_connector_secret")[-1]
    assert event["outcome"] == "connector_secret_invalid" and event["severity"] == "error" and event["aadsts"] == code
    assert "re-run Install.cmd" in event["hint"] and "Copilot Studio" in event["effect"] and SECRET not in c.log.getvalue()
    # asked again only after a minute; a repaired secret (new revision in real life) is then seen
    c.entra.answer = None
    assert c.http.get("/healthz").json()["connector_secret"] == state and len(c.entra.calls) == 1
    c.clock.shift += 61
    assert c.http.get("/healthz").json() == {"status": "ok", "connector_secret": "ok"} and len(c.entra.calls) == 2


def test_healthz_does_not_blame_the_secret_for_other_problems(c):
    c.entra.answer = (400, {"error": "unauthorized_client", "error_description": "AADSTS700016: Application was not found in the directory."})
    assert c.http.get("/healthz").json() == {"status": "ok", "connector_secret": "unknown", "connector_secret_error": "AADSTS700016"}
    assert events(c, "oauth_connector_secret")[-1]["outcome"] == "not confirmed"
    c.entra.down = True
    c.clock.shift += 61
    r = c.http.get("/healthz")
    assert r.status_code == 200 and r.json() == {"status": "ok", "connector_secret": "unknown"}
    assert events(c, "oauth_connector_secret")[-1]["error"] == "TimeoutError" and SECRET not in c.log.getvalue()


def test_a_successful_token_exchange_marks_the_secret_as_accepted(c):
    r = c.http.post("/token", data=token_form(code=client_code(c)))
    assert r.status_code == 200
    calls = len(c.entra.calls)
    assert c.http.get("/healthz").json() == {"status": "ok", "connector_secret": "ok"} and len(c.entra.calls) == calls


def test_manual_mode_healthz_is_unchanged():
    x = make(CONNECTOR_AUTH="manual")
    with TestClient(x.app) as http:
        assert http.get("/healthz").json() == {"status": "ok"} and not x.entra.calls


def test_mcp_refusals_say_what_is_wrong_with_the_token(c):
    import re as _re
    cases = [(mint(ALICE, aud="api://other"), 401, "invalid_token", "audience 'api://other' is not this API"),
             (mint(ALICE, azp="04b07795-8ddb-461a-bbee-02f9e1bf7b46"), 401, "invalid_token", "client application '04b07795-8ddb-461a-bbee-02f9e1bf7b46'"),
             (mint(ALICE, exp=1), 401, "invalid_token", "has expired"),
             (mint(ALICE, iss="https://login.microsoftonline.com/common/v2.0"), 401, "invalid_token", "is not this tenant"),
             (mint(ALICE, scp="User.Read"), 403, "insufficient_scope", "required scope 'access_as_user' (it has: User.Read)"),
             (mint(ALICE, scp=None), 403, "insufficient_scope", "no scp claim")]
    for token, status, code, why in cases:
        r = c.http.post("/mcp", headers={**HEAD, "Authorization": "Bearer " + token}, json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
        www = r.headers["www-authenticate"]
        assert r.status_code == status and r.json()["error"] == code and why in r.json()["error_description"], r.text
        assert f'error="{code}"' in www and "resource_metadata=" in www and f'scope="{SCOPE}"' in www
        described = _re.search(r'error_description="([^"]*)"', www).group(1)
        assert why.replace('"', " ") in described and token not in www and token not in r.text
    assert [e["reason"] for e in events(c, "auth_rejected")][0].startswith("invalid token: the audience")
    # no token at all: a plain challenge, no error (the client has done nothing wrong yet)
    r = c.http.post("/mcp", headers=HEAD, json={})
    assert r.status_code == 401 and "error=" not in r.headers["www-authenticate"] and r.json()["error"] == "unauthorized"
    # both audience forms of a v2 token are accepted when configured (GUID and api://GUID)
    app_id = "9f0c2f6e-1111-4222-8333-444455556666"
    x = make(API_AUDIENCES=f"{app_id},api://{app_id}")
    with TestClient(x.app) as http:
        for aud in (app_id, f"api://{app_id}"):
            r = http.post("/mcp", headers={**HEAD, "Authorization": "Bearer " + mint(ALICE, aud=aud)}, json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
            assert r.status_code == 200
        v1 = mint(ALICE, aud=f"api://{app_id}", iss="https://sts.windows.net/22222222-2222-2222-2222-222222222222/", azp=None, appid=CONNECTOR, ver="1.0")
        assert http.post("/mcp", headers={**HEAD, "Authorization": "Bearer " + v1}, json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"}).status_code == 200


def test_user_without_a_role_connects_but_is_told_which_group_is_missing(c):
    from conftest import NOBODY
    auth = {**HEAD, "Authorization": "Bearer " + mint(NOBODY)}
    # the connection itself works (Copilot Studio can list the tools) ...
    r = c.http.post("/mcp", headers=auth, json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
    assert r.status_code == 200 and len(r.json()["result"]["tools"]) == 8
    # ... and a tool call explains what is missing instead of looking like a failed sign-in
    r = c.http.post("/mcp", headers=auth, json={"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "catalog", "arguments": {}}})
    text = json.dumps(r.json())
    assert r.status_code == 200 and "you have no role in Azure Terraform MCP" in text and "Your sign-in worked" in text and "Entra ID groups" in text
    event = events(c, "mcp_auth")[0]
    assert event["user"] == NOBODY.name and str(event["roles"]).startswith("none - the user is in none of the Azure Terraform MCP Entra groups")
    assert len(events(c, "mcp_auth")) == 1          # one line per user per 10 minutes, not one per request


def test_approval_page_requests_its_own_scope_in_guid_form():
    # the page asks for a token for its own application: Entra ID wants the resource as the application id (GUID),
    # not as api://... (AADSTS90009). The deploy script passes both audiences; the GUID one is used for the scope.
    app_id = "9f0c2f6e-1111-4222-8333-444455556666"
    for audiences, want in ((f"{app_id},api://{app_id}", f"{app_id}/approve"), (f"api://{app_id},{app_id}", f"{app_id}/approve"),
                            ("api://approval-api", "api://approval-api/approve")):
        back = server.build(jwt_settings(TFMCP_ROLE="approval", APPROVAL_AUDIENCES=audiences), data=MemoryStore(), state=MemoryStore(),
                            audit_store=MemoryStore(), control=MemoryStore(), tf=FakeTerraform())
        back.audit.stream = io.StringIO()
        with TestClient(server.create_app(back, fetch_jwks=lambda: signing_key()[1])) as http:
            assert f'"scope": "{want}"' in http.get("/").text
