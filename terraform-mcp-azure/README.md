# Azure Terraform MCP (v2.3) - Terraform for Copilot Studio agents that stays safe when the agent is not

A Copilot Studio agent can plan Azure infrastructure from approved Terraform templates. **It cannot change or
destroy anything on its own** - not when it is prompt-injected, not with a stolen user token, not when the
model is jailbroken. Every apply and every destroy needs a human decision on a separate approval page that the
agent has no way to reach, and the process the agent talks to has no write access to Azure at all.

v2.1 was designed for one threat model: *the agent is hostile*. It may call every tool with any arguments as
the signed-in user and lie about what the user said. Controls are enforced server-side or by the Azure
platform; agent instructions are never a control. We do not claim it cannot be attacked - see
[THREAT-MODEL.md](THREAT-MODEL.md) for what stops which attack and what is left.

```
 Copilot Studio agent  --connector token (audience: MCP API)-->  ca-<prefix>            MCP FRONT-END
 (untrusted)                                                       8 tools, no approve/admin tool
                                                                   identity id-<prefix>-plan: READ-ONLY in Azure,
                                                                   read-only on state + on the control container
                                                                   runs: terraform plan / drift, policy, cost, explain
                                                                        |  queues "apply" (cannot run it)
                                                                        v
 Human approver  --fresh sign-in, token (audience: APPROVAL app)--> ca-<prefix>-approval   APPROVAL + EXECUTOR
 (browser, optional MFA / Conditional Access)                       approval page + JSON API, kill switch
                                                                   identity id-<prefix>-apply: custom role without
                                                                   Microsoft.Authorization/*, RG delete, (prod) data deletes
                                                                   re-derives what the plan file really does, re-checks policy,
                                                                   consumes the single-use approval, enforces quotas, applies
 Azure platform (independent of our code):
   CanNotDelete locks: MCP resource group + production resource groups | deny-delete policy for protected=true
   state: versioning + soft delete | audit container: immutable (WORM) | Key Vault purge protection
```

## What it gives you

| | |
|---|---|
| **Out-of-band approval for every apply and destroy** | `request_approval` only creates a request and a link. The decision happens on the approval page: separate Entra app and audience, fresh sign-in (optional MFA claim), approval bound to the plan file's checksum *and* to a digest of the changes the approver was shown, valid 30 minutes, single use. Default (v2.3.7): the requester approves their own plan, in every environment - still only on that page. Opt-in two-person rule for production: `-RequireSecondApprover`. |
| **Split identities** | Front-end: custom read-only role. Executor: custom apply role (no role assignments, locks, policy changes, resource-group deletion; no data-resource deletion in locked environments). No built-in Contributor anywhere. Role JSON is in the deploy script and written to `out/role-*.json`. |
| **Platform destroy protection** | Resource locks, optional Azure Policy `denyAction` on `protected=true`, protected deployments that can never be destroyed through MCP, state versioning/soft delete, WORM audit, Key Vault purge protection (not configurable in the template). |
| **Kill switch, quotas, anomaly freeze** | Admin freeze (out-of-band), auto-freeze on denied-call bursts / repeated destroy attempts / plan bursts, change windows, per-user rate limits, global applies-per-hour and deletions-per-day quotas counted by the executor. |
| **RBAC and per-user visibility** | Roles viewer / requester / approver / admin from Entra app roles (or groups). Users see and touch only their own deployments unless viewer/admin. Destroy: owner or admin, plus approval. |
| **Injection hardening** | Typed, pattern-validated inputs that reach Terraform only as JSON data; strict ids (no path traversal); every string returned to the agent is stripped of control characters, secret-like values and instruction-like text and is length-capped; audit logs are redacted the same way. |
| **Token and supply-chain checks** | JWT signature/audience/issuer/tenant/expiry, client-app allow-list (`azp`), required scope, token age for writes. Base image pinned by digest, Terraform and providers checksum-verified, provider lock file, integrity manifest for templates and policies (server refuses to start on mismatch). |
| **Small token footprint** | 8 tools (was 18), compact JSON, no duplicated structured output, one-line catalog, paging, `fields`, etag polling. Numbers below. |
| **Still there from v2.0** | 15 secure-by-default templates, policy gate on the plan, cost estimate and budget cap, environments, explain-this-plan, time-boxed deployments, drift detection, rollback, durable operations. |

