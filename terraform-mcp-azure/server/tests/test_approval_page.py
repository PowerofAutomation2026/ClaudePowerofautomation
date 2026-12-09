"""v2.3.11: the approval page signs in with its own authorization code + PKCE script - no MSAL, no CDN.

Static checks of what the page is made of, and (when node + Playwright + Chromium are installed) the real page in a
headless browser against a local stand-in for the Entra ID authorize / token endpoints.
"""
import asyncio
import base64
import hashlib
import json
import os
import pathlib
import re
import shutil
import socket
import subprocess
import threading
import time
import urllib.parse

import pytest
from starlette.applications import Starlette
from starlette.responses import JSONResponse, RedirectResponse
from starlette.routing import Route
from starlette.testclient import TestClient

import test_server as ts
from conftest import APPROVAL_SPA, BOB, TENANT
from tfmcp import approval_app

HERE = pathlib.Path(__file__).resolve().parent


# ------------------------------------------------------------------ what the page is made of
@pytest.fixture
def ctx():
    c = ts.Ctx()
    with TestClient(c.app) as client:
        c.client = client
        yield c


def test_page_loads_no_third_party_script_and_the_csp_allows_none(ctx):
    page = ctx.client.get("/")
    csp = dict(part.strip().split(" ", 1) for part in page.headers["content-security-policy"].split(";"))
    assert csp["default-src"] == "'none'" and csp["script-src"] == "'self'"          # no CDN, no inline script, no eval
    assert csp["connect-src"] == "'self' https://login.microsoftonline.com"          # the token endpoint, nothing else
    assert csp["frame-ancestors"] == "'none'" and csp["base-uri"] == "'none'" and csp["form-action"] == "'none'"
    sources = re.findall(r"<script\b[^>]*\bsrc=\"([^\"]+)\"", page.text)
    assert sources == ["/boot.js", "/app.js"], sources                              # the watchdog first, then the page
    assert not re.search(r"(src|href)=\"(https?:)?//", page.text) and "msal" not in page.text.lower()
    # every script tag is either one of the two files or the JSON data block - nothing inline that would need 'unsafe-inline'
    assert re.findall(r"<script\b([^>]*)>", page.text) == [' id="cfg" type="application/json"', ' src="/boot.js"', ' src="/app.js"']
    for path in ("/app.js", "/boot.js"):
        js = ctx.client.get(path)
        assert js.status_code == 200 and js.headers["content-type"].startswith("application/javascript")
        assert js.headers["content-security-policy"] == page.headers["content-security-policy"] and js.headers["x-content-type-options"] == "nosniff"
        assert "msal" not in js.text.lower() and not re.search(r"https?://(?!login\.microsoftonline\.com)", js.text), path
        assert "eval(" not in js.text and "document.write" not in js.text


def test_page_config_is_valid_json_for_this_tenant_and_app(ctx):
    page = ctx.client.get("/").text
    raw = re.search(r'<script id="cfg" type="application/json">(.*?)</script>', page, re.S).group(1)
    cfg = json.loads(raw.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">"))
    assert cfg == {"clientId": APPROVAL_SPA, "authority": f"https://login.microsoftonline.com/{TENANT}", "scope": cfg["scope"]}
    assert cfg["scope"].endswith("/approve") and "<" not in raw


def test_sign_in_script_is_code_flow_with_pkce_state_nonce_and_a_fresh_login():
    js = approval_app.APP_JS
    for needed in ("response_type: 'code'", "code_challenge_method: 'S256'", "crypto.subtle.digest('SHA-256'", "crypto.getRandomValues",
                   "code_verifier: tx.verifier", "grant_type: 'authorization_code'", "prompt: 'login'", "max_age: '0'",
                   "tx.state !== state", "n !== tx.nonce", "/oauth2/v2.0/authorize?", "/oauth2/v2.0/token",
                   "redirect_uri: location.origin + '/'", "history.replaceState", "error_description", "AADSTS9002326"):
        assert needed in js, needed
    assert "response_type: 'token'" not in js and "id_token token" not in js            # never the implicit flow
    assert "localStorage" not in js                                                     # nothing outlives the tab
    # the access token is kept in a variable: the only things written to sessionStorage are the PKCE transaction values
    writes = [line.strip() for line in js.splitlines() if "sessionStorage.setItem" in line]
    assert writes == ["sessionStorage.setItem(TX, JSON.stringify({state, verifier, nonce, plan, ts: Date.now()}));"], writes
    # the watchdog is a separate file that does not depend on the page script
    boot = approval_app.BOOT_JS
    assert "20000" in boot and "Sign-in did not finish" in boot and "Retry" in boot and "addEventListener('error'" in boot
    assert "innerHTML" not in boot


