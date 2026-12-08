"""Assertions on an installer run against the fake az / pac CLIs. Used by test-installer.sh."""
import json
import pathlib
import re
import sys

work, name = pathlib.Path(sys.argv[1]), sys.argv[2]
az = [json.loads(x) for x in (work / f"{name}.az.log").read_text().splitlines() if x.strip()]
az = [c for c in az if "-h" not in c]      # "containerapp env create -h" only loads the command table
pac = [json.loads(x) for x in (work / f"{name}.pac.log").read_text().splitlines() if x.strip()]
out = re.sub(r"\x1b\[[0-9;]*m", "", (work / f"{name}.out").read_text())
pp_file = work / f"{name}.pp.log"
pp = [json.loads(x) for x in pp_file.read_text().splitlines() if x.strip()] if pp_file.exists() else []
seconds = int((work / f"{name}.seconds").read_text()) if (work / f"{name}.seconds").exists() else 0


def ppcalls(cmd):
    return [c for c in pp if c["cmd"] == cmd]


def find(calls, *prefix):
    return [c for c in calls if c[:len(prefix)] == list(prefix)]


def opt(call, flag):
    return call[call.index(flag) + 1]


def expect(cond, msg):
    if not cond:
        print(f"CHECK FAILED [{name}]: {msg}\n{out[-1800:]}")
        sys.exit(1)


changing = find(az, "group", "create") + find(az, "ad", "group", "create") + find(az, "containerapp", "create") + find(az, "ad", "app", "create") + find(az, "acr", "build")
summary_file = work / "out" / "install-summary.json"
summary = json.loads(summary_file.read_text()) if summary_file.exists() else {}
logs = list((work / ".deploy-logs").glob("install-*.log"))
expect(logs, "a transcript is written to .deploy-logs")
last = [x for x in out.splitlines() if x.strip()][-1]
expect("NEXT:" in last and "LOG:" in last and ".deploy-logs" in last, f"the last line says what to do next and where the log is: {last!r}")
expect("unapproved verbs" not in out, "the module's unapproved-verbs warning is suppressed")
expect(seconds < 240, f"the run did not hang ({seconds}s)")
if not name.startswith("pp") and name != "blockedafterdlp":
    expect(not pp, "the Power Platform admin module is not touched when it is not installed")

if name == "ppblock":
    expect([c["cmd"] for c in pp] == ["Add-PowerAppsAccount", "Get-DlpPolicy"] and pp[0]["args"] == {"Endpoint": "prod"}, f"announced sign-in, then the DLP call: {pp}")
    expect("A sign-in window may open for the Power Platform admin module" in out, "the sign-in is announced")
    expect("WARN  DLP policies - timed out - check Data policies by hand" in out and "passed" in out and summary["result"] == "preflight-ok", "blocked DLP call times out and preflight still finishes")
    expect(out.index("A sign-in window may open") < out.index("WARN  DLP policies"), "announcement comes before the wait")
    print("OK   ppblock"); sys.exit(0)
if name in ("smokefail", "smokethrow"):
    expect(summary.get("result") == "succeeded" and summary.get("smokeTest") == "FAIL", f"installed, smoke test FAIL: {summary.get('result')} / {summary.get('smokeTest')}")
    expect("INSTALLED" in out and "INSTALL STOPPED" not in out and (work / "out" / "install-summary.md").exists() and (work / "out" / "agent-setup.md").exists(),
           "a failed smoke test does not stop the installer: summary and guides are written")
    expect("the smoke test failed" in last, f"the last line says the smoke test failed: {last!r}")
    if name == "smokefail":
        expect(out.count("no answer from the server yet") == 11 and "anonymous POST is rejected (HTTP 0, expected 401)" in out, "no answer: tried 12 times, then reported")
        expect(find(az, "account", "get-access-token") and find(az, "ad", "app", "list"), "the token for the authenticated checks is asked through the shared az wrapper")
    else:
        expect("The smoke test could not run" in out and "not found in rg-aztfmcp" in out, "a smoke test that cannot start is a warning with the reason")
    print(f"OK   {name}"); sys.exit(0)