## Connecting Copilot Studio: paste one URL (v2.3)

1. Copilot Studio: Agent > Tools > Add a tool > New tool > **Model Context Protocol**
2. Server URL: `https://<mcp-host>/mcp`
3. Authentication: **OAuth 2.0 > Dynamic discovery**
4. Create
5. Create new connection > sign in with your own account
6. Add to agent, paste `agent-instructions.md` into Instructions

This works because the MCP front-end now serves the OAuth discovery metadata and a registration / authorize /
token facade in front of Entra ID (which has no dynamic client registration). No client id or secret is pasted.
If your wizard has no *Dynamic discovery* option, or it fails, use the **FALLBACK** section of
`out/copilot-studio-wizard-values.md` (OAuth 2.0 > Manual) - same server, no reinstall. Deploy with
`-ConnectorAuth manual` to switch the facade off and keep Easy Auth in front of `/mcp`. Trade-offs: SECURITY.md.

## Token footprint (estimate: characters / 4)

| | v2.0 | v2.1 |
|---|---|---|
| `tools/list` (what every conversation pays) | ~2117 (18 tools) | **~902** (8 tools) |
| template catalog | ~4981 | **~300** (one line each; `catalog(what="template")` on demand ~484) |
| environments | ~2921 | **~93** |
| plan result | ~906 | **~277** |
| plan summary (`plan_info`) | ~773 | **~257** (`detail=true` ~362) |
| apply result | ~238 | **~51** |
| poll while running | ~238 | **~26**, unchanged-since-etag **~21** |
| list deployments (1) / get | ~142 / ~447 | **~43 / ~146** |
| agent instructions | ~952 | **~231** |

Measured by `server/tests/test_tokens.py`, which also enforces a budget per item (for example `tools/list`
<= 1100) so the surface cannot grow unnoticed. Results over 6000 characters are cut with `truncated: true`
and a hint how to narrow the request.

## MCP tools (v2.1)

| Tool | Purpose |
|---|---|
| `whoami` | account, roles, frozen flag |
| `catalog(what, name, env)` | environments, templates (one line each), or one template's variables |
| `plan(action, name, ...)` | `deploy` / `destroy` / `rollback`; nothing changes |
| `plan_info(plan_id, detail)` | summary, risk, cost, policy, approval state |
| `request_approval(plan_id, reason)` | creates the request, returns the approval-page link |
| `apply(plan_id)` | queues an approved plan for the executor |
| `status(op_id, etag)` | poll |
| `deployments(action, ...)` | `list` / `get` / `drift` / `extend` |

**Breaking changes from v2.0:** `approve_plan`, `reject_plan` and `list_pending_approvals` are gone from MCP
(approval is out of band). The other tools were merged and renamed (`list_templates`/`describe_template`/
`list_environments` -> `catalog`; `plan_deployment`/`plan_destroy`/`plan_rollback` -> `plan`; `explain_plan`
-> `plan_info`; `apply_plan` -> `apply`; `get_operation` -> `status`; `list_deployments`/`get_deployment`/
`detect_drift`/`extend_ttl` -> `deployments`). Result fields are shorter. Every environment now needs an
approval for apply (there is no "user confirmed in chat" path). Users need a role or every call is refused.
Deployments created by v2.0 have no owner id and are visible to viewers/admins only. Update the agent's
instructions from [agent-instructions.md](agent-instructions.md).

## Quick start

**Double-click `Install.cmd`** (Windows admin workstation). It installs prerequisites, signs you in, runs
preflight checks, creates the Entra groups, deploys to Azure, creates the Power Platform solution + connector,
runs the smoke test and writes `out/install-summary.md`. `Install.cmd -PreflightOnly` changes nothing;
`-Unattended -ConfigFile install.config.json` is for pipelines; `-Uninstall` removes the server.