def test_server_never_overrides_the_authority(ctx, monkeypatch):
    """The stand-in authority of the browser test is a code-level parameter; no environment variable can point the page elsewhere."""
    import inspect

    import server
    assert "authority" not in inspect.getsource(server).lower().replace("authority (", "")
    monkeypatch.setenv("APPROVAL_AUTHORITY", "https://evil.example")
    monkeypatch.setenv("AUTHORITY_HOST", "https://evil.example")
    c = ts.Ctx()
    with TestClient(c.app) as client:
        assert "evil.example" not in client.get("/").text and "evil.example" not in client.get("/").headers["content-security-policy"]


# ------------------------------------------------------------------ the real page in a real browser
def _node_with_playwright():
    node = shutil.which("node")
    if not node:
        return None, None
    roots = [os.environ.get("NODE_PATH", "")]
    npm = shutil.which("npm")
    if npm:
        try:
            roots.append(subprocess.run([npm, "root", "-g"], capture_output=True, text=True, timeout=30).stdout.strip())
        except (OSError, subprocess.SubprocessError):
            pass
    for root in filter(None, os.pathsep.join(roots).split(os.pathsep)):
        if (pathlib.Path(root) / "playwright" / "package.json").exists():
            return node, root
    return None, None


class _Served:
    """An ASGI app on 127.0.0.1:<free port> in a background thread."""

    def __init__(self, app):
        import uvicorn
        self.sock = socket.socket()
        self.sock.bind(("127.0.0.1", 0))
        self.origin = f"http://127.0.0.1:{self.sock.getsockname()[1]}"
        self.server = uvicorn.Server(uvicorn.Config(app, log_level="error", lifespan="on"))
        self.thread = threading.Thread(target=lambda: asyncio.run(self.server.serve(sockets=[self.sock])), daemon=True)

    def __enter__(self):
        self.thread.start()
        deadline = time.time() + 20
        while not self.server.started and time.time() < deadline:
            time.sleep(0.05)
        assert self.server.started, "test server did not start"
        return self

    def __exit__(self, *exc):
        self.server.should_exit = True
        self.thread.join(timeout=10)


def _b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


class FakeEntra:
    """Stand-in for login.microsoftonline.com: /authorize redirects straight back, /token checks PKCE like Entra ID does."""

    def __init__(self):
        self.mode, self.authorize_calls, self.token_calls, self.codes = "ok", [], [], {}
        self.app = Starlette(routes=[Route("/{tenant}/oauth2/v2.0/authorize", self.authorize),
                                     Route("/{tenant}/oauth2/v2.0/token", self.token, methods=["POST"])])

    async def authorize(self, request):
        q = dict(request.query_params)
        self.authorize_calls.append(q)
        if self.mode in ("authorize-error", "authorize-error-once"):
            self.mode = "ok" if self.mode.endswith("once") else self.mode
            answer = {"error": "invalid_request", "state": q["state"],
                      "error_description": "AADSTS50011: The redirect URI specified in the request does not match <b>the</b> redirect URIs configured for the application."}
        else:
            code = "code-" + _b64u(os.urandom(12))
            self.codes[code] = q
            answer = {"code": code, "state": q["state"] if self.mode != "bad-state" else "forged." + q["state"].split(".")[1],
                      "session_state": "s"}
        return RedirectResponse(q["redirect_uri"] + "#" + urllib.parse.urlencode(answer), status_code=302)

    async def token(self, request):
        form = dict(await request.form())
        self.token_calls.append({**form, "origin": request.headers.get("origin"), "cookie": request.headers.get("cookie")})
        cors = {"Access-Control-Allow-Origin": request.headers.get("origin", "")}
        if self.mode == "token-error":          # what Entra ID answers when the redirect URI is of type "web"
            return JSONResponse({"error": "invalid_request", "error_codes": [9002326], "error_description":
                                 "AADSTS9002326: Cross-origin token redemption is permitted only for the 'Single-Page Application' client-type."},
                                status_code=400, headers=cors)
        asked = self.codes.pop(form.get("code"), None)
        ok = (asked and form.get("grant_type") == "authorization_code" and form.get("client_id") == asked["client_id"]
              and form.get("redirect_uri") == asked["redirect_uri"]
              and _b64u(hashlib.sha256(form.get("code_verifier", "").encode()).digest()) == asked["code_challenge"])
        if not ok:
            return JSONResponse({"error": "invalid_grant", "error_description": "AADSTS501481: The Code_Verifier does not match the code_challenge."},
                                status_code=400, headers=cors)
        id_token = ".".join([_b64u(b'{"alg":"none"}'), _b64u(json.dumps({"nonce": asked["nonce"], "name": "Bob Müller"}).encode()), ""])
        return JSONResponse({"token_type": "Bearer", "expires_in": 3600, "access_token": ts.approver_token(BOB), "id_token": id_token}, headers=cors)


