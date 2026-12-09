"""The out-of-band approval channel: a small web page + JSON API, served by the PRIVILEGED process on
its own host name. It is deliberately not part of the MCP tool surface.

* Tokens must be issued for the *approval* audience (a separate Entra app registration), to the
  approval page's own client id, with the ``approve`` scope. The MCP connector's token is rejected.
* The page signs in with the authorization code flow + PKCE in its own script (no library, no CDN).
* The sign-in must be fresh (``auth_time``/``iat``), optionally with MFA / an authentication context.
* API (bearer token in the Authorization header, so there is no cookie to forge requests with):
    GET  /api/pending                      plans waiting for a decision
    GET  /api/plans/{id}                   what exactly would happen (summary, risk, cost, policy, digest)
    POST /api/plans/{id}/decision          {"decision": "approve"|"reject", "comment": "...", "digest": "..."}
    GET  /api/freeze, POST /api/freeze     kill switch (admin role): {"frozen": true|false, "reason": "..."}
"""
from __future__ import annotations

import html
import json
import time

from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import HTMLResponse, JSONResponse, Response
from starlette.routing import Route

from .approvals import ApprovalError, ApprovalService
from .audit import AuditLog
from .guard import Guard
from .identity import AuthError, Authenticator
from .sanitize import deep_clean

AUTHORITY_HOST = "https://login.microsoftonline.com"


def security_headers(authority_origin: str = AUTHORITY_HOST) -> dict:
    """No third-party script source at all (v2.3.11): the page runs only its own two scripts. The only other origin
    the page may talk to is the Entra ID token endpoint."""
    return {
        "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; "
                                   f"connect-src 'self' {authority_origin}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        "Strict-Transport-Security": "max-age=31536000",
    }


SECURITY_HEADERS = security_headers()

PAGE = """<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Approve infrastructure change</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font:15px system-ui,sans-serif;max-width:880px;margin:2rem auto;padding:0 1rem;color:#111}
.card{border:1px solid #ccc;border-radius:8px;padding:1rem;margin:1rem 0}.bad{color:#b00020;font-weight:600}
.risk-high,.risk-critical{color:#b00020}.destroy{background:#fde7e9;border-color:#b00020}.hint{color:#444}
button{font:inherit;padding:.5rem 1rem;margin-right:.5rem}pre{white-space:pre-wrap}textarea{width:100%;height:4rem}</style></head>
<body><h1>Approve infrastructure change</h1>
<p>You are deciding with <b>your own, freshly signed-in account</b>. This page is the only place a plan can be approved;
the chat agent cannot approve anything. Read the change below before you decide.</p>
<div id="app" data-state="loading">Signing in...</div>
<noscript><p class="bad">This page needs JavaScript to sign you in.</p></noscript>
<script id="cfg" type="application/json">__CONFIG__</script>
<script src="/boot.js"></script><script src="/app.js"></script></body></html>"""

# Loaded BEFORE app.js and independent of it: whatever goes wrong afterwards (app.js not loaded, a script error, a
# sign-in that never comes back), the page says so instead of showing "Signing in..." forever.
BOOT_JS = r"""
(function () {
  var app = document.getElementById('app');
  function show(title, hint) {
    if (!app || app.getAttribute('data-state') !== 'loading') return;
    app.setAttribute('data-state', 'error');
    app.textContent = '';
    var p = document.createElement('p'); p.className = 'bad'; p.textContent = title; app.appendChild(p);
    var h = document.createElement('p'); h.className = 'hint'; h.textContent = hint; app.appendChild(h);
    var b = document.createElement('button'); b.id = 'retry'; b.textContent = 'Retry';
    b.onclick = function () { location.replace(location.pathname + location.search); };
    app.appendChild(b);
  }
  window.addEventListener('error', function (e) {
    show('The approval page could not start', (e && e.message ? e.message + '. ' : '') +
      'Reload the page. If it keeps happening, a browser extension or a proxy may be blocking the scripts of this page.');
  }, true);
  window.addEventListener('unhandledrejection', function (e) {
    show('The approval page stopped with an error', String((e && e.reason && e.reason.message) || (e && e.reason) || 'unknown error'));
  });
  // a page restored from the back/forward cache (Back from the sign-in page) would sit in "loading" forever
  window.addEventListener('pageshow', function (e) { if (e.persisted) location.reload(); });
  window.__watchdog = setTimeout(function () {
    show('Sign-in did not finish - no answer after 20 seconds',
      'Check that this browser can reach login.microsoftonline.com and that pop-up/script blockers allow this page, then retry.');
  }, 20000);
})();
"""

