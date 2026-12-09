# Changelog

All notable changes to Azure Terraform MCP, newest first. The entries for v2.3.1 to v2.3.11 were moved here unchanged
from [README.md](README.md). Upgrading is always the same: extract the new package over the existing folder and run
`Install.cmd` again with the same answers (see each entry for anything extra).

## v2.3.11

fixes the approval page staying on **"Signing in..."** forever (browser console: `msal is not defined`). Cause: the page loaded the MSAL library from a Microsoft CDN (`alcdn.msauth.net`); when that script does not load, the page's script stopped at its first line, outside any error handling, and showed nothing. Now the page has **no third-party script at all**: sign-in is the OAuth authorization code flow with PKCE written out in the page's own script (state + nonce checked, `prompt=login` + `max_age=0` as before, access token kept in memory only, nothing left in browser storage), and the Content-Security-Policy is `script-src 'self'`. Every failure is shown - including the `AADSTS...` code and description Entra ID returns, with a hint for the common ones - and a separate watchdog script reports a page that could not start or a sign-in that made no progress for 20 seconds, with a Retry button. The server-side checks are unchanged (audience, client id, scope, roles, sign-in age, optional MFA claim). The installer registers the page's redirect URI as type *Single-page application* (as before) and now also empties the *Web* redirect list and switches the implicit grant off on that app registration. Tested in headless Chromium against a local stand-in for the Entra ID endpoints - not against a live tenant. Upgrade: extract over the old folder, run `Install.cmd` again (rebuilds the image), reload the approval link.

## v2.3.10

fixes `terraform init failed: Error loading state: failed to lock azure state: blobs.Client#PutBlockBlob: StatusCode=403 AuthorizationPermissionMismatch` on the first plan of a **new** deployment. Cause: when the state blob does not exist yet, the Terraform azurerm backend creates it during `init` (lease + empty state; `-lock=false` does not prevent this), and the front-end identity is read-only on the `tfstate` container by design. Now the server puts a valid empty state itself before `init` (create-only, `If-None-Match: *`), and the front-end identity gets a new custom role **Azure Terraform MCP State seed (`<prefix>`)** on the `tfstate` container: read blobs + `blobs/add/action` (create a blob that does not exist). It still cannot overwrite, lease/lock or delete a state. The executor additionally refuses to apply when a state contains resources but no apply ever ran for that deployment (a marker in the `control` container, which only the executor can write). Upgrade: re-run `Install.cmd` (it creates and assigns the role and rebuilds the image); a new role assignment can take a few minutes to become active, then plan again.

## v2.3.9

fixes `terraform init failed: Error building ARM Config: please ensure you have installed Azure CLI ... executable file not found` on the first plan. Cause: Azure Container Apps sets `MSI_ENDPOINT` + `MSI_SECRET`; when both are present the Terraform 1.9 azurerm backend treats managed identity as unsupported App Service and silently falls back to Azure CLI auth (not in the image). The server now removes those two variables from Terraform's environment; Terraform uses the managed identity through `ARM_USE_MSI` + `ARM_MSI_ENDPOINT` (the local token broker). Upgrade: re-run `Install.cmd`.

## v2.3.8

fixes the sign-in from Copilot Studio ending with `AADSTS7000215: Invalid client secret provided` at the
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

## v2.3.7

two changes.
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

## v2.3.6

fixes *Dynamic discovery* in the real Copilot Studio wizard, which failed with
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

## v2.3.5

hardening of the stages that had never reached Azure (5-9). `az` is started the ordinary way again
(`az.cmd`, as in v2.3.3 and earlier, which is what ran stages 1-4 on a real machine); the CLI's `python.exe` is used only
for a call whose argument `cmd.exe` would damage (`&`, `|`, `%`, quotes, an unquoted bracket), and only after a
self-test on your machine (`AZTFMCP_AZ_VIA_PYTHON=1` / `AZTFMCP_AZ_VIA_CMD=1` force one way). A failed `az` call now
shows the first and the last lines of what the CLI printed, without its progress spinner, and writes the complete
text to `.deploy-logs/az-error-<time>.txt`. A container app that does not start is reported once instead of being
retried eight times; only "image cannot be pulled yet" is waited for. The CLI's own module-load race
(`Error loading command module ... deadlock detected`) is retried. The drift job no longer receives the OAuth
settings that made the server refuse to start in it. The smoke test waits for a new address to answer and can no
longer stop the installer before the summary. Not run on Windows or against live Azure by the author.

## v2.3.4

fixes `PermissionError ... cliextensions\containerapp\...azext_metadata.json` at stage 5/9: the scripts use
a private Azure CLI extensions folder and the CLI's built-in container app commands, preflight loads those commands for
real, known error classes are explained in plain language before the raw text, a failed run keeps its answers
("Continue the previous run with the same answers?"), and a changed prefix is flagged as a second installation.

## v2.3.3

fixes the Graph error at stage 3/9 (`preAuthorizedApplications ... Permission Id that cannot be found`):
app registrations are configured in two steps with retries for Entra ID replication; the connector app is
pre-authorized on the API app (no tenant-wide admin consent needed), the Azure CLI only with `-AllowAzureCliClient`.

## v2.3.2

fixes `InvalidActionOrNotAction` at stage 2/9 (the plan role was sent with an empty action when the
deploy script was started by the installer); custom roles now go through ARM REST, and `ci/validate-az-commands.sh`
parses every az command line the scripts produce with the real Azure CLI parser.

## v2.3.1 (installer fix)

the installer no longer waits silently. The Power Platform admin module is only
used after an announced sign-in and with a time limit (`-SkipPowerPlatformAdmin` leaves it out; `-Unattended`
never opens its sign-in window), `az login` / `pac auth create` are announced and time-limited, and region,
prefix and environment names are checked the moment they are typed (a `y` is no longer accepted as a region).
A failed `az`/`pac` command now shows what the command printed (up to 30 lines, secrets blanked), the
`containerapp` CLI extension is checked in preflight and installed with retries, and the last line of every
run names the next step and the log file. Tested against fake `az`/`pac` and a fake admin module only - not on Windows, not with the real module.

## Earlier versions

No per-version notes were kept before v2.3.1. What the documentation records:

* **v2.3** - Copilot Studio connects by pasting one URL (*OAuth 2.0 > Dynamic discovery*): the MCP front-end serves the
  OAuth discovery metadata and a registration / authorize / token facade in front of Entra ID. `-ConnectorAuth manual`
  switches the facade off.
* **v2.2** - one-click installer: `Install.cmd`, `Install-AzureTerraformMcp.ps1`, `install.config.example.json`.
* **v2.1** - redesigned for the threat model "the agent is hostile": out-of-band approval page, split plan / apply
  identities, 8 MCP tools instead of 18. Breaking changes from v2.0 are listed in
  [README.md](README.md#mcp-tools).