@pytest.fixture(scope="module")
def browser_world():
    node, node_path = _node_with_playwright()
    if not node:
        pytest.skip("node + Playwright are not installed: the approval page is not exercised in a real browser")
    pytest.importorskip("uvicorn")
    import httpx
    entra = FakeEntra()
    with _Served(entra.app) as idp:
        real = approval_app.create_approval_app
        approval_app.create_approval_app = lambda *a, **kw: real(*a, **kw, authority_host=idp.origin)
        try:
            c = ts.Ctx()
        finally:
            approval_app.create_approval_app = real
        with _Served(c.app) as site, httpx.Client(base_url=site.origin, timeout=30) as client:
            c.client = client

            def new_plan():
                err, op = ts.call(c, "plan", ts.PROD)
                assert not err and op["st"] == "succeeded", op
                plan_id = op["result"]["plan"]
                err, _ = ts.call(c, "request_approval", {"plan_id": plan_id, "reason": "Storage for payments, CHG-1"})
                assert not err
                return plan_id

            def browse(path, scenario="view", mode="ok"):
                entra.mode = mode
                entra.authorize_calls.clear(), entra.token_calls.clear()
                run = subprocess.run([node, str(HERE / "approval_page_browser.cjs"), site.origin + path, scenario], capture_output=True,
                                     text=True, timeout=120, env={**os.environ, "NODE_PATH": node_path})
                assert run.returncode == 0 and run.stdout.strip(), run.stderr[-2000:]
                out = json.loads(run.stdout.strip().splitlines()[-1])
                if "Executable doesn't exist" in out.get("failure", "") or "browserType.launch" in out.get("failure", ""):
                    pytest.skip("Chromium for Playwright is not installed: " + out["failure"][:200])
                return out

            yield type("W", (), dict(c=c, entra=entra, site=site.origin, idp=idp.origin, new_plan=staticmethod(new_plan), browse=staticmethod(browse)))


def test_browser_signs_in_with_pkce_and_shows_the_plan(browser_world):
    w = browser_world
    plan_id = w.new_plan()
    out = w.browse(f"/?plan={plan_id}")
    assert "failure" not in out and out["state"] == "plan", out
    assert f"Plan {plan_id}" in out["text"] and "Signed in as bob@contoso.com" in out["text"], out["text"]
    assert out["url"] == f"{w.site}/?plan={plan_id}"                     # back on the plan; no code, no fragment left
    assert out["console"] == [], out["console"]                          # in particular: no CSP violation
    # the authorization request: code flow, PKCE S256, state, nonce, fresh interactive sign-in, exact redirect URI
    (q,) = w.entra.authorize_calls
    assert q["response_type"] == "code" and q["code_challenge_method"] == "S256" and len(q["code_challenge"]) == 43
    assert q["prompt"] == "login" and q["max_age"] == "0" and q["client_id"] == APPROVAL_SPA and q["redirect_uri"] == w.site + "/"
    assert q["response_mode"] == "fragment" and q["scope"].split() == [q["scope"].split()[0], "openid"] and q["scope"].split()[0].endswith("/approve")
    assert len(q["state"].split(".")[0]) >= 32 and q["state"].endswith("." + plan_id) and len(q["nonce"]) >= 16
    # the code was redeemed cross-origin from the page (what Entra ID requires of a SPA), without cookies
    (t,) = w.entra.token_calls
    assert t["origin"] == w.site and t["cookie"] is None and len(t["code_verifier"]) >= 43 and "client_secret" not in t
    # the page talked to itself and to the authority only; the code never reached the approval server
    hosts = {urllib.parse.urlsplit(r.split(" ", 1)[1]).netloc for r in out["requests"]}
    assert hosts == {urllib.parse.urlsplit(w.site).netloc, urllib.parse.urlsplit(w.idp).netloc}, hosts
    assert not [r for r in out["requests"] if r.startswith("GET " + w.site) and "code=" in r]
    # nothing is left in the browser storage: the token is in memory only, the PKCE values are removed
    assert json.loads(out["storage"]) == [{}, {}], out["storage"]