if name in ("badregion", "badprefix", "loginhang", "loggedout"):
    expect(not changing and "INSTALL STOPPED" in out, "stops before any change")
    if name == "badregion":
        expect("Azure region 'y' is not usable" in out and "yes/no answer" in out and "eastus2" in out, "unattended: a clear message for region 'y'")
        expect(not find(az, "role", "assignment", "list"), "refused when read, not later in preflight")
    if name == "badprefix":
        expect("Prefix 'My-Prefix' is not usable" in out and "3-12 lowercase" in out, "unattended: a clear message for the prefix")
    if name == "loginhang":
        expect("Azure sign-in: a browser window" in out and "did not finish within 3 seconds" in out and find(az, "login"), "az login is announced and limited in time")
    if name == "loggedout":
        expect("Not signed in to Azure" in out and not find(az, "login"), "unattended never starts az login")
    print(f"OK   {name}"); sys.exit(0)
if name == "blockedafterdlp":
    expect(ppcalls("Get-DlpPolicy") and "WARN  DLP policies - timed out" in out, "the DLP step ran and timed out")
    expect(not changing and not find(pac, "connector", "create") and "INSTALL STOPPED" in out, "failed preflight stops before any change, also after the DLP step")
    expect("FIX THESE AND RE-RUN (nothing has been changed)" in out and "1. Subscription role - found: Reader" in out and "-> Ask an Owner to run" in out, "one clear fix list")
    expect(out.index("WARN  DLP policies") < out.index("FIX THESE AND RE-RUN"), "the list is printed after the last check")
    expect("Fix the 1 item(s)" in last, "the last line says to fix and re-run")
    print("OK   blockedafterdlp"); sys.exit(0)

if name == "pacsignin":
    expect(find(pac, "auth", "create") and "Power Platform sign-in: a browser window" in out and summary["result"] == "preflight-ok", "pac auth create is announced and run in the foreground")
    print("OK   pacsignin"); sys.exit(0)
if name == "pacloggedout":
    expect(not find(pac, "auth", "create") and "pac is not signed in" in out and summary["result"] == "preflight-ok", "unattended never starts pac auth create")
    print("OK   pacloggedout"); sys.exit(0)
if name in ("oldcli", "extindex"):
    expect(not changing and summary["result"] == "preflight-failed" and "FIX THESE AND RE-RUN" in out, "found in preflight, before any change")
    if name == "oldcli":
        expect("FAIL  Azure CLI extensions - Azure CLI 2.50.0 is older than 2.60" in out and "winget upgrade Microsoft.AzureCLI" in out, "old CLI: FAIL with the upgrade command")
    else:
        expect("FAIL  Azure CLI extensions - containerapp is not installed and the extension index cannot be read: ERROR: simulated failure of 'extension list-available'" in out and "REQUESTS_CA_BUNDLE" in out, "index not reachable: FAIL with the real az error")
    print(f"OK   {name}"); sys.exit(0)
if name == "extfail":
    log_text = "".join(p.read_text() for p in logs)
    for where, text in (("screen", out), ("log file", log_text)):
        expect("ERROR: simulated failure of 'extension add'" in text, f"the real az error text is on the {where}")
        expect("Likely causes" in text and "winget upgrade Microsoft.AzureCLI" in text and "files.pythonhosted.org" in text, f"likely causes with commands on the {where}")
    expect(len(find(az, "extension", "add")) == 3 and len(find(az, "extension", "remove")) == 1, "add, remove + add, add without preview")
    expect(len(find(az, "ad", "group", "create")) == 4 and not find(az, "group", "create") and not find(az, "containerapp", "create"), "stopped before any Azure resource")
    expect("PASS  Azure CLI extensions" in out and "can be downloaded" in out, "preflight line present")
    print("OK   extfail"); sys.exit(0)
if name in ("preflight", "whatif", "badpreflight"):
    expect(not changing and not find(pac, "connector", "create"), "preflight changes nothing")
    expect("PASS  Subscription role" in out or "FAIL  Subscription role" in out, "PASS/FAIL list is printed")
    if name == "badpreflight":
        expect("FIX THESE AND RE-RUN" in out, "fix list in preflight-only mode")
        expect("FAIL  Subscription role - found: Reader" in out and "fix: Ask an Owner to run: az role assignment create" in out, "failed check names the exact fix")
        expect(summary["result"] == "preflight-failed", "summary result")
    else:
        expect(summary["result"] == "preflight-ok" and "PASS  Container Apps available in region - eastus2" in out, "preflight ok")
        expect("PASS  Power Platform environment - Platform Engineering" in out and "WARN  DLP policies" in out, "Power Platform checks")
        expect(("WHAT WOULD HAPPEN" in out) == (name == "whatif"), "-WhatIf prints the plan")
        expect("WARN  Copilot Studio sign-in mode - Dynamic discovery" in out and "FALLBACK section" in out, "preflight explains the Dynamic discovery requirement")
    print(f"OK   {name}")
    sys.exit(0)
