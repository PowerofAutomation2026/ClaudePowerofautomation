# Security

**Status:** built and tested without an Azure tenant. Controls are unit-tested and exercised over HTTP with
locally signed tokens; none has been confirmed against live Entra ID / Azure. Read [THREAT-MODEL.md](THREAT-MODEL.md).

## Controls and where they are enforced
| Control | Enforced by |
|---|---|
| No apply/destroy without a human decision outside the agent | approval service (`tfmcp/approvals.py`, `approval_app.py`) + executor (`service._op_apply`) |
| Front-end cannot change Azure or approve | Azure RBAC: custom read-only role; `control` container read-only for its identity |
| Front-end cannot overwrite, lock or delete Terraform state; it can only create the empty state of a new deployment (v2.3.10) | Azure RBAC on the `tfstate` container: `Storage Blob Data Reader` + custom role `State seed` (`blobs/read`, `blobs/add/action`; no `blobs/write`, no `blobs/delete`) - `out/role-stateSeed.json`; server: `service._seed_state` (`If-None-Match: *`) |
| A state that holds resources is only applied to if an earlier apply wrote it (v2.3.10) | executor: `service._check_state_provenance`, marker `applied/<env>/<deployment>.json` in the trusted control store |
| Apply identity cannot grant roles, remove locks, change policy, delete resource groups (or prod data resources) | custom role definitions (`out/role-*.json`, defined in the deploy script) |
| Production resource groups and the MCP's own resource group cannot be deleted | CanNotDelete locks |
| Tagged `protected=true` resources cannot be deleted | Azure Policy `denyAction` (`-EnableDenyDeletePolicy`) |
| Protected deployments are never destroyed via MCP | flag in the trusted control store, checked at plan, approval, execution |
| Kill switch / quotas / change windows / rate limits / anomaly freeze | `tfmcp/guard.py` |
| Roles and per-user visibility | `service.roles_of`, `_need`, `_sees`, `_owns` |
| Untrusted output and log scrubbing | `tfmcp/sanitize.py` |
| Template/policy integrity | `tfmcp/integrity.py`, `integrity.json` |

## Terraform state: what the front-end may do (changed in v2.3.10)
Until v2.3.9 the front-end identity was read-only on the `tfstate` container. That broke the first plan of every new
deployment: when the state blob does not exist, the Terraform azurerm backend creates it during `terraform init`
(it takes a lease and writes an empty state; `-lock=false` does not change that), which the read-only identity is
refused (403). Planning against a local backend is not an option, because a saved plan carries its backend
configuration and the executor applies exactly that file.

Now the server creates the blob itself before `init`: a valid, empty Terraform state (version 4, serial 0, a new
lineage, no resources) with `If-None-Match: *`. With a state present, `init`, `plan -lock=false` and `show` only
read (checked against Terraform 1.9.8: one List Blobs and Get Blob calls, no Put, no Lease). For that single write
the front-end identity has the custom role **Azure Terraform MCP State seed (`<prefix>`)** on the `tfstate`
container only:
`Microsoft.Storage/storageAccounts/blobServices/containers/blobs/read` and `.../blobs/add/action`.
Per Microsoft's documentation, Put Blob for a blob that does not exist is authorized by `blobs/add/action`;
overwriting an existing blob, Lease Blob (the Terraform lock) and Put Block List need `blobs/write`, and Delete
Blob needs `blobs/delete` - the front-end has neither. (Like every Azure control here: taken from the
documentation and tested with fakes; confirm in your sandbox that a second upload to the same state key by the
front-end identity is refused.)

What this adds to a **compromised front-end**: it could create a state blob with content of its choice for a
deployment name that has no state yet (a new name, or a name freed by a destroy). It still cannot touch an existing
state. A crafted state could claim that existing Azure resources in the environment's resource group belong to
the new deployment, so that the plan would change or delete them. Bounds:
* the executor refuses to apply when the state contains resources but no apply ever ran for that deployment. The
  proof is a marker in the `control` container (`applied/<env>/<deployment>.json`), written by the executor right
  before `terraform apply` and removed after a successful destroy; the front-end cannot write `control`, so forged
  deployment records or history in `plans` do not help. A legitimately seeded state has no resources and passes;
  if no state blob exists at that moment, the executor creates the empty one itself first, so nothing can be
  created in its place between the check and `terraform apply`;
* independently, the executor still derives the real changes from the plan file (`terraform show -json`), re-runs
  policy and delete quotas, and a human approves exactly those changes on the approval page - a crafted state
  cannot hide a delete or an update;
