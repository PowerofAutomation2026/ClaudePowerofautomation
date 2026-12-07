"""OAuth facade so MCP clients (Copilot Studio "Dynamic discovery") can connect by pasting only the server URL.

Microsoft Entra ID has no Dynamic Client Registration endpoint, and Easy Auth answers 401 without a
``WWW-Authenticate`` challenge. This module makes the MCP front-end look like a small authorization server
*in front of* Entra, without ever issuing or seeing a token of its own design:

  /.well-known/oauth-protected-resource      RFC 9728: where is the authorization server
  /.well-known/oauth-authorization-server    RFC 8414 (and /.well-known/openid-configuration for compatibility)
  POST /register                             RFC 7591: always answers with the ONE pre-registered Entra connector app
  GET  /authorize                            validates, then redirects to Entra's authorize endpoint for our tenant
  GET  /oauth/callback                       the ONE redirect URI Entra knows; sends the browser on to the client's URI
  POST /token                                thin proxy to Entra's token endpoint; adds the client secret server-side

Why a callback of our own: Power Platform gives every connector its own redirect URI
(https://global.consent.azure-apim.net/redirect/<connector>, possibly on a regional consent host). Entra ID only
redirects to URIs registered on the app, and nobody can register them in advance. So Entra always returns to
<PUBLIC_BASE_URL>/oauth/callback, and the client's redirect URI and ``state`` travel through Entra inside a signed,
10-minute ``state`` value (HMAC-SHA256, key FACADE_STATE_KEY). Nothing is stored: any replica can finish the flow.

Rules that make this safe to expose without authentication:
* every URL is built from the configured PUBLIC_BASE_URL - never from the request's Host header;
* the client's redirect_uri must pass the redirect policy (``power-platform``: only the Power Platform consent
  redirect family plus exact extra URIs; ``exact``: only the configured list) - at /register, /authorize, again at
  /oauth/callback and at /token. The callback redirects only to a URI taken from a valid signed state;
* the authorization code handed to the client is bound to its redirect_uri (HMAC), so /token can still check that
  the redirect_uri matches the one used at /authorize although the server keeps no session;
* the only client is our connector app; PKCE S256 and ``state`` are required; scopes are forced, never taken
  from the request; the ``resource`` parameter is dropped;
* /authorize redirects only to the fixed Entra host; /token posts only to the fixed Entra token URL;
* the client secret is never returned, logged or audited; codes and tokens are never logged;
* per-IP rate limits, small body limit, ``Cache-Control: no-store``.
Tokens are issued by Entra and validated by the MCP endpoint exactly as before (signature, audience, client
allow-list, scope, age). Getting a token still requires a real Entra sign-in by a user of the tenant."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import threading
import time
from typing import Callable
from urllib.parse import parse_qsl, urlencode, urlsplit

from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse, RedirectResponse, Response
from starlette.routing import Route

from .audit import AuditLog
from .config import Settings

MAX_BODY = 8192
NO_STORE = {"Cache-Control": "no-store", "Pragma": "no-cache", "X-Content-Type-Options": "nosniff"}
LIMITS = {"register": 10, "authorize": 60, "callback": 60, "token": 30, "metadata": 120}     # per IP per minute
STATE_TTL = 600                 # seconds a sign-in may take between /authorize and /oauth/callback
CALLBACK_PATH = "/oauth/callback"
# The Power Platform consent redirect family. Matched against the raw string (never a parsed/normalised form):
# https, lower-case host "<one label>.consent.azure-apim.net", no userinfo/port/query/fragment,
# path /redirect or /redirect/<one segment>.
_PP_REDIRECT = re.compile(r"https://([a-z0-9-]{1,63})\.consent\.azure-apim\.net/redirect(?:/([A-Za-z0-9._-]{1,128}))?")


def power_platform_redirect(uri: str) -> bool:
    m = _PP_REDIRECT.fullmatch(uri)
    if not m:
        return False
    label, segment = m.group(1), m.group(2)
    return not (label.startswith("-") or label.endswith("-")) and segment not in (".", "..")


def describe_uri(uri) -> str:
    """A refused redirect URI as it may be shown and logged: scheme, host and path only, printable, short."""
    if not isinstance(uri, str):
        return "(not a string)"
    if not uri:
        return "(empty)"
    try:
        parts = urlsplit(uri)
        host = parts.netloc.rsplit("@", 1)[-1]          # as written (upper case and port stay visible), without user info
        text = f"{parts.scheme}://{host}{parts.path}" if parts.scheme and host else uri.split("?")[0].split("#")[0]
    except ValueError:
        text = uri.split("?")[0].split("#")[0]
    text = "".join(ch if ch.isascii() and ch.isprintable() and ch not in "\"'<>\\ " else "_" for ch in text)
    return text[:200] + ("..." if len(text) > 200 else "")


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))
PASS_THROUGH = ("access_token", "token_type", "expires_in", "ext_expires_in", "refresh_token", "scope", "id_token",
                "error", "error_description", "error_codes", "error_uri")


def challenge_header(settings: Settings, had_token: bool) -> str:
    value = (f'Bearer resource_metadata="{settings.public_base_url}/.well-known/oauth-protected-resource", '
             f'scope="{settings.oauth_scope}"')
    return value + (', error="invalid_token"' if had_token else "")


class OAuthFacade:
    def __init__(self, settings: Settings, audit: AuditLog, post: Callable[[str, dict], tuple[int, dict]] | None = None,
                 clock: Callable[[], float] = time.time) -> None:
        self.s = settings
        self.audit = audit
        self.base = settings.public_base_url
        self.clock = clock
        self._post = post or self._http_post
        self._hits: dict[tuple[str, str], list[float]] = {}
        self._mu = threading.Lock()
        tenant = settings.tenant_id
        self.entra_authorize = f"{settings.entra_base_url}/{tenant}/oauth2/v2.0/authorize"     # fixed, not user-controlled
        self.entra_token = f"{settings.entra_base_url}/{tenant}/oauth2/v2.0/token"
        self.scope = f"{settings.oauth_scope} offline_access"
        self.callback = f"{self.base}{CALLBACK_PATH}"       # the only redirect URI Entra ever sees from this server
        self._key = settings.facade_state_key.encode()

    # ------------------------------------------------------------------ helpers
    @staticmethod
    def _http_post(url: str, form: dict) -> tuple[int, dict]:
        import httpx

        r = httpx.post(url, data=form, timeout=10.0, follow_redirects=False)
        try:
            return r.status_code, r.json()
        except ValueError:
            return 502, {"error": "server_error", "error_description": "the identity provider returned an unreadable answer"}

    def _ip(self, request: Request) -> str:
        forwarded = request.headers.get("x-forwarded-for", "")
        return (forwarded.split(",")[0].strip() or (request.client.host if request.client else "?"))[:64]

    def _limited(self, request: Request, kind: str) -> bool:
        now, key = self.clock(), (kind, self._ip(request))
        with self._mu:
            recent = [t for t in self._hits.get(key, []) if now - t < 60]
            over = len(recent) >= LIMITS[kind]
            if not over:
                recent.append(now)
            self._hits[key] = recent
            if len(self._hits) > 5000:      # bound memory under a flood of distinct addresses
                self._hits = {k: v for k, v in self._hits.items() if v and now - v[-1] < 60}
        return over

    def _error(self, request: Request, kind: str, code: str, description: str, status: int = 400, refused=None) -> JSONResponse:
        event = {"type": "oauth_rejected", "endpoint": kind, "error": code, "detail": description[:300], "ip": self._ip(request)}
        if refused is not None:
            event.update(refused_redirect_uris=refused, redirect_policy=self.s.redirect_policy)
        self.audit.emit(event)
        return JSONResponse({"error": code, "error_description": description}, status_code=status, headers=NO_STORE)

    def _too_many(self, request: Request, kind: str) -> JSONResponse:
        self.audit.emit({"type": "oauth_rate_limited", "endpoint": kind, "ip": self._ip(request)})
        return JSONResponse({"error": "slow_down" if kind == "token" else "temporarily_unavailable",
                             "error_description": "too many requests, retry in a minute"}, status_code=429,
                            headers={**NO_STORE, "Retry-After": "60"})

    def _redirect_ok(self, uri) -> bool:
        if not isinstance(uri, str) or len(uri) > 512:
            return False
        if uri in self.s.redirect_uris:                                     # exact string match
            return True
        return self.s.redirect_policy == "power-platform" and power_platform_redirect(uri)

    def _refused(self, request: Request, kind: str, uris: list, code: str = "invalid_redirect_uri") -> JSONResponse:
        """The refused URI comes FIRST: clients (Copilot Studio) cut the message short, and the admin needs to see it."""
        shown = [describe_uri(u) for u in uris[:3]]
        how = ("this server accepts https://NAME.consent.azure-apim.net/redirect[/CONNECTOR] and the URIs listed with -ExtraRedirectUris"
               if self.s.redirect_policy == "power-platform" else "this server accepts only https://global.consent.azure-apim.net/redirect and the URIs listed with -ExtraRedirectUris (redirect policy 'exact')")
        return self._error(request, kind, code, f"{', '.join(shown)} is not an allowed redirect_uri: {how}. "
                           "Ask the platform team to re-run the installer with -ExtraRedirectUris followed by that URI.", refused=shown)

    # ------------------------------------------------------------------ signed values (stateless)
    def _mac(self, purpose: str, *parts: str) -> str:
        message = "\n".join((purpose,) + parts).encode()
        return _b64(hmac.new(self._key, message, hashlib.sha256).digest())

    def _seal_state(self, redirect_uri: str, client_state: str, challenge: str) -> str:
        now = int(self.clock())
        payload = _b64(json.dumps({"v": 1, "iat": now, "exp": now + STATE_TTL, "cid": self.s.connector_client_id, "ru": redirect_uri,
                                   "st": client_state, "cc": hashlib.sha256(challenge.encode()).hexdigest()[:32]},
                                  separators=(",", ":")).encode())
        return f"{payload}.{self._mac('authorize-state', payload)}"

    def _open_state(self, value) -> tuple[dict | None, str]:
        if not isinstance(value, str) or not value or len(value) > 6000 or value.count(".") != 1:
            return None, "missing or malformed"
        payload, mac = value.split(".")
        if not hmac.compare_digest(mac.encode(), self._mac("authorize-state", payload).encode()):
            return None, "signature does not match"
        try:
            data = json.loads(_unb64(payload))
        except (ValueError, UnicodeDecodeError):
            return None, "unreadable"
        now = self.clock()
        if not isinstance(data, dict) or data.get("v") != 1 or not isinstance(data.get("exp"), int) or not isinstance(data.get("iat"), int):
            return None, "unreadable"
        if now >= data["exp"] or data["iat"] > now + 60 or data["exp"] - data["iat"] != STATE_TTL:
            return None, "expired"
        if data.get("cid") != self.s.connector_client_id or not isinstance(data.get("st"), str):
            return None, "issued for another client"
        return data, ""

    def _wrap_code(self, code: str, redirect_uri: str) -> str:
        return f"f1.{self._mac('code', code, redirect_uri, self.s.connector_client_id)}.{code}"

    def _unwrap_code(self, wrapped: str, redirect_uri: str) -> str | None:
        parts = wrapped.split(".", 2)
        if len(parts) != 3 or parts[0] != "f1" or not parts[2]:
            return None
        good = self._mac("code", parts[2], redirect_uri, self.s.connector_client_id)
        return parts[2] if hmac.compare_digest(parts[1].encode(), good.encode()) else None

    # ------------------------------------------------------------------ metadata
    def protected_resource(self) -> dict:
        return {"resource": f"{self.base}/mcp", "authorization_servers": [self.base], "scopes_supported": [self.s.oauth_scope],
                "bearer_methods_supported": ["header"], "resource_name": "Azure Terraform MCP"}

    def authorization_server(self) -> dict:
        return {"issuer": self.base, "authorization_endpoint": f"{self.base}/authorize", "token_endpoint": f"{self.base}/token",
                "registration_endpoint": f"{self.base}/register", "response_types_supported": ["code"],
                "grant_types_supported": ["authorization_code", "refresh_token"], "code_challenge_methods_supported": ["S256"],
                "token_endpoint_auth_methods_supported": ["none"], "scopes_supported": [self.s.oauth_scope, "offline_access"],
                "response_modes_supported": ["query"], "subject_types_supported": ["public"],
                "id_token_signing_alg_values_supported": ["RS256"],
                "jwks_uri": f"{self.s.entra_base_url}/{self.s.tenant_id}/discovery/v2.0/keys"}

    async def h_prm(self, request: Request) -> Response:
        if self._limited(request, "metadata"):
            return self._too_many(request, "metadata")
        return JSONResponse(self.protected_resource(), headers={"Cache-Control": "public, max-age=300"})

    async def h_as(self, request: Request) -> Response:
        if self._limited(request, "metadata"):
            return self._too_many(request, "metadata")
        return JSONResponse(self.authorization_server(), headers={"Cache-Control": "public, max-age=300"})

    # ------------------------------------------------------------------ RFC 7591 registration
    async def h_register(self, request: Request) -> Response:
        if self._limited(request, "register"):
            return self._too_many(request, "register")
        if "application/json" not in request.headers.get("content-type", "").lower():
            return self._error(request, "register", "invalid_client_metadata", "Content-Type must be application/json", 415)
        raw = await request.body()
        if len(raw) > MAX_BODY:
            return self._error(request, "register", "invalid_client_metadata", "request too large", 413)
        try:
            meta = json.loads(raw)
            uris = meta["redirect_uris"]
            if not isinstance(meta, dict) or not isinstance(uris, list) or not uris:
                raise ValueError
        except (ValueError, KeyError, TypeError):
            return self._error(request, "register", "invalid_client_metadata", "a JSON object with redirect_uris is required")
        bad = [u for u in uris if not self._redirect_ok(u)]
        if len(uris) > 20:
            return self._error(request, "register", "invalid_client_metadata", "at most 20 redirect_uris")
        if bad:
            return self._refused(request, "register", bad)
        self.audit.emit({"type": "oauth_client_registered", "ip": self._ip(request), "client_name": str(meta.get("client_name", ""))[:80],
                         "redirect_uris": uris[:5]})
        # Not a new client: every registration receives the one pre-registered public client. No secret, ever.
        return JSONResponse({"client_id": self.s.connector_client_id, "client_id_issued_at": int(self.clock()),
                             "redirect_uris": uris, "token_endpoint_auth_method": "none",
                             "grant_types": ["authorization_code", "refresh_token"], "response_types": ["code"],
                             "scope": self.scope, "client_name": "Azure Terraform MCP connector"},
                            status_code=201, headers=NO_STORE)

    # ------------------------------------------------------------------ authorize
    async def h_authorize(self, request: Request) -> Response:
        if self._limited(request, "authorize"):
            return self._too_many(request, "authorize")
        q = request.query_params
        # client and redirect first: on any doubt answer here and never redirect anywhere
        if q.get("client_id") != self.s.connector_client_id:
            return self._error(request, "authorize", "invalid_client", "unknown client_id")
        if len(q.getlist("redirect_uri")) != 1 or not self._redirect_ok(q.get("redirect_uri")):
            return self._refused(request, "authorize", q.getlist("redirect_uri") or [""])
        if q.get("response_type") != "code":
            return self._error(request, "authorize", "unsupported_response_type", "only response_type=code is supported")
        challenge = q.get("code_challenge", "")
        if q.get("code_challenge_method") != "S256" or not (43 <= len(challenge) <= 128) or not all(c.isalnum() or c in "-._~" for c in challenge):
            return self._error(request, "authorize", "invalid_request", "PKCE is required: code_challenge with code_challenge_method=S256")
        state = q.get("state", "")
        if not state or len(state) > 2048:
            return self._error(request, "authorize", "invalid_request", "state is required")
        # Entra returns to OUR callback; the client's redirect URI and state ride along inside the signed state
        params = {"client_id": self.s.connector_client_id, "response_type": "code", "redirect_uri": self.callback,
                  "response_mode": "query", "scope": self.scope,      # forced: requested scopes and 'resource' are ignored
                  "state": self._seal_state(q["redirect_uri"], state, challenge),
                  "code_challenge": challenge, "code_challenge_method": "S256"}
        if q.get("prompt") in ("login", "select_account", "consent", "none"):
            params["prompt"] = q["prompt"]
        if q.get("login_hint") and len(q["login_hint"]) <= 256:
            params["login_hint"] = q["login_hint"]
        return RedirectResponse(f"{self.entra_authorize}?{urlencode(params)}", status_code=302, headers=NO_STORE)

    # ------------------------------------------------------------------ callback (the redirect URI registered in Entra)
    async def h_callback(self, request: Request) -> Response:
        if self._limited(request, "callback"):
            return self._too_many(request, "callback")
        q = request.query_params
        data, why = self._open_state(q.get("state") if len(q.getlist("state")) == 1 else None)
        if data is None:
            # no valid signed state -> we do not know where the browser belongs -> answer here, never redirect
            return self._error(request, "callback", "invalid_request", f"state is not valid ({why}). Start the sign-in again from the client.")
        target = data.get("ru")
        if not self._redirect_ok(target):       # the policy may have been tightened since the state was signed
            return self._refused(request, "callback", [target], "invalid_request")
        out = {}
        if q.get("error"):
            error = q["error"] if re.fullmatch(r"[a-z_]{1,64}", q["error"]) else "server_error"
            text = "".join(ch if ch.isascii() and ch.isprintable() else " " for ch in q.get("error_description", ""))[:300]
            out = {"error": error, **({"error_description": text} if text else {})}
            self.audit.emit({"type": "oauth_callback", "outcome": "error", "error": error, "detail": text, "redirect_uri": describe_uri(target),
                             "ip": self._ip(request)})
        else:
            code = q.get("code", "")
            if not code or len(code) > 4096 or len(q.getlist("code")) != 1:
                return self._error(request, "callback", "invalid_request", "the identity provider returned no authorization code")
            out = {"code": self._wrap_code(code, target)}
            self.audit.emit({"type": "oauth_callback", "outcome": "ok", "redirect_uri": describe_uri(target), "ip": self._ip(request)})
        out["state"] = data["st"]
        return RedirectResponse(f"{target}{'&' if '?' in target else '?'}{urlencode(out)}", status_code=302,
                                headers={**NO_STORE, "Referrer-Policy": "no-referrer"})

    # ------------------------------------------------------------------ token
    async def h_token(self, request: Request) -> Response:
        if self._limited(request, "token"):
            return self._too_many(request, "token")
        if "application/x-www-form-urlencoded" not in request.headers.get("content-type", "").lower():
            return self._error(request, "token", "invalid_request", "Content-Type must be application/x-www-form-urlencoded", 415)
        raw = await request.body()
        if len(raw) > MAX_BODY:
            return self._error(request, "token", "invalid_request", "request too large", 413)
        try:
            form = dict(parse_qsl(raw.decode("utf-8"), keep_blank_values=True, strict_parsing=bool(raw)))
        except (ValueError, UnicodeDecodeError):
            return self._error(request, "token", "invalid_request", "malformed form body")
        if form.get("client_id") != self.s.connector_client_id:
            return self._error(request, "token", "invalid_client", "unknown client_id", 401)
        grant = form.get("grant_type")
        out = {"client_id": self.s.connector_client_id, "client_secret": self.s.connector_client_secret, "grant_type": grant}
        if grant == "authorization_code":
            if not self._redirect_ok(form.get("redirect_uri")):
                return self._refused(request, "token", [form.get("redirect_uri", "")], "invalid_grant")
            if not form.get("code") or not form.get("code_verifier"):
                return self._error(request, "token", "invalid_request", "code and code_verifier are required")
            code = self._unwrap_code(form["code"], form["redirect_uri"])
            if code is None:
                return self._error(request, "token", "invalid_grant", "the code was not issued by this server for this redirect_uri")
            # Entra saw OUR callback at /authorize, so it must see the same value here
            out.update(code=code, redirect_uri=self.callback, code_verifier=form["code_verifier"], scope=self.scope)
        elif grant == "refresh_token":
            if not form.get("refresh_token"):
                return self._error(request, "token", "invalid_request", "refresh_token is required")
            out.update(refresh_token=form["refresh_token"], scope=self.scope)       # scope cannot be widened
        else:
            return self._error(request, "token", "unsupported_grant_type", "only authorization_code and refresh_token")
        try:
            status, body = self._post(self.entra_token, out)       # fixed URL; 'resource' and client-supplied secrets are dropped
        except Exception as e:  # noqa: BLE001
            self.audit.emit({"type": "oauth_upstream_error", "error": type(e).__name__})
            return JSONResponse({"error": "temporarily_unavailable", "error_description": "the identity provider did not answer"},
                                status_code=503, headers=NO_STORE)
        body = body if isinstance(body, dict) else {}
        ok = status == 200 and "access_token" in body
        self.audit.emit({"type": "oauth_token", "grant": grant, "outcome": "ok" if ok else "refused", "ip": self._ip(request),
                         "error": None if ok else str(body.get("error", status))[:60]})
        if not ok and "error" not in body:
            body = {"error": "server_error", "error_description": "unexpected answer from the identity provider"}
        return JSONResponse({k: body[k] for k in PASS_THROUGH if k in body}, status_code=200 if ok else (status if 400 <= status < 500 else 400),
                            headers=NO_STORE)

    def app(self) -> Starlette:
        routes = [Route(p, self.h_prm) for p in ("/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp")]
        routes += [Route(p, self.h_as) for p in ("/.well-known/oauth-authorization-server", "/.well-known/oauth-authorization-server/mcp",
                                                  "/.well-known/openid-configuration", "/mcp/.well-known/openid-configuration")]
        routes += [Route("/register", self.h_register, methods=["POST"]), Route("/authorize", self.h_authorize, methods=["GET"]),
                   Route(CALLBACK_PATH, self.h_callback, methods=["GET"]), Route("/token", self.h_token, methods=["POST"])]
        return Starlette(routes=routes)


FACADE_PATHS = ("/.well-known/", "/register", "/authorize", "/token", "/mcp/.well-known/", CALLBACK_PATH)