if name == "blocked":
    expect(not changing and "Nothing has been changed yet" in out and "INSTALL STOPPED" in out, "failed preflight stops before any change")
    expect("FIX THESE AND RE-RUN (nothing has been changed)" in out and "-> Ask an Owner to run" in out, "one clear fix list")
    print("OK   blocked"); sys.exit(0)
if name == "brokenalways":
    expect(not changing and summary["result"] == "preflight-failed", "found in preflight, before any change")
    expect("FAIL  Azure CLI extensions - the Azure CLI cannot load its commands" in out and "Permission denied" in out, "the load test fails on the PermissionError")
    expect("takeown /f" in out and "icacls" in out and "Close ALL other az / PowerShell windows" in out, "exact repair commands")
    print("OK   brokenalways"); sys.exit(0)
if name == "brokenprivate":
    expect(summary["result"] == "preflight-ok" and "the private extensions folder was unreadable and has been emptied" in out and not (work / "azext" / "containerapp").exists(), "private folder repaired in preflight")
    print("OK   brokenprivate"); sys.exit(0)
if name == "prefstop":
    expect("Continue the previous run with the same answers?" in out and "DIFFERENT ANSWERS THAN THE PREVIOUS (UNFINISHED) RUN" in out, "offer + warning")
    for text in ("rg-aztfmcp and rg-aztfmcp-dev, rg-aztfmcp-test, rg-aztfmcp-prod", "'Azure Terraform MCP Plan (aztfmcp)'", "aztfmcp-api, aztfmcp-connector, aztfmcp-approval",
                 "Install.cmd -Uninstall -Prefix aztfmcp -SubscriptionId 11111111-1111-1111-1111-111111111111", "SECOND, separate set of resources"):
        expect(text in out, f"the warning names what the earlier prefix left behind: {text}")
    expect(not changing and "INSTALL STOPPED" in out and not find(az, "role", "assignment", "list"), "declined: nothing is created, stops before preflight")
    expect(json.loads((work / ".deploy-state" / "install-state.json").read_text())["data"]["answers"]["prefix"] == "aztfmcp", "the earlier answers are kept for the next run")
    print("OK   prefstop"); sys.exit(0)
if name in ("failure", "wizfail", "prefail"):
    answers = json.loads((work / ".deploy-state" / "install-state.json").read_text())["data"]["answers"]
    expect(answers["prefix"] == "aztfmcp" and answers["location"] == "eastus2" and answers["subscriptionId"].count("-") == 4 and "secret" not in json.dumps(answers).lower().replace("secondapproverupn", ""), f"non-secret answers saved for the resume: {answers}")
if name in ("failure", "wizfail", "prefail"):
    expect("INSTALL STOPPED" in out and "run the installer again" in out and len(find(az, "ad", "group", "create")) == 4, "failure after the groups step")
    expect(json.loads((work / ".deploy-state" / "install-state.json").read_text())["status"] == "failed", "state says failed")
    expect(summary.get("result") == "failed" and "simulated failure" in summary.get("error", ""), "summary records the error")
    print("OK   failure"); sys.exit(0)
if name == "uninstall":
    expect(find(az, "group", "delete") and len(find(az, "ad", "group", "delete")) == 4 and not find(az, "containerapp", "create"), "uninstall removes the server and the groups")
    expect("NOT removed" in out and summary["result"] == "uninstalled", "uninstall explains what is left")
    print("OK   uninstall"); sys.exit(0)

# ---- successful installs
expect("INSTALLED" in out and summary["result"] == "succeeded", "installer finished")
deploys = find(az, "containerapp", "create") + [c for c in find(az, "containerapp", "update") if "--image" in c]
expect(len(deploys) == 2, "both container apps deployed")
role_posts = [c for c in find(az, "rest") if "POST" in c and "appRoleAssignedTo" in " ".join(c)]
expect(len(role_posts) == 5, f"four groups mapped to app roles on the two apps ({len(role_posts)})")
for f in ("install-summary.md", "agent-setup.md", "what-users-do-now.md", "terraform-mcp.swagger.json"):
    expect((work / "out" / f).exists(), f"out/{f} written")