**v2.3.11:** fixes the approval page staying on **"Signing in..."** forever (browser console: `msal is not defined`). Cause: the page loaded the MSAL library from a Microsoft CDN (`alcdn.msauth.net`); when that script does not load, the page's script stopped at its first line, outside any error handling, and showed nothing. Now the page has **no third-party script at all**: sign-in is the OAuth authorization code flow with PKCE written out in the page's own script (state + nonce checked, `prompt=login` + `max_age=0` as before, access token kept in memory only, nothing left in browser storage), and the Content-Security-Policy is `script-src 'self'`. Every failure is shown - including the `AADSTS...` code and description Entra ID returns, with a hint for the common ones - and a separate watchdog script reports a page that could not start or a sign-in that made no progress for 20 seconds, with a Retry button. The server-side checks are unchanged (audience, client id, scope, roles, sign-in age, optional MFA claim). The installer registers the page's redirect URI as type *Single-page application* (as before) and now also empties the *Web* redirect list and switches the implicit grant off on that app registration. Tested in headless Chromium against a local stand-in for the Entra ID endpoints - not against a live tenant. Upgrade: extract over the old folder, run `Install.cmd` again (rebuilds the image), reload the approval link.

**v2.3.10:** fixes `terraform init failed: Error loading state: failed to lock azure state: blobs.Client#PutBlockBlob: StatusCode=403 AuthorizationPermissionMismatch` on the first plan of a **new** deployment. Cause: when the state blob does not exist yet, the Terraform azurerm backend creates it during `init` (lease + empty state; `-lock=false` does not prevent this), and the front-end identity is read-only on the `tfstate` container by design. Now the server puts a valid empty state itself before `init` (create-only, `If-None-Match: *`), and the front-end identity gets a new custom role **Azure Terraform MCP State seed (`<prefix>`)** on the `tfstate` container: read blobs + `blobs/add/action` (create a blob that does not exist). It still cannot overwrite, lease/lock or delete a state. The executor additionally refuses to apply when a state contains resources but no apply ever ran for that deployment (a marker in the `control` container, which only the executor can write). Upgrade: re-run `Install.cmd` (it creates and assigns the role and rebuilds the image); a new role assignment can take a few minutes to become active, then plan again.

**v2.3.9:** fixes `terraform init failed: Error building ARM Config: please ensure you have installed Azure CLI ... executable file not found` on the first plan. Cause: Azure Container Apps sets `MSI_ENDPOINT` + `MSI_SECRET`; when both are present the Terraform 1.9 azurerm backend treats managed identity as unsupported App Service and silently falls back to Azure CLI auth (not in the image). The server now removes those two variables from Terraform's environment; Terraform uses the managed identity through `ARM_USE_MSI` + `ARM_MSI_ENDPOINT` (the local token broker). Upgrade: re-run `Install.cmd`.