* the apply identity only reaches the environment resource groups; blob versioning keeps 30 days of state history.

Upgrade note: the first time a v2.3.10 executor starts, it gives the marker to every state that already contains
resources (until then nothing but the executor could write `tfstate`). This is trust-on-first-start: the installer
assigns the new role a few minutes before the new executor starts, so a front-end that was *already* compromised
at upgrade time could slip a crafted state into that window. Residual: a compromised front-end can create junk or
crafted state blobs for unused names; the result is a refused apply (denial of service for that name, audit event
`apply_refused`) until an administrator deletes the blob. If the role is missing, plans for new deployments fail
with an error that names the role and the fix (re-run `Install.cmd`).

## Approval: who clicks (changed in v2.3.7)
Every apply and destroy still needs a decision **outside the agent**: one click on the approval page, after a fresh
sign-in there, for exactly the plan shown (digest-bound, single use, 30 minutes). The agent has no tool to approve,
so a hijacked or prompt-injected agent cannot apply anything on its own. That part did not change.

What changed: by default the click may come from **the requester themselves, in every environment including prod**
(`require_approval: false`, `allow_self_approval: true`). Honestly:
* This **removes the two-person control**. A single requester - or anyone who controls that requester's account and
  can complete a fresh sign-in as them - can plan and approve a production change alone. Insider misuse and a fully
  compromised requester account are no longer stopped by a second human; they are only limited by the policy gate,
  budgets, quotas, the anomaly freeze, protected deployments and the audit trail (`self_approved: true` is recorded
  and can be alerted on).
* What it keeps: the approval cannot be given in chat, by the agent, by another requester, or with an old sign-in.
* To get the two-person rule back for production: `-RequireSecondApprover` (installer: also `-SecondApproverUpn`,
  config `requireSecondApprover`). Then the requester cannot approve their own plan in the `-ApprovalEnvironments`
  and a different person with the approver role must. Recommended wherever production changes need a reviewer.
* A re-run of the installer applies whichever mode you choose to the existing installation.

## OAuth facade for "Dynamic discovery" (v2.3, default)
Copilot Studio's *Dynamic discovery* needs RFC 9728/8414 metadata and RFC 7591 client registration. Entra ID
offers no registration endpoint and Easy Auth answers 401 without a challenge, so in `-ConnectorAuth dynamic` the
MCP front-end serves a small facade (`tfmcp/oauth_facade.py`): `/.well-known/oauth-protected-resource`,
`/.well-known/oauth-authorization-server`, `POST /register`, `GET /authorize`, `GET /oauth/callback` (v2.3.6),
`POST /token`.

**What changes, honestly:**
* Easy Auth on the front-end is set to *allow anonymous*, so it is **no longer a second layer in front of `/mcp`**.
  `/mcp` is protected by the server's own token validation only (signature, audience, tenant, client allow-list,
  scope, age - unchanged and tested: every method without a valid token gets 401). A bug there would not be
  caught by the platform. Use `-ConnectorAuth manual` if you want Easy Auth in front and accept seven pasted values.
* The facade endpoints are **unauthenticated by design**. What limits them: URLs built only from the configured
  `PUBLIC_BASE_URL` (never the Host header); the client `redirect_uri` must pass the redirect policy (below);
  one fixed client; PKCE S256 and `state` required;
  scopes forced to the MCP scope; `resource` dropped; `/authorize` redirects only to Entra for your tenant;
  `/token` posts only to Entra's fixed token URL; 8 KB body limit; per-address rate limits (register 30/min,
  token 300/min, authorize 120/min - loose on purpose since v2.3.7, because all users of Copilot Studio reach
  `/register` and `/token` from the same few Power Platform addresses); `no-store`; every registration, refusal and token exchange is logged
  (without codes, tokens or the secret).