secret = (work / "out" / "connector-client-secret.txt").read_text()
everything = summary_file.read_text() + (work / "out" / "install-summary.md").read_text() + (work / "out" / "agent-setup.md").read_text() + "".join(p.read_text() for p in logs)
expect(secret not in everything, "the client secret is in no summary and no log")
expect(summary["mcpUrl"].endswith("/mcp") and "-approval" in summary["approvalUrl"] and set(summary["groups"]) == {"viewers", "requesters", "approvers", "admins"}, "summary content")
expect("sign in" in (work / "out" / "what-users-do-now.md").read_text().lower(), "user message")
for kind, want in (("plan", ["*/read"]), ("apply", ["*"]), ("applyProtected", ["*"])):
    perm = json.loads((work / "out" / f"role-{kind}.json").read_text())["properties"]["permissions"][0]
    expect(perm["actions"] == want and all(isinstance(a, str) and a for a in perm["notActions"]) and (kind == "plan") == (not perm["notActions"]), f"role {kind} sent without null/empty actions (v2.3.1 sent ['*/read', null] when started by the installer): {perm['actions']}")
expect(len([c for c in find(az, "rest") if "PUT" in c and "/roleDefinitions/" in " ".join(c)]) == 3, "three custom roles through ARM REST")
setup = (work / "out" / "agent-setup.md").read_text()
mode = "manual" if name == "manualmode" else "dynamic"
expect(summary["connectorAuth"] == mode, f"summary records the connector mode {mode}")
front = [c for c in deploys if c[c.index("-n") + 1] == f"ca-{summary['prefix']}"][0]
expect(("CONNECTOR_AUTH=dynamic" in front) == (mode == "dynamic"), "installer passes the connector mode to the deploy script")
if mode == "dynamic":
    expect("OAuth 2.0 > Dynamic discovery" in setup and setup.index("Dynamic discovery") < setup.index("Alternative: the pre-built custom connector"), "agent-setup.md: dynamic first, connector as alternative")
    expect(summary["mcpUrl"] in setup and "FALLBACK" in setup, "agent-setup.md has the URL and points to the fallback")
else:
    expect("Sign-in mode: Manual" in setup and "Dynamic discovery" not in setup.split("## Alternative")[0], "agent-setup.md for manual mode")
expect(not find(pac, "connector", "create") or "--api-definition-file" in find(pac, "connector", "create")[0], "pac arguments")

if name in ("install", "install2", "resume", "extresume", "wizresume", "wizard", "wizard2", "pacfail", "manualmode"):
    created = [opt(c, "--display-name") for c in find(az, "ad", "group", "create")]
    if name not in ("resume", "extresume", "wizresume"):
        expect(sorted(created) == ["Azure Terraform MCP Admins", "Azure Terraform MCP Approvers", "Azure Terraform MCP Requesters", "Azure Terraform MCP Viewers"], f"groups created: {created}")
        adds = find(az, "ad", "group", "member", "add")
        expect(len(adds) == 2, f"installer added to admins+requesters; nobody is asked for or added as a second approver by default ({len(adds)})")
        expect("second person who may approve" not in out and "No second approver yet" not in out, "no question and no warning about a second approver (v2.3.7)")
    else:
        expect(not created and "already done in the previous (failed) run - skipped" in out, "resume skips the finished groups step")
        expect(not find(az, "ad", "group", "member", "add") and len(find(az, "containerapp", "create")) == 2, "resume reuses the groups and continues with the Azure deployment")
if name == "install":
    c = find(pac, "connector", "create")
    expect(len(c) == 1 and opt(c[0], "--solution-unique-name") == "AzureTerraformMcp" and opt(c[0], "--environment") == "https://platform.crm.dynamics.com", "connector created in the solution, in the chosen environment")
    dv = [c for c in find(az, "rest") if "POST" in c and "/api/data/v9.2/" in " ".join(c)]
    expect(len(dv) == 2 and all(opt(c, "--resource") == "https://platform.crm.dynamics.com" for c in dv), "publisher + solution created through Dataverse")
    expect(summary["powerPlatform"]["connector"] == "created" and summary["powerPlatform"]["agent"] == "manual", "honest Power Platform result")
    expect(any("--enable-apply" in x or "ENVIRONMENTS_B64" in " ".join(c) for c in deploys for x in c), "deploy script received the configuration")
    expect(len(find(az, "lock", "create")) == 2 and find(az, "policy", "assignment", "create"), "config switches reach the deploy script")
    expect(summary["smokeTest"] == "skipped", "smoke test skipped on request is reported as skipped")