# Authorization code flow with PKCE, written out in plain JavaScript: no library, no third-party script (v2.3.11).
# The access token lives in a variable only (never in sessionStorage/localStorage); sessionStorage holds, for the
# duration of the redirect, the PKCE verifier, the state, the nonce and the address to come back to.
APP_JS = r"""
'use strict';
const app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const TX = 'tfmcp.signin', PLAN_RE = /^[0-9a-f]{12}$/;
let token = null, cfg = null;

const HINTS = {
  AADSTS9002326: 'The redirect URI of the approval app is not registered as type "Single-page application". An administrator re-runs the installer (it registers it as SPA), or moves the URI from "Web" to "Single-page application" in Entra ID > App registrations > Authentication.',
  AADSTS50011: 'The address of this page is not a registered redirect URI of the approval app. An administrator re-runs the installer, or adds ' + location.origin + '/ as a "Single-page application" redirect URI.',
  AADSTS65001: 'Consent is missing for the approval app. An administrator grants consent in Entra ID > Enterprise applications > Permissions.',
  AADSTS90094: 'Consent is missing for the approval app. An administrator grants consent in Entra ID > Enterprise applications > Permissions.',
  AADSTS50105: 'Your account is not assigned to the approval app. Ask an administrator for the approver role.',
  AADSTS700016: 'The approval app registration was not found in this tenant. An administrator re-runs the installer.',
  AADSTS53003: 'A Conditional Access policy blocked the sign-in.',
  AADSTS50058: 'No sign-in happened. Retry and complete the sign-in.',
  access_denied: 'The sign-in was cancelled or refused.',
};
function done(state) { clearTimeout(window.__watchdog); app.dataset.state = state; }
function retryUrl(plan) { return '/' + (plan && PLAN_RE.test(plan) ? '?plan=' + plan : ''); }
function fail(title, detail, plan) {
  done('error');
  const text = String(detail || ''), code = (text.match(/AADSTS\d+/) || [])[0];
  const hint = HINTS[code] || HINTS[String(title)] || '';
  app.innerHTML = `<p class="bad" id="err">${esc(title)}</p>${text ? `<pre id="errd">${esc(text)}</pre>` : ''}
    ${hint ? `<p class="hint" id="hint">${esc(hint)}</p>` : ''}<p><button id="retry">Sign in again</button></p>`;
  document.getElementById('retry').onclick = () => location.assign(retryUrl(plan));
}
const b64u = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const rand = n => b64u(crypto.getRandomValues(new Uint8Array(n)));
function b64uJson(part) {
  const t = part.replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(decodeURIComponent(Array.from(atob(t), c => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join('')));
}
function currentPlan() { const id = new URLSearchParams(location.search).get('plan'); return id && PLAN_RE.test(id) ? id : null; }

async function beginSignIn() {
  if (!(window.crypto && crypto.subtle)) throw new Error('This browser does not offer the Web Crypto API here (the page must be opened over https).');
  const plan = currentPlan(), verifier = rand(48), nonce = rand(16);
  // the plan id also travels in "state", so the way back is known even if the browser drops sessionStorage
  const state = rand(24) + '.' + (plan || '');
  const challenge = b64u(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  sessionStorage.setItem(TX, JSON.stringify({state, verifier, nonce, plan, ts: Date.now()}));
  // prompt=login + max_age=0: always a fresh interactive sign-in, never a silent one
  const q = new URLSearchParams({client_id: cfg.clientId, response_type: 'code', redirect_uri: location.origin + '/',
    response_mode: 'fragment', scope: cfg.scope + ' openid', state, nonce, code_challenge: challenge,
    code_challenge_method: 'S256', prompt: 'login', max_age: '0'});
  app.textContent = 'Redirecting to the Microsoft sign-in page...';
  location.assign(cfg.authority + '/oauth2/v2.0/authorize?' + q);
}

// Returns true when a token was obtained, false when an error was shown, null when this is not a sign-in answer.
async function finishSignIn() {
  const frag = new URLSearchParams(location.hash.replace(/^#/, '')), query = new URLSearchParams(location.search);
  const r = (frag.has('code') || frag.has('error')) ? frag : ((query.has('code') || query.has('error')) ? query : null);
  if (!r) return null;
  const state = r.get('state') || '', planFromState = state.split('.')[1] || '';
  let tx = null;
  try { tx = JSON.parse(sessionStorage.getItem(TX) || 'null'); } catch (e) { tx = null; }
  sessionStorage.removeItem(TX);
  const plan = (tx && tx.plan) || (PLAN_RE.test(planFromState) ? planFromState : null);
  history.replaceState(null, '', retryUrl(plan));          // the code / error never stays in the address bar or the history
  if (r.has('error')) {
    fail('Sign-in failed: ' + r.get('error') + (r.get('error_subcode') ? ' (' + r.get('error_subcode') + ')' : ''),
         r.get('error_description') || HINTS[r.get('error')] || '', plan);
    return false;
  }
  if (!tx || !tx.state || tx.state !== state) {
    fail('Sign-in could not be completed', 'The answer from the sign-in page does not belong to a sign-in started in this tab (state mismatch). ' +
         'This happens when the page was opened in another tab or the browser cleared the session data. Sign in again.', plan);
    return false;
  }
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000);
  let resp, body;
  try {
    resp = await fetch(cfg.authority + '/oauth2/v2.0/token', {method: 'POST', signal: ctl.signal, credentials: 'omit', cache: 'no-store',
      headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams({client_id: cfg.clientId, grant_type: 'authorization_code', code: r.get('code'),
        redirect_uri: location.origin + '/', code_verifier: tx.verifier, scope: cfg.scope + ' openid'})});
    body = await resp.json();
  } catch (e) {
    fail('Sign-in could not be completed', 'The token request to ' + new URL(cfg.authority).host + ' failed (' + (e.name === 'AbortError' ? 'no answer after 15 seconds' : e.message) +
         '). If the redirect URI of the approval app is registered as "Web" instead of "Single-page application", the browser blocks this request (AADSTS9002326).', plan);
    return false;
  } finally { clearTimeout(timer); }
  if (!resp.ok || !body.access_token) {
    fail('Sign-in failed: ' + (body.error || 'HTTP ' + resp.status), body.error_description || '', plan);
    return false;
  }
  if (body.id_token) {
    let n = null;
    try { n = b64uJson(body.id_token.split('.')[1]).nonce; } catch (e) { n = null; }
    if (n !== tx.nonce) { fail('Sign-in could not be completed', 'The sign-in answer does not match this request (nonce mismatch). Sign in again.', plan); return false; }
  }
  token = body.access_token;                                  // memory only
  return true;
}

async function api(path, body) {
  const r = await fetch(path, {method: body ? 'POST' : 'GET', headers: {'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'},
    body: body ? JSON.stringify(body) : undefined});
  let j = {};
  try { j = await r.json(); } catch (e) { j = {}; }
  if (!r.ok) { const err = new Error(j.error || 'HTTP ' + r.status); err.status = r.status; throw err; }
  return j;
}
async function showList() {
  const d = await api('/api/pending');
  app.innerHTML = '<h2>Waiting for a decision</h2>' + (d.pending.length ? d.pending.map(p =>
    `<div class="card"><a href="/?plan=${esc(p.plan_id)}">${esc(p.destroy ? 'DESTROY' : 'Apply')} ${esc(p.deployment)} in ${esc(p.environment)}</a>
     - requested by ${esc(p.requested_by)}</div>`).join('') : '<p>Nothing is waiting.</p>');
  done('list');
}
async function showPlan(id) {
  const p = await api('/api/plans/' + encodeURIComponent(id));
  app.innerHTML = `<div class="card ${p.destroy ? 'destroy' : ''}"><h2>${esc(p.headline)}</h2>
   <p>Requested by <b>${esc(p.requested_by)}</b>: ${esc(p.justification)}</p>
   <p class="risk-${esc(p.risk_level)}">Risk: <b>${esc(p.risk_level).toUpperCase()}</b> - ${esc((p.risk_reasons || []).join(' '))}</p>
   <ul>${(p.changes || []).map(c => `<li>${esc(c.text)}</li>`).join('')}</ul>
   <p>${esc(p.cost_summary)}</p>
   ${(p.policy_violations || []).map(v => `<p class="bad">Policy: ${esc(v)}</p>`).join('')}
   ${(p.policy_warnings || []).map(v => `<p>Warning: ${esc(v)}</p>`).join('')}
   ${p.ephemeral ? `<p><b>Time-boxed:</b> will be destroyed automatically after ${esc(p.ephemeral.ttl_hours)} hours without another approval.</p>` : ''}
   <p>Plan ${esc(p.plan_id)}, expires ${esc(p.plan_expires_at)}. Status: ${esc(p.status)}. Signed in as ${esc(p.you)}.</p>
   ${p.you_may_decide && p.status === 'pending' ? `<textarea id="c" placeholder="Comment (optional)"></textarea>
     <p><button id="ok">Approve exactly this</button><button id="no">Reject</button></p><p class="bad" id="msg"></p>` : '<p><b>You cannot decide this plan.</b></p>'}</div>`;
  done('plan');
  const decide = async decision => { try { const r = await api('/api/plans/' + encodeURIComponent(id) + '/decision',
      {decision, comment: document.getElementById('c').value, digest: p.changes_digest});
      app.innerHTML = `<div class="card"><h2>${esc(r.status)}</h2><p>You can close this page.</p></div>`; done('decided'); }
    catch (e) { if (e.status === 401) fail('Your sign-in is no longer valid', e.message, id); else document.getElementById('msg').textContent = e.message; } };
  if (document.getElementById('ok')) { document.getElementById('ok').onclick = () => decide('approve'); document.getElementById('no').onclick = () => decide('reject'); }
}
(async () => {
  try {
    cfg = JSON.parse(document.getElementById('cfg').textContent);
    const signedIn = await finishSignIn();
    if (signedIn === false) return;
    if (signedIn === null) { await beginSignIn(); return; }
    const id = currentPlan();
    await (id ? showPlan(id) : showList());
  } catch (e) {
    fail(e && e.status === 401 ? 'Not authorized' : 'The approval page stopped with an error', (e && e.message) || String(e), currentPlan());
  }
})();
"""