**v2.3.8:** fixes the sign-in from Copilot Studio ending with `AADSTS7000215: Invalid client secret provided` at the
token exchange. Cause: the installer kept the connector client secret from `out/connector-client-secret.txt` on every
re-run without ever asking Entra ID whether it is still a secret of the connector app - and `az ad app credential
reset` (used whenever that file was missing, e.g. a run from another folder) deletes every other secret of the app. A
stale copy was then handed to the server forever. Now: (1) **every run checks the stored secret against Entra ID**
(a client-credentials request from the admin machine) and replaces it by itself when Entra ID rejects it
(AADSTS7000215 / 7000222) or when it expires within 30 days; no answer from Entra ID is a warning, never a rotation;
(2) new secrets are **added** (`--append`) and the older ones are removed only after the front-end runs with the new
one; (3) the server asks Entra ID itself at start and shows the result on **`/healthz`** (`connector_secret`: ok /
invalid / expired / unknown) and in the sign-in log (`oauth_connector_secret`); the deploy script and the smoke test
read it, and the deploy script restarts the active revision if the running replicas still hold a rejected secret;
(4) `Install.cmd -RotateConnectorSecret` exists now (the server's error text named a switch the installer did not have).
**Upgrade:** extract over the existing folder, run `Install.cmd`, same answers; look for the "connector client secret"
line in step 3. An existing Copilot Studio connection keeps working; a connection that was never created: just retry.
Tested with unit tests and the fake Azure CLI / fake Entra ID only - not against a live tenant.

**v2.3.7:** two changes.
*Sign-in from Copilot Studio (Dynamic discovery).* v2.3.6 got the registration through, but the admin still saw an
"authentication issue" (exact text unknown when this was written). The OAuth facade was reviewed against how a Power
Platform connector behaves (a server-side, confidential OAuth client) and made tolerant of it: `/register` now honours
`token_endpoint_auth_method` and hands confidential clients a **facade secret** (never the Entra secret); `/token`
accepts that secret in the body **or as HTTP Basic**, with or without `client_id` in the body; the metadata lists all
three methods; rate limits allow for many users behind the few Power Platform addresses; tenant-wide consent now also
covers `offline_access` (refresh tokens) and is read back; Entra error codes (AADSTS...) are named and explained to the
client and in the log; `/mcp` answers a refused token with the precise reason (401 `invalid_token` / 403
`insufficient_scope`); a user without a role gets a working connection and a message naming the missing Entra group.
Every OAuth step writes one log line, and **`Get-TerraformMcpAuthLog.ps1`** prints them so the next failure is not blind.
None of this could be tried against the real Copilot Studio wizard by the authors.
*Approval.* The requester now approves their **own** plan in every environment, prod included - still only with one
click on the approval page after a fresh sign-in, never in chat. The two-person rule is opt-in:
`-RequireSecondApprover`. This removes the insider control for production (SECURITY.md says so plainly).

**v2.3.6:** fixes *Dynamic discovery* in the real Copilot Studio wizard, which failed with
`RegisterDynamicClientAsync failed ... invalid_redirect_uri`: Copilot Studio registers a redirect URI of its own per
connector, not the one fixed URI the server accepted. The server now (1) accepts the Power Platform consent redirect
family (`https://<name>.consent.azure-apim.net/redirect[/<connector>]`; `-RedirectPolicy exact` switches back to an
exact list), (2) always sends Entra ID back to its own `https://<front-end>/oauth/callback` - the one redirect URI the
installer registers in Entra - and carries the client's redirect URI through the sign-in in a signed, 10-minute
`state` (new Container Apps secret `facade-state-key`, generated by the deploy script, `-RotateFacadeKey`), and
(3) names the refused URI first in the error text and in the log (`oauth_rejected`, `refused_redirect_uris`).
**Upgrade an existing installation:** extract the package over the existing folder and run `Install.cmd` with the
same answers; then delete and re-add the MCP tool in Copilot Studio. Trade-off of the wider redirect policy:
SECURITY.md. Tested with unit tests and the fake Azure CLI only - the real wizard has not been re-run by the authors.

**v2.3.5:** hardening of the stages that had never reached Azure (5-9). `az` is started the ordinary way again
(`az.cmd`, as in v2.3.3 and earlier, which is what ran stages 1-4 on a real machine); the CLI's `python.exe` is used only
for a call whose argument `cmd.exe` would damage (`&`, `|`, `%`, quotes, an unquoted bracket), and only after a
self-test on your machine (`AZTFMCP_AZ_VIA_PYTHON=1` / `AZTFMCP_AZ_VIA_CMD=1` force one way). A failed `az` call now
shows the first and the last lines of what the CLI printed, without its progress spinner, and writes the complete
text to `.deploy-logs/az-error-<time>.txt`. A container app that does not start is reported once instead of being
retried eight times; only "image cannot be pulled yet" is waited for. The CLI's own module-load race
(`Error loading command module ... deadlock detected`) is retried. The drift job no longer receives the OAuth
settings that made the server refuse to start in it. The smoke test waits for a new address to answer and can no
longer stop the installer before the summary. Not run on Windows or against live Azure by the author.

**v2.3.4:** fixes `PermissionError ... cliextensions\containerapp\...azext_metadata.json` at stage 5/9: the scripts use
a private Azure CLI extensions folder and the CLI's built-in container app commands, preflight loads those commands for
real, known error classes are explained in plain language before the raw text, a failed run keeps its answers
("Continue the previous run with the same answers?"), and a changed prefix is flagged as a second installation.

**v2.3.3:** fixes the Graph error at stage 3/9 (`preAuthorizedApplications ... Permission Id that cannot be found`):
app registrations are configured in two steps with retries for Entra ID replication; the connector app is
pre-authorized on the API app (no tenant-wide admin consent needed), the Azure CLI only with `-AllowAzureCliClient`.

**v2.3.2:** fixes `InvalidActionOrNotAction` at stage 2/9 (the plan role was sent with an empty action when the
deploy script was started by the installer); custom roles now go through ARM REST, and `ci/validate-az-commands.sh`
parses every az command line the scripts produce with the real Azure CLI parser.

**v2.3.1 (installer fix):** the installer no longer waits silently. The Power Platform admin module is only
used after an announced sign-in and with a time limit (`-SkipPowerPlatformAdmin` leaves it out; `-Unattended`
never opens its sign-in window), `az login` / `pac auth create` are announced and time-limited, and region,
prefix and environment names are checked the moment they are typed (a `y` is no longer accepted as a region).
A failed `az`/`pac` command now shows what the command printed (up to 30 lines, secrets blanked), the
`containerapp` CLI extension is checked in preflight and installed with retries, and the last line of every
run names the next step and the log file. Tested against fake `az`/`pac` and a fake admin module only - not on Windows, not with the real module.
What it cannot do for you (Microsoft requires a person): paste the connector secret once, create/publish the
agent in Copilot Studio, each user's first sign-in, licensing - see `out/agent-setup.md` after the run.
A designed overview of the whole thing: [blog/index.html](blog/index.html).

Manual route:

```powershell
az login
# plan-only sandbox (one "dev" environment)
./Deploy-AzureTerraformMcp.ps1 -SubscriptionId <guid> -RequesterGroupId <group> -ApproverGroupId <group> -AdminGroupId <group>

# production-shaped
./Deploy-AzureTerraformMcp.ps1 -SubscriptionId <guid> -Environments dev,test,prod -EnableApply -EnableDestroy `
    -RequesterGroupId <g> -ApproverGroupId <g> -ViewerGroupId <g> -AdminGroupId <g> `
    -EnableDenyDeletePolicy -EnableScheduledJobs -EnableMonitoring -AlertEmail ops@contoso.com -PrivateNetworking
```
Then paste `out/copilot-studio-wizard-values.md` into Copilot Studio and [agent-instructions.md](agent-instructions.md)
into the agent. Approvers use the approval page URL the script prints. Guide: [DEPLOY-AZURE-NATIVE.md](DEPLOY-AZURE-NATIVE.md).
Security: [SECURITY.md](SECURITY.md), [THREAT-MODEL.md](THREAT-MODEL.md). Background: [BLOG.md](BLOG.md).

## What was tested, and what was not

No Azure tenant and no Copilot Studio environment were available. Tested locally:

* **267 unit/integration tests** (`pytest`; 3 more run against the Azurite storage emulator): RBAC matrix,
  per-user visibility, out-of-band approval (two-person, self, replay, expiry, stale sign-in, MFA claim,
  wrong audience, changed plan, forged approval, swapped plan file, plan JSON that lies about the file),
  freeze / anomaly auto-freeze / rate limits / quotas / change windows, protected deployments, injection and
  path-traversal inputs, redaction, integrity manifest, token budgets, split front-end/executor processes -
  plus everything from v2.0 (policy, cost, durability, drift, TTL).
* **Both HTTP channels with real signed tokens** (in-process and a live local server): anonymous, wrong
  audience, wrong client app, missing scope, stale sign-in are rejected; plan -> request -> approver decides
  on the approval API -> apply works; replay is refused.
* **`terraform validate` + `fmt`** for all 15 templates (Terraform 1.9.8, azurerm 4.81.0, random 3.9.1);
  `terraform init -lockfile=readonly` with the shipped provider lock file against a local provider mirror.
* **PowerShell 7.4**: all scripts parse; the deploy script was executed end to end against a fake `az` CLI in
  five scenarios with assertions on roles, scopes, identities, locks, policy, app registrations and env vars;
  the smoke-test script was run against a local server.

* **Installer (v2.2)**: `Install-AzureTerraformMcp.ps1` executed in PowerShell 7 against fake `az` and `pac`
  CLIs in 12 runs (preflight, what-if, unattended install, re-run, failure and resume, failed preflight,
  Power Platform failure, interactive wizard with typed answers, uninstall). `blog/index.html` rendered with
  headless Chromium at desktop and phone widths, light and dark: no console errors, no horizontal scroll.

* **Dynamic discovery (v2.3)**: 28 tests for the facade (full client flow, 11 redirect-URI attacks, PKCE/state,
  scope and `resource` handling, host-header spoofing, body/content-type limits, rate limits, secret never in
  any response/log/audit record, manual mode unaffected, approval service unaffected). **Local end-to-end run on
  the real server**: `Test-TerraformMcp.ps1` walked 401 challenge -> resource metadata -> server metadata ->
  register (good and bad) -> authorize (redirect inspected) -> `/token` against a stub "Entra" (which confirmed it
  received the server-side secret and no `resource`) -> MCP calls with the issued token: all checks passed.

* **v2.3.6 (redirect policy + own callback)**: the facade tests now also cover per-connector and regional redirect
  URIs accepted end to end (register -> authorize -> callback -> token -> `/mcp`), about 50 look-alike / path / port /
  user-info / upper-case / non-ASCII redirect URIs refused at register, authorize and token, the refused URI visible
  in the error and the audit event, forged / altered / expired / foreign-key states refused by the callback without
  a redirect, Entra errors passed on safely, the code bound to its redirect URI, `/token` sending Entra the callback.
  The deploy and installer harnesses add upgrade scenarios (existing installation, key generated, callback registered).

**Not tested (v2.3):** the real Copilot Studio *Dynamic discovery* wizard and real Entra ID. MCP authorization
spec revisions differ between clients (2025-03-26 vs 2025-06-18 with resource indicators); whether the wizard
requires a client secret or accepts `token_endpoint_auth_method: none` is unknown. Manual remains the fallback.

**Not tested (v2.2 additions):** `Install.cmd` (reviewed only - no Windows), winget installs, and every Power
Platform call (`pac connector`, Dataverse solution creation, connector sharing, DLP read, `pac copilot create`).

**Not tested:** anything against live Azure or Entra ID - no real `terraform plan/apply`, no real custom-role
or lock behaviour, no real token from Entra (claims such as `auth_time`/`amr` follow documentation), the
approval page's browser sign-in against real Entra ID (since v2.3.11 it is tested in headless Chromium against a
local stand-in for the authorize/token endpoints), whether the read-only role is sufficient for every provider
refresh, the Docker image build, the Azure Monitor template, `az` flag names, the live price API.
**Run it in a sandbox subscription first and expect to adjust.**