if name in ("upgrade", "upgradenew"):
    def values(call, flag):
        i, vals = call.index(flag) + 1, []
        while i < len(call) and not call[i].startswith("--"):
            vals.append(call[i]); i += 1
        return vals
    host = summary["mcpUrl"].split("/")[2]
    expect(not find(az, "containerapp", "create") and not find(az, "ad", "group", "create"), "upgrade: nothing is created a second time (apps and groups are updated in place)")
    upd = [c for c in find(az, "containerapp", "update") if "--replace-env-vars" in c and opt(c, "-n") == f"ca-{summary['prefix']}"]
    expect(len(upd) == 1 and "FACADE_STATE_KEY=secretref:facade-state-key" in upd[0] and f"PUBLIC_BASE_URL=https://{host}" in upd[0], "upgrade: the running front-end gets the facade key reference and its public address")
    sec = [c for c in find(az, "containerapp", "secret", "set") if any(a.startswith("facade-state-key=") for a in c)]
    expect(len(sec) == 1 and az.index(sec[0]) < az.index(upd[0]), "upgrade: the facade key is stored as a Container Apps secret before the app is updated")
    redirects = [values(c, "--web-redirect-uris") for c in find(az, "ad", "app", "update") if "--web-redirect-uris" in c]
    expect(len(redirects) == 1 and f"https://{host}/oauth/callback" in redirects[0] and redirects[0][0] == "https://global.consent.azure-apim.net/redirect",
           "upgrade: the server's own callback is registered on the connector app in Entra (manual-mode redirect kept)")
    want_policy = "exact" if name == "upgrade" else "power-platform"
    expect(f"REDIRECT_POLICY={want_policy}" in upd[0], f"upgrade: redirect policy {want_policy} reaches the server")
    uris = [a for a in upd[0] if a.startswith("REDIRECT_URIS=")][0]
    expect(("https://copilot.example/cb" in uris) == (name == "upgrade") and ("https://copilot.example/cb" in redirects[0]) == (name == "upgrade"), "upgrade: -ExtraRedirectUris of the installer reaches the server and Entra")
    key = (work / "out" / "facade-state-key.txt").read_text()
    expect(len(key) == 64 and key not in everything and key not in out, "upgrade: the facade key is in no summary, log or console output")
    expect(f"https://{host}/oauth/callback" in out, "upgrade: the callback address is shown to the admin")
    expect(bool(find(az, "ad", "app", "credential", "reset")) == (name == "upgradenew"), "connector secret: kept in the same folder, re-created when the out/ folder is gone")
    print(f"OK   {name}: existing installation updated in place (facade key, callback redirect, redirect policy {want_policy})")
if name in ("stalesecret", "rotatesecret"):
    # v2.3.8: what an admin does after "AADSTS7000215: Invalid client secret": run the installer again
    resets = find(az, "ad", "app", "credential", "reset")
    expect(len(resets) == 1 and "--append" in resets[0], f"{name}: exactly one new connector secret, appended (other secrets stay valid during the change)")
    expect("stale" not in secret and secret.endswith("fake-generated-secret-not-real"), f"{name}: out/ holds the new secret")
    front = [c for c in find(az, "containerapp", "secret", "set") if f"connector-secret={secret}" in c]
    expect(len(front) == 1, f"{name}: the new secret reaches the front-end as a Container Apps secret")
    expect(find(az, "ad", "app", "credential", "delete"), f"{name}: the older secrets are removed from the connector app")
    expect("and accepted by Entra ID" in out and "stale-secret" not in out + everything, f"{name}: the new secret is confirmed by Entra ID; the old value is printed nowhere")
    if name == "stalesecret":
        expect("The stored connector client secret was rejected by Entra ID (AADSTS7000215); a new one is created." in out, "stalesecret: one clear line says what was wrong and what was done")
    else:
        expect("new connector client secret (-RotateConnectorSecret)" in out, "rotatesecret: -RotateConnectorSecret of the installer reaches the deploy script")
    print(f"OK   {name}: the connector secret is replaced and handed to the server")