def create_approval_app(approvals: ApprovalService, guard: Guard, audit: AuditLog, authenticator: Authenticator,
                        *, tenant_id: str, client_id: str, scope: str, authority_host: str = AUTHORITY_HOST) -> Starlette:
    # authority_host is a parameter for the browser test only (a local stub of Entra ID); the server never passes it.
    config = json.dumps({"clientId": client_id, "authority": f"{authority_host}/{tenant_id}", "scope": scope})
    SECURITY_HEADERS = security_headers(authority_host)

    def reply(body, status: int = 200) -> JSONResponse:
        return JSONResponse(deep_clean(body), status_code=status, headers=SECURITY_HEADERS)

    async def run(request: Request, action: str, fn):
        started = time.monotonic()
        headers = {k.lower(): v for k, v in request.headers.items()}
        args = {"plan_id": request.path_params.get("plan_id")}
        try:
            identity = authenticator.authenticate(headers)
        except AuthError as e:
            audit.emit({"type": "auth_rejected", "path": request.url.path, "reason": str(e), "channel": "approval"})
            return reply({"error": "unauthorized: " + str(e)}, 401)
        try:
            result = await fn(identity)
        except ApprovalError as e:
            audit.record(identity, action, args, "denied", error=str(e), duration_ms=(time.monotonic() - started) * 1000,
                         extra={"channel": "approval"})
            return reply({"error": str(e)}, e.status)
        except Exception as e:  # noqa: BLE001
            event = audit.record(identity, action, args, "error", error=f"{type(e).__name__}: {e}", extra={"channel": "approval"})
            return reply({"error": f"internal error, reference {event['audit_id']}"}, 500)
        audit.record(identity, action, args, "ok", duration_ms=(time.monotonic() - started) * 1000, extra={"channel": "approval"})
        return reply(result)

    async def index(request: Request) -> Response:
        return HTMLResponse(PAGE.replace("__CONFIG__", html.escape(config, quote=False)), headers=SECURITY_HEADERS)

    async def app_js(request: Request) -> Response:
        return Response(APP_JS, media_type="application/javascript", headers=SECURITY_HEADERS)

    async def boot_js(request: Request) -> Response:
        return Response(BOOT_JS, media_type="application/javascript", headers=SECURITY_HEADERS)

    async def healthz(request: Request) -> Response:
        return JSONResponse({"status": "ok"})

    async def pending(request: Request):
        async def fn(identity):
            return {"pending": approvals.pending(identity)}
        return await run(request, "approval:pending", fn)

    async def plan(request: Request):
        async def fn(identity):
            return approvals.view(identity, request.path_params["plan_id"])
        return await run(request, "approval:view", fn)

    async def decision(request: Request):
        async def fn(identity):
            try:
                body = await request.json()
                choice = body["decision"]
                if choice not in ("approve", "reject") or not isinstance(body.get("digest", ""), str):
                    raise ValueError
            except (ValueError, KeyError, TypeError):
                raise ApprovalError('Body must be {"decision": "approve"|"reject", "comment": "...", "digest": "..."}', 400) from None
            return approvals.decide(identity, request.path_params["plan_id"], choice == "approve",
                                    str(body.get("comment") or ""), body.get("digest", ""))
        return await run(request, "approval:decide", fn)

    async def freeze(request: Request):
        async def fn(identity):
            approvals.check_caller(identity)
            if request.method == "GET":
                return {"frozen": guard.frozen(fresh=True)}
            if "admin" not in approvals._roles(identity):
                raise ApprovalError("Only an administrator can set or lift the freeze.", 403)
            try:
                body = await request.json()
                frozen, reason = body["frozen"], str(body.get("reason") or "")
                if not isinstance(frozen, bool) or len(reason.strip()) < 5:
                    raise ValueError
            except (ValueError, KeyError, TypeError):
                raise ApprovalError('Body must be {"frozen": true|false, "reason": "at least 5 characters"}', 400) from None
            return guard.set_freeze(frozen, identity, reason)
        return await run(request, "approval:freeze", fn)

    return Starlette(routes=[Route("/", index), Route("/app.js", app_js), Route("/boot.js", boot_js), Route("/healthz", healthz),
                             Route("/api/pending", pending), Route("/api/plans/{plan_id}", plan),
                             Route("/api/plans/{plan_id}/decision", decision, methods=["POST"]),
                             Route("/api/freeze", freeze, methods=["GET", "POST"])])