def test_browser_approves_with_the_token_from_the_new_flow(browser_world):
    w = browser_world
    plan_id = w.new_plan()
    out = w.browse(f"/?plan={plan_id}", "approve")
    assert "failure" not in out and out["state"] == "decided" and "approved" in out["text"].lower(), out
    decided = [e for e in w.c.events() if e.get("tool") == "approval:decide"]
    assert decided and decided[-1]["outcome"] == "ok" and decided[-1]["user"] == "bob@contoso.com", decided[-1:]


def test_browser_shows_the_list_without_a_plan_id(browser_world):
    out = browser_world.browse("/")
    assert "failure" not in out and out["state"] == "list" and "Waiting for a decision" in out["text"], out


@pytest.mark.parametrize("mode, title, code, hint", [
    ("authorize-error", "Sign-in failed: invalid_request", "AADSTS50011", "Single-page application"),
    ("token-error", "Sign-in failed: invalid_request", "AADSTS9002326", "Single-page application"),
    ("bad-state", "Sign-in could not be completed", "state mismatch", "Sign in again"),
])
def test_browser_shows_sign_in_errors_instead_of_hanging(browser_world, mode, title, code, hint):
    w = browser_world
    plan_id = w.new_plan()
    out = w.browse(f"/?plan={plan_id}", mode=mode)
    assert "failure" not in out and out["state"] == "error" and out["retry"] == 1, out
    assert title in out["text"] and code in out["text"] and hint in out["text"], out["text"]
    assert ("<b>the</b>" in out["text"]) == (mode == "authorize-error")    # the description is shown as text, never as markup ...
    assert out["url"] == f"{w.site}/?plan={plan_id}"                       # ... and the way back to the plan is kept
    assert len(w.entra.authorize_calls) == 1                               # no redirect loop
    assert (len(w.entra.token_calls) == 0) == (mode != "token-error")      # a forged state never reaches the token endpoint
    assert json.loads(out["storage"]) == [{}, {}]


def test_browser_retry_after_an_error_returns_to_the_same_plan(browser_world):
    w = browser_world
    plan_id = w.new_plan()
    out = w.browse(f"/?plan={plan_id}", "retry", mode="authorize-error-once")     # the second sign-in succeeds
    assert "failure" not in out and out["state"] == "error" and out["afterRetry"] == {"state": "plan", "url": f"{w.site}/?plan={plan_id}"}, out
    assert len(w.entra.authorize_calls) == 2 and w.entra.authorize_calls[0]["state"] != w.entra.authorize_calls[1]["state"]


def test_browser_says_so_when_the_page_script_cannot_load(browser_world):
    out = browser_world.browse("/?plan=0123456789ab", "app-js-blocked")
    assert "failure" not in out and out["state"] == "error" and out["retry"] == 1, out
    assert "could not start" in out["text"] and "Signing in" not in out["text"]


def test_browser_watchdog_reports_a_sign_in_that_never_finishes(browser_world):
    out = browser_world.browse("/?plan=0123456789ab", "app-js-silent")
    assert "failure" not in out and out["before"].strip() == "Signing in...", out
    assert out["state"] == "error" and "Sign-in did not finish" in out["text"] and out["retry"] == 1, out