if name == "rerun":
    expect("connector client secret: checked against Entra ID - accepted" in out, "re-run: the stored secret is checked against Entra ID and kept")
    expect(not find(az, "ad", "group", "create") and not find(az, "ad", "group", "member", "add"), "re-run creates no groups and adds nobody twice")
    expect(find(pac, "connector", "update") and not find(pac, "connector", "create"), "re-run updates the connector")
    expect(not [c for c in find(az, "rest") if "POST" in c and "/api/data/" in " ".join(c)], "solution is reused")
    expect(not find(az, "ad", "app", "credential", "reset"), "connector secret kept")
if name == "pacfail":
    expect(summary["powerPlatform"]["connector"].startswith("failed") and "Follow out/agent-setup.md" in out, "Power Platform failure does not fail the install")
if name == "ppsigninblock":
    expect([c["cmd"] for c in pp] == ["Add-PowerAppsAccount"], f"after a sign-in that timed out the module is not called again: {pp}")
    expect("WARN  DLP policies - timed out" in out and summary["powerPlatform"]["sharing"].startswith("manual (timed out"), f"install completes; sharing is left to the admin: {summary['powerPlatform']['sharing']}")
if name == "ppok":
    expect(len(ppcalls("Add-PowerAppsAccount")) == 1 and len(ppcalls("Get-DlpPolicy")) == 1, "one sign-in, reused for both uses")
    shares = ppcalls("Set-AdminPowerAppConnectorRoleAssignment")
    expect(len(shares) == 3 and all(c["args"]["RoleName"] == "CanView" and c["args"]["EnvironmentName"] == "env-platform" for c in shares), f"connector shared with three groups: {shares}")
    expect("WARN  DLP policies - 1 policy(ies) apply: Tenant default policy" in out and summary["powerPlatform"]["sharing"].startswith("connector shared"), "DLP result and sharing result")
if name == "ppunattended":
    expect(not pp, f"-Unattended never touches the admin module without a service principal: {pp}")
    expect("WARN  DLP policies - not checked (not done in -Unattended mode" in out and "A sign-in window may open" not in out, "and says so")
    expect(summary["powerPlatform"]["sharing"].startswith("manual (not done in -Unattended mode"), "sharing left to the admin")
if name == "ppsp":
    signin = ppcalls("Add-PowerAppsAccount")
    expect(len(signin) == 1 and signin[0]["args"].get("ApplicationId") == "app-1" and signin[0]["args"].get("TenantID") == "tenant-1", f"service-principal sign-in: {signin}")
    expect(len(ppcalls("Set-AdminPowerAppConnectorRoleAssignment")) == 3 and "A sign-in window may open" not in out, "unattended with a service principal works without a prompt")
    expect("pp-s3cret-value" not in everything + out, "the service principal secret is in no output")
if name == "ppskip":
    expect(not pp and "not checked (skipped on request (-SkipPowerPlatformAdmin))" in out, "-SkipPowerPlatformAdmin bypasses the module")
if name == "install":
    expect("PASS  Azure CLI extensions - Azure CLI 2.67.0; container app commands load" in out and not find(az, "extension", "add"), "container app commands are load-tested in preflight; nothing is installed for a CLI that has them built in")
    expect(str(work / "azext") in out, "the private extensions folder is named")
if name == "rerun":
    expect("container app commands load" in out and not find(az, "extension", "add"), "no extension is installed on a re-run")
if name == "brokenglobal":
    expect("PASS  Azure CLI extensions" in out and not find(az, "extension", "add") and len(find(az, "containerapp", "create")) == 2, "an unreadable user extensions folder does not affect the run (private AZURE_EXTENSION_DIR)")
if name == "wizresume":
    expect("Continue the previous run with the same answers?" in out and "prefix aztfmcp | region eastus2 | environments dev" in out, "the previous answers are shown and offered")
    expect("Short name prefix" not in out and "Azure region name" not in out and "Number (1-" not in out and "Allow approved changes" not in out, "nothing is asked again")
    expect(summary["subscriptionId"] == "33333333-3333-3333-3333-333333333333" and summary["prefix"] == "aztfmcp" and summary["environments"] == ["dev"], "same answers used")
    expect(opt(find(pac, "connector", "create")[0], "--environment") == "https://platform.crm.dynamics.com", "same Power Platform environment")