* The front-end now **holds the connector app's client secret** (a Container Apps secret) to complete the code
  exchange. `/register` hands every caller the same public `client_id` and never a secret, but `/token` adds the
  secret for anyone presenting a valid authorization code + PKCE verifier for an allowed redirect URI. An
  attacker therefore still needs a real user sign-in at Entra *and* control of an allowed redirect URI to obtain
  a token. A compromised front-end container can read this secret (it could already see users' tokens).
* **Redirect URIs and the server's own callback (v2.3.6).** Copilot Studio does not use one fixed redirect URI:
  each connector gets its own (`https://global.consent.azure-apim.net/redirect/<connector>`, possibly on a
  regional `<name>.consent.azure-apim.net` host). Entra ID only redirects to URIs registered on the app, so the
  facade now sends Entra back to **its own** `https://<front-end>/oauth/callback` (the only dynamic-mode redirect
  URI registered in Entra) and carries the client's redirect URI and `state` through the sign-in inside a
  **signed `state`** (HMAC-SHA256, key `FACADE_STATE_KEY` = Container Apps secret `facade-state-key`, 10-minute
  lifetime, bound to the client id; a hash of the PKCE challenge is included). The callback redirects **only** to
  the URI inside a state it signed itself, after checking it against the policy again; with a missing, altered,
  expired or foreign state it answers 400 and redirects nowhere. The code given to the client is bound (HMAC) to
  that redirect URI, so `/token` still refuses a code presented with a different `redirect_uri`. Nothing is stored
  server-side (works with several replicas). Limits, honestly: a signed state is **not single-use** (it can be
  replayed within 10 minutes - it then carries an Entra code, which *is* single-use and useless without the PKCE
  verifier); the PKCE-hash inside the state is informational, because the callback never sees the challenge -
  Entra enforces PKCE.
* **Redirect policy (`-RedirectPolicy`, default `power-platform`).** Which client redirect URIs the facade accepts:
  * `power-platform`: `https://<one label>.consent.azure-apim.net/redirect` or `.../redirect/<one segment>` -
    https only, lower-case host, no port, user info, query or fragment, segment `[A-Za-z0-9._-]{1,128}` - plus the
    exact URIs of `-ExtraRedirectUris`. Compared as a raw string, never after URL normalisation.
  * `exact`: only `https://global.consent.azure-apim.net/redirect` and `-ExtraRedirectUris`.

  **The trade-off of `power-platform`:** that redirect family belongs to Power Platform as a whole, not to *your*
  connector. Anyone - including a maker in **another tenant** - can build a connector whose redirect URI passes,
  point it at this server and start a sign-in. What they do **not** get by that: a token requires a real Entra
  sign-in **in your tenant** by one of your users (the facade only ever uses your tenant's endpoints); the code
  goes to Microsoft's consent service, not to a host the attacker runs; the token has this API's audience and
  scope only; it passes `/mcp` only with the connector app as `azp`; the user's own role applies; apply/destroy
  still need the out-of-band approval. What remains: a user of yours who is tricked into completing a sign-in for
  a foreign connector gives that connector's *connection* a token that acts as them on this API (a consent-phishing
  shape; whether Power Platform's own session binding prevents it was **not verified**). We also rely on every
  host under `consent.azure-apim.net` being operated by Microsoft - not verified beyond the domain being theirs.
  To narrow it: `-RedirectPolicy exact` with `-ExtraRedirectUris <the URI your connector shows>` (the refused URI
  is in the error text and in the log, see GUIDE.md); Conditional Access on the API app; `-SecurityGroupId`
  (assignment required on the API app); the unchanged `azp` allow-list (connector app only).
* **Client authentication at `/token` (v2.3.7).** A Power Platform connector is a confidential OAuth client and
  expects a client secret. `/register` therefore honours `token_endpoint_auth_method`: `none` gets no secret;
  `client_secret_post`, `client_secret_basic` or nothing (RFC 7591 default) gets a **facade secret**
  (`fcs1.<time>.<HMAC with FACADE_STATE_KEY>`; never the Entra secret, which still never leaves the server).
  `/token` accepts it in the body or as HTTP Basic and refuses a wrong one (401 `invalid_client`). Be clear about
  what this is: **not a security control** - registration is open, so anyone can obtain a facade secret. What
  protects the token endpoint is unchanged (a real Entra sign-in in your tenant, PKCE, the redirect policy, the
  code bound to its redirect URI, forced scope). Side effect: rotating `FACADE_STATE_KEY` (`-RotateFacadeKey`, or
  installing from a folder without `out/`) invalidates every issued facade secret, so existing Copilot Studio
  connections must be created again.
* **PKCE opt-out (`-AllowClientsWithoutPkce`, off by default).** If the sign-in log shows that the client sends
  no PKCE challenge, this switch lets the facade serve it. Then an authorization code alone is enough at `/token`
  (the facade adds the Entra secret), so a code that leaks from the browser redirect or from the consent service
  could be redeemed by whoever holds it within its short life. PKCE remains enforced for every client that sends a
  challenge. Use it only if the log proves it is needed.
* **Consent (v2.3.7).** The deploy script records tenant-wide consent for the connector app for `access_as_user`
  *and* for Microsoft Graph `offline_access openid profile` (needed for refresh tokens), reads the grants back and
  warns with the portal steps if they are not there. This deletes and re-creates the existing grants of that one
  app for those two resources (that is how `az ad app permission grant` works).
* It issues no tokens of its own: tokens come from Entra and are validated as before. The approval service has
  no facade and keeps its separate audience.
* **Unverified:** the real Copilot Studio wizard (whether it insists on a client secret, how it treats
  `token_endpoint_auth_method: none`, which MCP authorization spec revision it follows - 2025-03-26 vs 2025-06-18
  with resource indicators) and real Entra behaviour with these parameters. That is why Manual stays as a fallback.

## What you must configure
1. **Roles.** Assign Entra groups: `-RequesterGroupId`, `-ViewerGroupId`, `-AdminGroupId` (API app roles) and
   `-ApproverGroupId`, `-AdminGroupId` (approval app roles). Without a role every call is refused.
2. **Conditional Access for the approval app** (`<prefix>-approval`), in Entra ID > Conditional Access:
   require MFA, sign-in frequency *every time*, and ideally a compliant device or trusted location. The server
   additionally requires a sign-in younger than 10 minutes (`APPROVAL_MAX_AUTH_AGE_SECONDS`) and can require a
   claim: `-ApprovalRequireAmr mfa` works if the token carries an `amr` claim (v1.0 access tokens); with v2.0
   tokens use an authentication context (`acrs` claim, e.g. `c1`) enforced by Conditional Access.
3. **Conditional Access for the MCP API app** (optional): restrict to compliant devices / named locations.
4. **End-user authentication** in the Copilot Studio connection. A shared connection makes everyone one user.
5. **Lock the audit immutability policy** once you are satisfied (the script creates it unlocked, so it can
   still be removed): `az storage container immutability-policy lock`.
6. **Network egress** (if you add a firewall/NAT): allow `login.microsoftonline.com`, `management.azure.com`,
   `graph.microsoft.com`, `*.blob.core.windows.net` (state account), `prices.azure.com`, your registry, and the
   data-plane hosts of the services you deploy. Terraform never needs `registry.terraform.io` at run time.
7. **Registry.** For stronger provenance enable ACR quarantine / content trust (Premium) and Defender for
   containers; this package does not configure them.
8. **Secrets.** The server stores none. The connector client secret lives only in `out/` (git-ignored) and as a
   Container Apps secret of the front-end. Every installer run checks it against Entra ID (client-credentials request
   for Microsoft Graph from the admin machine; the token is discarded) and replaces a rejected or soon-expiring one;
   rotate at will with `-RotateConnectorSecret`. The front-end makes the same check at start and publishes only the
   result on the anonymous `/healthz` (`connector_secret`: ok / invalid / expired / unknown) - no secret, no token. The optional notification webhook URL is stored as a Container Apps
   secret. Nothing sensitive is placed in plain environment variables.
9. **Base image.** Pinned by digest in `server/Dockerfile`; refresh monthly (instructions in the file),
   rebuild, re-run the tests.

## Kill switch (break glass)
```
POST https://<approval-host>/api/freeze   {"frozen": true, "reason": "incident 1234"}   (admin role, approval-audience token)
```
While frozen: no plans, approval requests, approvals or applies; reads still work. Lifting it is the same call
with `false`. If the approval service itself is unavailable, an Owner can write `freeze.json`
(`{"frozen": true, "reason": "..."}`) into the `control` container, or simply stop both container apps.

## Not implemented / limits
* Read-only root filesystem and dropped Linux capabilities: not configurable for Azure Container Apps as far
  as we know; the container runs as a non-root user and writes only to its temp directory.
* Image signing, SBOM, vulnerability scanning.
* The approval page loads no third-party script since v2.3.11 (CSP `script-src 'self'`; sign-in is the authorization
  code flow with PKCE in the page's own script, access token in memory only). The sign-in itself was tested against
  a stand-in for Entra ID in headless Chromium, not against a live tenant.
* Rate limits are per user and global, not per source IP.
* State is readable by the front-end identity (needed for planning).
* `JWKS_FILE` is a local-testing hook that replaces Entra's signing keys - never set it in a deployment.

## Reporting a vulnerability
Open a private security advisory on the repository that hosts this package, or contact its maintainers
privately. Include the version (`server/tfmcp/__init__.py`), a description and steps to reproduce.