## Repository layout

```
Install.cmd, Install-AzureTerraformMcp.ps1, install.config.example.json   one-click installer (wizard / unattended)
blog/index.html                designed overview page (self-contained) + blog/screens/
Deploy-AzureTerraformMcp.ps1   deploy (two container apps, two identities, custom roles, locks, Entra apps)
Test-TerraformMcp.ps1          smoke test (MCP + approval channel)
Get-TerraformMcpAuthLog.ps1    prints the server's sign-in log (one line per OAuth step) when Copilot Studio cannot connect
server/server.py, server/tfmcp/   the server: service, approvals, approval_app, guard, sanitize, compact, integrity, ...
server/templates/, server/policies/, server/integrity.json
server/tests/                  pytest suite (security: test_security.py, tokens: test_tokens.py)
monitoring/monitoring.json     workbook, 15 log alerts, 5 activity-log alerts
audit-queries.kql, environments.example.json, ci/
Deploy-TerraformMcp.ps1, DEPLOY.md, terraform/hcp-azure-workspace/   older HCP Terraform variant (unchanged)
```

## Run the tests

```bash
python3 -m venv .venv && .venv/bin/pip install -r server/requirements-dev.txt
(cd server && ../.venv/bin/python -m pytest)
ci/validate-templates.sh        # terraform + providers
ci/run-azurite-tests.sh         # Node.js
ci/test-deploy-script.sh        # pwsh
ci/test-installer.sh            # pwsh (installer against fake az + pac)
```

## Changing templates or policies

Edit, then `cd server && python -m tfmcp.integrity write` and commit `integrity.json` with the change (that
file is the reviewed list of hashes; the image build and every start verify it). Then re-run the deploy script.