if name == "wizupgrade":
    expect("Update this installation with the same answers?" in out and "prefix aztfmcp | region eastus2 | environments dev" in out, "the answers of the finished installation are shown and offered")
    expect("Short name prefix" not in out and "Azure region name" not in out and "Number (1-" not in out and "Allow approved changes" not in out, "nothing is asked again")
    expect(summary["subscriptionId"] == "33333333-3333-3333-3333-333333333333" and summary["prefix"] == "aztfmcp" and summary["environments"] == ["dev"], "same answers used")
    expect(not find(az, "containerapp", "create") and not find(az, "ad", "group", "create") and not find(az, "ad", "app", "credential", "reset"), "updated in place: no new apps, groups or connector secret")
    front = [c for c in find(az, "containerapp", "update") if "--replace-env-vars" in c and opt(c, "-n") == "ca-aztfmcp"]
    expect(len(front) == 1 and "FACADE_STATE_KEY=secretref:facade-state-key" in front[0] and "REDIRECT_POLICY=power-platform" in front[0], "the running front-end receives the new settings")
    expect(any("/oauth/callback" in a for c in find(az, "ad", "app", "update") for a in c), "the callback is registered in Entra")
if name == "prefsecond":
    expect("DIFFERENT ANSWERS THAN THE PREVIOUS (UNFINISHED) RUN" in out and summary["prefix"] == "other1", "confirmed: a second installation with the new prefix")
    expect("already done in the previous (failed) run - skipped" not in out, "no step of the other installation is skipped")
    expect(any(opt(c, "-n") == "rg-other1" for c in find(az, "group", "create")) and not find(az, "ad", "group", "create"), "new resource group; the Entra groups are reused by name")
if name in ("twoperson", "oneclick", "install", "wizard"):
    import base64
    b64 = [a.split("=", 1)[1] for c in deploys for a in c if a.startswith("ENVIRONMENTS_B64=")][0]
    env_cfg = json.loads(base64.b64decode(b64))
    two = name == "twoperson"
    expect({n: (e["require_approval"], e["allow_self_approval"]) for n, e in env_cfg.items()}
           == {n: ((True, False) if two and n == "prod" else (False, True)) for n in env_cfg},
           f"approval mode per environment ({'two-person in prod' if two else 'requester approves, every environment'}): {env_cfg}")
    expect(all(e["policy_profile"] == "strict" and e["allow_ephemeral"] is False for n, e in env_cfg.items() if n == "prod"), "prod keeps the strict policy and no time-boxed deployments")
    summary_md = (work / "out" / "install-summary.md").read_text()
    users_md = (work / "out" / "what-users-do-now.md").read_text()
    if two:
        expect(len(find(az, "ad", "group", "member", "add")) == 3 and "a second person (approver) must click Approve" in summary_md and "A second person must approve" in users_md, "two-person rule: second approver added, documents say so")
    else:
        expect("no second person required" in summary_md and "click Approve" in users_md and "second person must" not in users_md, "summary and user message describe the one-click approval")
    if name == "oneclick":
        expect(not find(az, "containerapp", "create") and "--replace-env-vars" in deploys[0], "re-run switches the existing installation in place")
if name == "wizard2":
    for msg in ("use 3-12 lowercase letters", "'y' looks like a yes/no answer", "a region is one word", "this subscription has no region with that name", "'Dev', 'Env' is not usable", "Please answer y or n", "Type a number from 1 to 2"):
        expect(msg in out, f"re-prompt message: {msg}")
    expect("(press Enter for: eastus2)" in out and "(press Enter for: aztfmcp)" in out, "defaults are shown clearly")
    expect(summary["location"] == "eastus2" and summary["prefix"] == "aztfmcp" and summary["environments"] == ["dev"], f"values after re-prompts: {summary.get('location')} {summary.get('prefix')} {summary.get('environments')}")
    expect(summary["subscriptionId"] == "33333333-3333-3333-3333-333333333333" and opt(find(pac, "connector", "create")[0], "--environment") == "https://platform.crm.dynamics.com", "choices")
if name == "wizard":
    expect("Azure subscriptions" in out and "Power Platform environments" in out, "wizard lists subscriptions and environments")
    expect(summary["subscriptionId"] == "33333333-3333-3333-3333-333333333333" and summary["environments"] == ["dev"], f"wizard answers used: {summary.get('subscriptionId')}")
    expect(opt(find(pac, "connector", "create")[0], "--environment") == "https://platform.crm.dynamics.com", "second environment chosen")
print(f"OK   {name}")
