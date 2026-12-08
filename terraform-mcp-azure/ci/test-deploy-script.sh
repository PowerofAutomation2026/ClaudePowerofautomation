#!/usr/bin/env bash
# Parse-checks every PowerShell script and EXECUTES Deploy-AzureTerraformMcp.ps1 end to end against
# the fake az CLI in ci/fake-az (no Azure involved). Verifies control flow, quoting, the az argument
# lists and the generated connector files. Needs PowerShell 7 (pwsh) and python3.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
PWSH="${PWSH:-pwsh}"
export POWERSHELL_TELEMETRY_OPTOUT=1 POWERSHELL_UPDATECHECK=Off AZTFMCP_RETRY_SECONDS=0
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
cp -r "$root"/*.ps1 "$root/server" "$root/monitoring" "$work/" 2>/dev/null
rm -rf "$work/server/tests"
mkdir -p "$work/bin"; cp "$root/ci/fake-az/az" "$work/bin/az"; chmod +x "$work/bin/az"
export PATH="$work/bin:$PATH" AZTFMCP_EXTENSION_DIR="$work/azext"      # never touch the real ~/.aztfmcp or ~/.azure
SUB=11111111-1111-1111-1111-111111111111
# v2.3.8: the deploy script asks Entra ID (and the running server) about the connector secret over HTTP - both are
# played by ci/fake-entra.py, which shares the valid secrets with the fake az (FAKE_ENTRA_DIR)
export FAKE_ENTRA_DIR="$work/entra"; mkdir -p "$FAKE_ENTRA_DIR"
python3 "$root/ci/fake-entra.py" "$FAKE_ENTRA_DIR" & entra_pid=$!
trap 'kill $entra_pid 2>/dev/null || true; rm -rf "$work"' EXIT
for _ in $(seq 1 100); do [ -s "$FAKE_ENTRA_DIR/port" ] && break; sleep 0.1; done
export AZTFMCP_LOGIN_ENDPOINT="http://127.0.0.1:$(cat "$FAKE_ENTRA_DIR/port")" AZTFMCP_HEALTHZ_URL="http://127.0.0.1:$(cat "$FAKE_ENTRA_DIR/port")/healthz"
export NO_PROXY="127.0.0.1,localhost${NO_PROXY:+,$NO_PROXY}"; export no_proxy="$NO_PROXY"

echo "== parse check"
"$PWSH" -NoLogo -NoProfile -File "$root/ci/Test-ScriptSyntax.ps1" -Path "$work"
"$PWSH" -NoLogo -NoProfile -File "$root/ci/Test-ScriptSyntax.ps1" -Path "$root/ci"

run() {  # run <name> <deploy args...>
  local name="$1"; shift
  export FAKE_AZ_LOG="$work/$name.log" FAKE_AZ_STATE="$work/$name.state.json"
  : > "$FAKE_AZ_LOG"; rm -rf "$FAKE_AZ_STATE" "$work/out"      # every scenario starts from an empty subscription
  echo "== scenario: $name"
  (cd "$work" && "$PWSH" -NoLogo -NoProfile -File ./Deploy-AzureTerraformMcp.ps1 -SubscriptionId $SUB "$@" > "$work/$name.out" 2>&1) \
    || { echo "FAILED: $name"; tail -30 "$work/$name.out"; exit 1; }
}
check() { python3 "$root/ci/check_deploy_run.py" "$@"; }

run default
check "$work" default
run manual -ConnectorAuth manual
check "$work" manual
# v2.3.7: an installer account that may not grant tenant-wide consent -> the run completes and says exactly what to do
FAKE_AZ_NO_CONSENT=1 run noconsent
grep -q "could NOT be confirmed" "$work/noconsent.out" && grep -q "Grant admin consent" "$work/noconsent.out" && grep -q "AADSTS65001" "$work/noconsent.out" \
  && grep -q "================ DONE ================" "$work/noconsent.out" && echo "OK   missing admin consent is reported with the portal steps; the deployment still completes" \
  || { echo "FAILED: missing consent is not reported"; tail -30 "$work/noconsent.out"; exit 1; }
if (cd "$work" && "$PWSH" -NoLogo -NoProfile -File ./Deploy-AzureTerraformMcp.ps1 -SubscriptionId $SUB -ExtraRedirectUris 'https://*.evil.example/cb' > "$work/badredirect.out" 2>&1); then
  echo "FAILED: wildcard redirect URI was accepted"; exit 1
fi
grep -q "must be an exact https URL" "$work/badredirect.out" && echo "OK   wildcard redirect URI is refused before anything is deployed"
run full -Environments dev,test,prod -EnableApply -EnableDestroy -RequireSecondApprover -ApproverGroupId 99999999-0000-0000-0000-000000000009 \
    -MonthlyBudgetUsd 2000 -EnableScheduledJobs -EnableMonitoring -AlertEmail ops@contoso.com -PrivateNetworking \
    -SecurityGroupId 88888888-0000-0000-0000-000000000008 -AllowedCidrs 203.0.113.0/24,198.51.100.7/32 -MaxReplicas 4 \
    -RequesterGroupId 77777777-0000-0000-0000-000000000007 -ViewerGroupId 66666666-0000-0000-0000-000000000006 \
    -AdminGroupId 55555555-0000-0000-0000-000000000005 -EnableDenyDeletePolicy -AllowAzureCliClient -ApprovalRequireAmr mfa \
    -NotifyWebhookUrl https://hooks.example/secret-path -ApprovalAllowedCidrs 203.0.113.0/24 -ExtraRedirectUris https://copilot.example/cb
check "$work" full
# v2.3.7: the sign-in log reader (every replica; Log Analytics) - only sign-in events, in time order, nothing else
export FAKE_AZ_LOG="$work/authlog.log"; : > "$FAKE_AZ_LOG"
(cd "$work" && "$PWSH" -NoLogo -NoProfile -File ./Get-TerraformMcpAuthLog.ps1 -SubscriptionId $SUB > "$work/authlog.out" 2>&1) || { echo "FAILED: auth log"; cat "$work/authlog.out"; exit 1; }
(cd "$work" && "$PWSH" -NoLogo -NoProfile -File ./Get-TerraformMcpAuthLog.ps1 -SubscriptionId $SUB -LogAnalytics -Minutes 30 > "$work/authlog2.out" 2>&1) || { echo "FAILED: auth log (Log Analytics)"; cat "$work/authlog2.out"; exit 1; }
python3 - "$work" <<'PY' && echo "OK   Get-TerraformMcpAuthLog.ps1: sign-in events of all replicas in time order, AADSTS code and hint shown, saved to out/; Log Analytics mode" || { echo "FAILED: auth log content"; cat "$work/authlog.out" "$work/authlog2.out"; exit 1; }
import glob, json, re, sys
w = sys.argv[1]
out = open(f"{w}/authlog.out").read()
lines = [l for l in out.splitlines() if re.match(r"20\d\d-", l)]
assert [l.split()[1] for l in lines] == ["auth_rejected", "oauth_client_registered", "oauth_authorize", "oauth_token"], out
assert "aadsts=AADSTS65001" in lines[3] and "hint=consent is missing" in lines[3] and "client_auth=client_secret_basic" in lines[3] and "4 event(s)" in out
assert "catalog" not in out and "user_agent=PowerPlatform" in lines[1] and "redirect_uris=https://global.consent.azure-apim.net/redirect/x" in lines[1]
saved = glob.glob(f"{w}/out/auth-log-*.txt")
assert saved and "oauth_token" in open(saved[0]).read() and "How to read it" in out
calls = [json.loads(l) for l in open(f"{w}/authlog.log") if l.strip()]
shows = [c for c in calls if c[:3] == ["containerapp", "logs", "show"]]
assert [c[c.index("--replica") + 1] for c in shows] == ["ca-x--rev1-aaaa", "ca-x--rev1-bbbb"] and all(c[c.index("--tail") + 1] == "300" for c in shows), shows
out2 = open(f"{w}/authlog2.out").read()
assert "oauth_callback" in out2 and "aadsts=AADSTS50105" in out2 and "user=alice@contoso.com" in out2 and "roles=requester" in out2 and "last 30 minutes" in out2, out2
PY
# second run on the same state = in-place upgrade path; the connector secret must be kept
export FAKE_AZ_STATE="$work/full.state.json" FAKE_AZ_LOG="$work/rerun.log"
cp "$work/out/connector-client-secret.txt" "$work/secret.before"; cp "$work/out/facade-state-key.txt" "$work/key.before"
: > "$FAKE_AZ_LOG"; echo "== scenario: rerun (in-place upgrade)"
(cd "$work" && "$PWSH" -NoLogo -NoProfile -File ./Deploy-AzureTerraformMcp.ps1 -SubscriptionId $SUB -Environments dev,prod -EnableApply > "$work/rerun.out" 2>&1) \
    || { echo "FAILED: rerun"; tail -30 "$work/rerun.out"; exit 1; }
check "$work" rerun
cmp -s "$work/out/facade-state-key.txt" "$work/key.before" && echo "OK   re-run keeps the facade state key" || { echo "FAILED: facade key changed on a plain re-run"; exit 1; }
# v2.3.6 upgrade of an installation made by an older package: no key file yet -> one is generated, the running front-end
# gets the new secret + settings in place, the callback is registered in Entra. Also: -RedirectPolicy exact.
rm -f "$work/out/facade-state-key.txt"; export FAKE_AZ_LOG="$work/upgrade.log"; : > "$FAKE_AZ_LOG"; echo "== scenario: upgrade (existing installation, no facade key yet)"
(cd "$work" && "$PWSH" -NoLogo -NoProfile -File ./Deploy-AzureTerraformMcp.ps1 -SubscriptionId $SUB -Environments dev,prod -EnableApply -RedirectPolicy exact -AllowClientsWithoutPkce > "$work/upgrade.out" 2>&1) \
    || { echo "FAILED: upgrade"; tail -30 "$work/upgrade.out"; exit 1; }
check "$work" upgrade
python3 - "$work/upgrade.log" <<'PY' && echo "OK   upgrade: secret set (connector secret + facade key) happens before the front-end is updated; no second app is created" || { echo "FAILED: upgrade order"; exit 1; }
import json, sys
calls = [json.loads(l) for l in open(sys.argv[1]) if l.strip()]
front = [c for c in calls if c[:1] == ["containerapp"] and "-n" in c and c[c.index("-n") + 1] == "ca-aztfmcp"]
sec = [i for i, c in enumerate(front) if c[1:3] == ["secret", "set"] and any(a.startswith("facade-state-key=") for a in c)]
upd = [i for i, c in enumerate(front) if c[1] == "update" and "--replace-env-vars" in c and "FACADE_STATE_KEY=secretref:facade-state-key" in c]
assert sec and upd and sec[0] < upd[0], (sec, upd)
assert not [c for c in calls if c[:2] == ["containerapp", "create"]]
PY
cp "$work/out/facade-state-key.txt" "$work/key.before"; export FAKE_AZ_LOG="$work/rotate.log"; : > "$FAKE_AZ_LOG"; echo "== scenario: rotate (-RotateFacadeKey)"
(cd "$work" && "$PWSH" -NoLogo -NoProfile -File ./Deploy-AzureTerraformMcp.ps1 -SubscriptionId $SUB -Environments dev,prod -EnableApply -RotateFacadeKey > "$work/rotate.out" 2>&1) \
    || { echo "FAILED: rotate"; tail -30 "$work/rotate.out"; exit 1; }
check "$work" rotate
! cmp -s "$work/out/facade-state-key.txt" "$work/key.before" && cmp -s "$work/out/connector-client-secret.txt" "$work/secret.before" \
  && echo "OK   -RotateFacadeKey replaces the facade key and keeps the connector secret" || { echo "FAILED: -RotateFacadeKey"; exit 1; }
echo "== v2.3.8: the connector client secret in out/ is checked against Entra ID on every run"
again() {  # again <name> <deploy args...>: one more run on the installation of the scenario "full" (state and out/ kept)
  local name="$1"; shift
  export FAKE_AZ_LOG="$work/$name.log"; : > "$FAKE_AZ_LOG"; echo "== scenario: $name"
  (cd "$work" && "$PWSH" -NoLogo -NoProfile -File ./Deploy-AzureTerraformMcp.ps1 -SubscriptionId $SUB -Environments dev,prod -EnableApply "$@" > "$work/$name.out" 2>&1) \
    || { echo "FAILED: $name"; tail -30 "$work/$name.out"; exit 1; }
}
grep -q "connector client secret: checked against Entra ID - accepted (valid until 20" "$work/rotate.out" && grep -q "accepted by Entra ID" "$work/default.out" \
  && grep -q "could not be checked from this machine (/healthz: HTTP 404)" "$work/default.out" \
  && echo "OK   a new secret and a kept secret are both confirmed by Entra ID; a server that cannot be reached is a note, not an error" || { echo "FAILED: secret check lines"; grep -n "secret" "$work/rotate.out" "$work/default.out"; exit 1; }
# the reported failure: the copy in out/ is not a secret of the connector app any more (AADSTS7000215 at the token exchange)
cp "$work/out/facade-state-key.txt" "$work/key.before"
printf 'stale-secret-from-another-folder-0000' > "$work/out/connector-client-secret.txt"; echo ok > "$FAKE_ENTRA_DIR/healthz"
again stale
python3 - "$work" stale <<'PY' && echo "OK   stale secret: rejected by Entra ID -> a new one is appended, stored, handed to the front-end, confirmed; older ones removed afterwards; facade key kept" || { echo "FAILED: stale secret"; grep -n -i "secret" "$work/stale.out"; exit 1; }
import json, pathlib, sys
w, name = pathlib.Path(sys.argv[1]), sys.argv[2]
out = (w / f"{name}.out").read_text()
calls = [json.loads(l) for l in (w / f"{name}.log").read_text().splitlines() if l.strip()]
secret = (w / "out" / "connector-client-secret.txt").read_text()
assert "The stored connector client secret was rejected by Entra ID (AADSTS7000215); a new one is created." in out, out
assert "written to out/connector-client-secret.txt (valid 1 year) and accepted by Entra ID" in out
assert "the running server holds a connector client secret that Entra ID accepts" in out and "running server: ok" in out
assert "NEW in this run: rejected by Entra ID (AADSTS7000215)" in out and "================ DONE ================" in out
assert "stale-secret" not in out and secret not in out and secret.endswith("fake-generated-secret-not-real") and "stale" not in secret
resets = [c for c in calls if c[:4] == ["ad", "app", "credential", "reset"]]
assert len(resets) == 1 and "--append" in resets[0], resets
front = [c for c in calls if c[:1] == ["containerapp"] and "-n" in c and c[c.index("-n") + 1] == "ca-aztfmcp"]
sec = [i for i, c in enumerate(front) if c[1:3] == ["secret", "set"] and f"connector-secret={secret}" in c]
upd = [i for i, c in enumerate(front) if c[1] == "update" and "--replace-env-vars" in c]
assert sec and upd and sec[0] < upd[0], "the new secret is stored in the container app before the new revision is created"
deletes = [i for i, c in enumerate(calls) if c[:4] == ["ad", "app", "credential", "delete"]]
last_update = max(i for i, c in enumerate(calls) if c[:2] == ["containerapp", "update"] and "ca-aztfmcp" in c)
assert deletes and min(deletes) > last_update, "older secrets are removed only AFTER the front-end has the new one"
state = json.load(open(w / "full.state.json"))
creds = [v for k, v in state.items() if k.startswith("cred|")][0]
assert [c["secret"] for c in creds] == [secret], creds
assert (w / "out" / "facade-state-key.txt").read_text() == (w / "key.before").read_text(), "an automatic repair keeps the facade key (existing connections keep working)"
assert not [c for c in calls if c[:3] == ["containerapp", "revision", "restart"]]
asked = [json.loads(l) for l in (w / "entra" / "requests.log").read_text().splitlines()]
assert asked and all("fake-generated" not in json.dumps(a) and "stale-secret" not in json.dumps(a) for a in asked)
PY
# the running replicas still report a rejected secret (a secret is read when a replica starts): restart, ask again
echo invalid > "$FAKE_ENTRA_DIR/healthz"; rm -f "$FAKE_ENTRA_DIR/restarted"; cp "$work/out/connector-client-secret.txt" "$work/secret.before"
again serverstale
grep -q "still reports a connector secret that Entra ID rejects (AADSTS7000215): restarting" "$work/serverstale.out" && grep -q '"containerapp", "revision", "restart", "-g", "rg-aztfmcp", "-n", "ca-aztfmcp", "--revision", "ca-aztfmcp--rev1"' "$work/serverstale.log" \
  && grep -q "the running server holds a connector client secret that Entra ID accepts" "$work/serverstale.out" && cmp -s "$work/out/connector-client-secret.txt" "$work/secret.before" \
  && ! grep -q '"credential", "reset"' "$work/serverstale.log" \
  && echo "OK   running replicas with a rejected secret: active revision restarted, then confirmed; the valid secret in out/ is kept" || { echo "FAILED: serverstale"; grep -n -i "secret\|revision" "$work/serverstale.out"; exit 1; }
# ... and when a restart does not help, the run still completes and says so
echo expired > "$FAKE_ENTRA_DIR/healthz"
again serverbad
grep -q "holds a connector client secret that Entra ID REJECTS" "$work/serverbad.out" && grep -q "running server: expired" "$work/serverbad.out" && grep -q "================ DONE ================" "$work/serverbad.out" \
  && ! grep -q '"credential", "delete"' "$work/serverbad.log" \
  && echo "OK   a server that keeps reporting a rejected secret: clear warning, nothing is removed, the run completes" || { echo "FAILED: serverbad"; grep -n -i "secret" "$work/serverbad.out"; exit 1; }
rm -f "$FAKE_ENTRA_DIR/healthz" "$FAKE_ENTRA_DIR/restarted"
# Entra ID cannot be reached from the admin machine: a warning, never a new secret
AZTFMCP_LOGIN_ENDPOINT=http://127.0.0.1:9 again netdown
grep -q "could not be checked against Entra ID (no answer from http://127.0.0.1:9" "$work/netdown.out" && grep -q "It is kept as it is" "$work/netdown.out" && grep -q "NOT confirmed by Entra ID" "$work/netdown.out" \
  && ! grep -q '"credential", "reset"' "$work/netdown.log" && ! grep -q '"credential", "delete"' "$work/netdown.log" && cmp -s "$work/out/connector-client-secret.txt" "$work/secret.before" && grep -q "================ DONE ================" "$work/netdown.out" \
  && echo "OK   Entra ID not reachable: warning, the secret is neither replaced nor removed, the run completes" || { echo "FAILED: netdown"; grep -n -i "secret" "$work/netdown.out"; exit 1; }
# the secret is still accepted but expires within 30 days: replaced now, not on the day it stops working
python3 - "$work/full.state.json" <<'PY'
import datetime, json, sys
st = json.load(open(sys.argv[1]))
for k, v in st.items():
    if k.startswith("cred|"):
        for c in v:
            c["endDateTime"] = (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=10)).strftime("%Y-%m-%dT%H:%M:%SZ")
json.dump(st, open(sys.argv[1], "w"))
PY
again expiring
grep -q "expires on 20[0-9-]* (less than 30 days); a new one is created" "$work/expiring.out" && grep -q "and accepted by Entra ID" "$work/expiring.out" \
  && ! cmp -s "$work/out/connector-client-secret.txt" "$work/secret.before" && [ "$(grep -c '"credential", "reset"' "$work/expiring.log")" = 1 ] && [ "$(grep -c '"credential", "delete"' "$work/expiring.log")" = 1 ] \
  && echo "OK   a secret that expires within 30 days is replaced; the old one is removed after the front-end has the new one" || { echo "FAILED: expiring"; grep -n -i "secret" "$work/expiring.out"; exit 1; }
# -RotateConnectorSecret while Entra ID needs a moment to know the new secret: asked again, never created twice
cp "$work/out/connector-client-secret.txt" "$work/secret.before"
FAKE_ENTRA_LAG=2 again rotatesecret -RotateConnectorSecret
[ "$(grep -c 'waiting for Entra ID to accept the new connector client secret' "$work/rotatesecret.out")" = 2 ] && grep -q "new connector client secret (-RotateConnectorSecret) written" "$work/rotatesecret.out" \
  && grep -q "and accepted by Entra ID" "$work/rotatesecret.out" && [ "$(grep -c '"credential", "reset"' "$work/rotatesecret.log")" = 1 ] && [ "$(grep -c '"credential", "delete"' "$work/rotatesecret.log")" = 1 ] \
  && ! cmp -s "$work/out/connector-client-secret.txt" "$work/secret.before" \
  && echo "OK   -RotateConnectorSecret: one new secret, Entra ID replication is waited for, the old secret is removed" || { echo "FAILED: rotatesecret"; grep -n -i "secret" "$work/rotatesecret.out"; exit 1; }
# manual connector mode: a rejected copy is replaced too, but the other secrets of the app stay (the connector in Copilot
# Studio may still use one of them) - they go only with -RotateConnectorSecret
printf 'stale-secret-from-another-folder-0000' > "$work/out/connector-client-secret.txt"
again manualstale -ConnectorAuth manual
grep -q "rejected by Entra ID (AADSTS7000215); a new one is created" "$work/manualstale.out" && grep -q "paste the new secret into the connector" "$work/manualstale.out" \
  && grep -q '"credential", "reset", "--id", "[0-9a-f-]*", "--append"' "$work/manualstale.log" && ! grep -q '"credential", "delete"' "$work/manualstale.log" \
  && echo "OK   manual mode: a rejected copy is replaced (--append), other secrets of the app are left alone" || { echo "FAILED: manualstale"; grep -n -i "secret" "$work/manualstale.out"; exit 1; }
again manualrotate -ConnectorAuth manual -RotateConnectorSecret
[ "$(grep -c '"credential", "delete"' "$work/manualrotate.log")" = 2 ] && echo "OK   manual mode with -RotateConnectorSecret: the older secrets are removed" || { echo "FAILED: manualrotate"; grep -n -i "secret" "$work/manualrotate.out"; exit 1; }
if grep -h '"credential", "reset"' "$work"/*.log | grep -v '"--append"' | grep -q .; then echo "FAILED: a credential reset without --append (it deletes every other secret of the app)"; exit 1; fi
echo "OK   no run resets the connector app's secrets without --append"
# kept for ci/run_containerapp_handlers.py (the real CLI command code replays these calls)
if [ -n "${HANDLER_LOG_DIR:-}" ]; then mkdir -p "$HANDLER_LOG_DIR"; cp "$work/default.log" "$work/manual.log" "$work/full.log" "$work/rerun.log" "$HANDLER_LOG_DIR/"; fi
cat > "$work/envs.json" <<JSON
{"sandbox": {"resource_group": "rg-custom-sbx", "allowed_locations": ["westeurope"], "enable_apply": true, "enable_destroy": true, "allow_ephemeral": true, "max_ttl_hours": 48},
 "prod": {"resource_group": "rg-custom-prod", "subscription_id": "33333333-3333-3333-3333-333333333333", "allowed_locations": ["westeurope", "northeurope"],
          "policy_profile": "strict", "enable_apply": true, "require_approval": true, "monthly_budget_usd": 5000}}
JSON
run file -EnvironmentsFile ./envs.json -Prefix custom1
check "$work" file
# a failing az command must stop the script with a clear error (no silent continue)
export FAKE_AZ_FAIL="acr build" FAKE_AZ_LOG="$work/fail.log" FAKE_AZ_STATE="$work/fail.state.json"; rm -rf "$work/out"
if (cd "$work" && "$PWSH" -NoLogo -NoProfile -File ./Deploy-AzureTerraformMcp.ps1 -SubscriptionId $SUB > "$work/fail.out" 2>&1); then
  echo "FAILED: script continued after az acr build failed"; exit 1
fi
grep -q "simulated failure" "$work/fail.out" && ! grep -q "DONE" "$work/fail.out" && echo "OK   failure of az stops the script with the az error"
# Entra ID eventual consistency: new apps are not readable at once, a new scope is not visible for the first reads.
# The fake Graph also refuses a pre-authorization that points to a scope it does not (yet) show - like the real one.
export FAKE_AZ_FAIL="" FAKE_AZ_REPLICATION_LAG=2 FAKE_AZ_LOG="$work/lag.log" FAKE_AZ_STATE="$work/lag.state.json"; rm -rf "$work/out"
(cd "$work" && "$PWSH" -NoLogo -NoProfile -File ./Deploy-AzureTerraformMcp.ps1 -SubscriptionId $SUB -RequesterGroupId 77777777-0000-0000-0000-000000000007 > "$work/lag.out" 2>&1) \
  || { echo "FAILED: replication-lag run"; tail -30 "$work/lag.out"; exit 1; }
grep -q "waiting for Entra ID / Azure (app registration" "$work/lag.out" && grep -q "scope not visible yet" "$work/lag.out" && grep -q "service principal of" "$work/lag.out" \
  && grep -q "DONE" "$work/lag.out" && python3 - "$work/lag.state.json" <<'PY' && echo "OK   Entra replication lag: reads and writes are retried, pre-authorization is set after the scope is visible" || { echo "FAILED: replication-lag checks"; tail -30 "$work/lag.out"; exit 1; }
import json, sys
st = json.load(open(sys.argv[1]))
apps = [v for k, v in st.items() if k.startswith("graphapp|")]
api = next(a for a in apps if a["api"]["oauth2PermissionScopes"][0]["value"] == "access_as_user")
assert len(api["api"]["preAuthorizedApplications"]) == 1 and api["api"]["preAuthorizedApplications"][0]["delegatedPermissionIds"] == [api["api"]["oauth2PermissionScopes"][0]["id"]], api["api"]
PY
unset FAKE_AZ_REPLICATION_LAG
# the containerapp extension cannot be installed: three attempts, then the REAL az error plus the likely causes
export FAKE_AZ_NO_CORE_CONTAINERAPP=1 FAKE_AZ_FAIL="extension add" FAKE_AZ_LOG="$work/ext.log" FAKE_AZ_STATE="$work/ext.state.json"; rm -rf "$work/out"
if (cd "$work" && "$PWSH" -NoLogo -NoProfile -File ./Deploy-AzureTerraformMcp.ps1 -SubscriptionId $SUB > "$work/ext.out" 2>&1); then
  echo "FAILED: script continued although the containerapp extension could not be installed"; exit 1
fi
grep -q "simulated failure of 'extension add'" "$work/ext.out" && grep -q "winget upgrade Microsoft.AzureCLI" "$work/ext.out" && grep -q "azcliprod.blob.core.windows.net" "$work/ext.out" \
  && [ "$(grep -c '"extension", "add"' "$work/ext.log")" = 3 ] && [ "$(grep -c '"extension", "remove"' "$work/ext.log")" = 1 ] && ! grep -q '"group", "create"' "$work/ext.log" \
  && echo "OK   extension failure: 3 attempts, real az error and likely causes shown, nothing deployed" || { echo "FAILED: extension failure handling"; tail -20 "$work/ext.out"; exit 1; }
# an older CLI without built-in container app commands: the extension is installed once, into the private folder
export FAKE_AZ_FAIL="" FAKE_AZ_LOG="$work/nocore.log" FAKE_AZ_STATE="$work/nocore.state.json"; rm -rf "$work/out"
(cd "$work" && "$PWSH" -NoLogo -NoProfile -File ./Deploy-AzureTerraformMcp.ps1 -SubscriptionId $SUB > "$work/nocore.out" 2>&1) || { echo "FAILED: no-core run"; tail -20 "$work/nocore.out"; exit 1; }
[ "$(grep -c '"extension", "add"' "$work/nocore.log")" = 1 ] && grep -q "installing the 'containerapp' extension into $work/azext" "$work/nocore.out" && grep -q DONE "$work/nocore.out" \
  && echo "OK   CLI without built-in container app commands: extension installed once into the private folder" || { echo "FAILED: no-core checks"; tail -20 "$work/nocore.out"; exit 1; }
unset FAKE_AZ_NO_CORE_CONTAINERAPP
# the reported failure: the user's own extensions folder is unreadable (PermissionError traceback on containerapp ...)
export FAKE_AZ_BROKEN_GLOBAL_EXT=1 FAKE_AZ_LOG="$work/brokenglobal.log" FAKE_AZ_STATE="$work/brokenglobal.state.json"; rm -rf "$work/out"
(cd "$work" && "$PWSH" -NoLogo -NoProfile -File ./Deploy-AzureTerraformMcp.ps1 -SubscriptionId $SUB > "$work/brokenglobal.out" 2>&1) || { echo "FAILED: broken global extensions folder stopped the run"; tail -20 "$work/brokenglobal.out"; exit 1; }
grep -q DONE "$work/brokenglobal.out" && ! grep -q '"extension", "add"' "$work/brokenglobal.log" && grep -q "extensions folder: $work/azext" "$work/brokenglobal.out" \
  && echo "OK   unreadable user extensions folder: the private AZURE_EXTENSION_DIR is used, nothing is installed, the run completes" || { echo "FAILED: broken-global checks"; exit 1; }
# ... and without the private folder the same machine fails, with the explanation in front of the traceback
if (cd "$work" && AZTFMCP_USE_GLOBAL_EXTENSIONS=1 AZTFMCP_EXTENSION_DIR= "$PWSH" -NoLogo -NoProfile -Command 'Remove-Item Env:AZURE_EXTENSION_DIR -ErrorAction SilentlyContinue; ./Deploy-AzureTerraformMcp.ps1 -SubscriptionId 11111111-1111-1111-1111-111111111111' > "$work/brokenhit.out" 2>&1); then
  echo "FAILED: expected the PermissionError to stop the run when the private folder is switched off"; exit 1
fi
python3 - "$work/brokenhit.out" <<'PY' && echo "OK   PermissionError is explained (cause + exact fix) before the raw traceback" || { echo "FAILED: explanation"; tail -20 "$work/brokenhit.out"; exit 1; }
import re, sys
t = re.sub(r"\x1b\[[0-9;]*m", "", open(sys.argv[1]).read())
assert "WHAT THIS MEANS: The Azure CLI cannot read one of its own files" in t and "takeown /f" in t and "icacls" in t, t[-1500:]
assert "PermissionError: [Errno 13] Permission denied" in t and t.index("WHAT THIS MEANS") < t.index("Traceback (most recent call last)"), "raw text kept, after the explanation"
PY
unset FAKE_AZ_BROKEN_GLOBAL_EXT
# the private folder itself is unreadable: it is emptied and the run continues
export FAKE_AZ_LOG="$work/brokenprivate.log" FAKE_AZ_STATE="$work/brokenprivate.state.json"; rm -rf "$work/out"; mkdir -p "$work/azext/containerapp"; : > "$work/azext/containerapp/unreadable"
(cd "$work" && "$PWSH" -NoLogo -NoProfile -File ./Deploy-AzureTerraformMcp.ps1 -SubscriptionId $SUB > "$work/brokenprivate.out" 2>&1) || { echo "FAILED: broken private folder"; tail -20 "$work/brokenprivate.out"; exit 1; }
grep -q "was unreadable and has been emptied" "$work/brokenprivate.out" && grep -q DONE "$work/brokenprivate.out" && [ ! -e "$work/azext/containerapp" ] \
  && echo "OK   unreadable private extensions folder is emptied automatically, the run completes" || { echo "FAILED: broken-private checks"; exit 1; }
export FAKE_AZ_VERSION=2.50.0 FAKE_AZ_FAIL="" FAKE_AZ_LOG="$work/old.log" FAKE_AZ_STATE="$work/old.state.json"
if (cd "$work" && "$PWSH" -NoLogo -NoProfile -File ./Deploy-AzureTerraformMcp.ps1 -SubscriptionId $SUB > "$work/old.out" 2>&1); then echo "FAILED: old Azure CLI accepted"; exit 1; fi
grep -q "Azure CLI 2.50.0 is too old" "$work/old.out" && grep -q "winget upgrade Microsoft.AzureCLI" "$work/old.out" && echo "OK   old Azure CLI is refused with the upgrade command" || { echo "FAILED: old CLI message"; exit 1; }
unset FAKE_AZ_VERSION
unset FAKE_AZ_FAIL
echo "== v2.3.5: what the real CLI and Azure do in stages 5-8"
# the CLI's parallel module load loses one module on the first call: run the same command again, never install an extension for it
export FAKE_AZ_LOAD_RACE=1; run loadrace -EnableScheduledJobs; unset FAKE_AZ_LOAD_RACE
grep -q DONE "$work/loadrace.out" && ! grep -q '"extension", "add"' "$work/loadrace.log" && [ "$(grep -c '"containerapp", "env", "create", "-h"' "$work/loadrace.log")" = 2 ] \
  && echo "OK   module-load race of the CLI: the command is run again, no extension is installed" || { echo "FAILED: load race"; tail -20 "$work/loadrace.out"; exit 1; }
# the drift job gets no OAuth facade settings (the server would refuse to start in the job) - all scenarios with jobs
python3 - "$work/loadrace.log" "$work/full.log" "$work/rerun.log" <<'PY' && echo "OK   scheduled jobs: reaper = approval role, drift = front-end role without CONNECTOR_* / PUBLIC_BASE_URL" || { echo "FAILED: job variables"; exit 1; }
import json, sys
n = 0
for f in sys.argv[1:]:
    for l in open(f):
        a = json.loads(l)
        if a[:2] == ["containerapp", "job"] and a[2] in ("create", "update"):
            flag = "--env-vars" if "--env-vars" in a else "--replace-env-vars"
            env = dict(x.split("=", 1) for x in a[a.index(flag) + 1:])
            drift = a[a.index("-n") + 1].endswith("-drift")
            assert env["TFMCP_ROLE"] == ("frontend" if drift else "approval"), env
            assert not [k for k in env if k.startswith("CONNECTOR_") or k in ("PUBLIC_BASE_URL", "OAUTH_SCOPE", "REDIRECT_URIS")], sorted(env)
            assert env["AZURE_CLIENT_ID"] and env["APPROVAL_BASE_URL" if drift else "APPROVAL_AUDIENCES"], env
            n += 1
assert n >= 4, n
PY
# AcrPull not active yet: only THAT is waited for
export FAKE_AZ_PULL_FAILS=2; run pullwait; unset FAKE_AZ_PULL_FAILS
grep -q DONE "$work/pullwait.out" && [ "$(grep -c 'waiting for Azure (AcrPull role propagation' "$work/pullwait.out")" = 2 ] \
  && echo "OK   image pull before the AcrPull role is active: retried, then the run completes" || { echo "FAILED: pull wait"; tail -20 "$work/pullwait.out"; exit 1; }
# a container that does not start: reported ONCE (not 8 times), readable, with the last line of the traceback, full text in a file
export FAKE_AZ_CRASH="containerapp create" FAKE_AZ_SECRET_ECHO=001~fake-generated-secret-not-real FAKE_AZ_LOG="$work/crash.log" FAKE_AZ_STATE="$work/crash.state.json"; : > "$FAKE_AZ_LOG"; rm -rf "$work/out" "$work/.deploy-logs"
if (cd "$work" && "$PWSH" -NoLogo -NoProfile -File ./Deploy-AzureTerraformMcp.ps1 -SubscriptionId $SUB > "$work/crash.out" 2>&1); then echo "FAILED: script continued after the container app could not be created"; exit 1; fi
unset FAKE_AZ_CRASH FAKE_AZ_SECRET_ECHO
python3 - "$work" <<'PY' && echo "OK   container that does not start: one attempt, explanation + first and LAST lines shown, spinner removed, full output saved without secrets" || { echo "FAILED: crash reporting"; tail -30 "$work/crash.out"; exit 1; }
import json, pathlib, re, sys
w = pathlib.Path(sys.argv[1])
t = re.sub(r"\x1b\[[0-9;]*m", "", (w / "crash.out").read_text())
calls = [json.loads(l) for l in (w / "crash.log").read_text().splitlines()]
assert len([c for c in calls if c[:2] == ["containerapp", "create"]]) == 1, "a container that does not start is not retried"
assert "waiting for Azure" not in t.split("6/9")[1], "no waiting loop for an error that waiting cannot fix"
assert "WHAT THIS MEANS: The Azure CLI itself crashed" in t or "WHAT THIS MEANS: Azure created the container app" in t, t[-1500:]
assert "THE-LAST-LINE-IS-THE-REASON" in t and "Traceback (most recent call last)" in t and "lines not shown" in t, "first and last lines of a long traceback are shown"
assert "Running .." not in t, "the CLI's spinner is not part of the message"
files = list((w / ".deploy-logs").glob("az-error-*.txt"))
assert len(files) == 1, f"exactly one az-error file (existence checks leave none): {files}"
full = files[0].read_text()
assert "FULL OUTPUT: " + str(files[0]) in t and "frame59.py" in full and "Running .." not in full
assert "fake-generated-secret-not-real" not in full and "fake-generated-secret-not-real" not in t and "fake-key-not-real" not in full, "no secret in the saved output"
assert "started as: " in full and "exit code: 1" in full
PY
echo "== v2.3.5: how az is started on Windows (az.cmd by default; python.exe only where cmd.exe would damage an argument)"
"$PWSH" -NoLogo -NoProfile -File "$root/ci/Test-AzCallPath.ps1" -Common "$root/Common.AzCli.ps1" -Work "$work/callpath"
run destroy -Destroy
check "$work" destroy
# the older HCP Terraform variant: must at least run to completion against the fake CLI
export FAKE_AZ_LOG="$work/hcp.log" FAKE_AZ_STATE="$work/hcp.state.json"; rm -rf "$work/out"; : > "$FAKE_AZ_LOG"
(cd "$work" && TFE_TOKEN=dummy-token-for-test "$PWSH" -NoLogo -NoProfile -File ./Deploy-TerraformMcp.ps1 -SubscriptionId $SUB -EnableOperations > "$work/hcp.out" 2>&1) \
  || { echo "FAILED: hcp variant"; tail -30 "$work/hcp.out"; exit 1; }
grep -q "================ DONE ================" "$work/hcp.out" && grep -q '"containerapp", "create"' "$work/hcp.log" \
  && echo "OK   Deploy-TerraformMcp.ps1 (HCP variant) runs to completion: $(wc -l < "$work/hcp.log") az calls"
echo "ALL DEPLOY-SCRIPT CHECKS PASSED"
