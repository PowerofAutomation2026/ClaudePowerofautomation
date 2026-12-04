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
if (cd "$work" && "$PWSH" -NoLogo -NoProfile -File ./Deploy-AzureTerraformMcp.ps1 -SubscriptionId $SUB -ExtraRedirectUris 'https://*.evil.example/cb' > "$work/badredirect.out" 2>&1); then
  echo "FAILED: wildcard redirect URI was accepted"; exit 1
fi
grep -q "must be an exact https URL" "$work/badredirect.out" && echo "OK   wildcard redirect URI is refused before anything is deployed"
run full -Environments dev,test,prod -EnableApply -EnableDestroy -ApproverGroupId 99999999-0000-0000-0000-000000000009 \
    -MonthlyBudgetUsd 2000 -EnableScheduledJobs -EnableMonitoring -AlertEmail ops@contoso.com -PrivateNetworking \
    -SecurityGroupId 88888888-0000-0000-0000-000000000008 -AllowedCidrs 203.0.113.0/24,198.51.100.7/32 -MaxReplicas 4 \
    -RequesterGroupId 77777777-0000-0000-0000-000000000007 -ViewerGroupId 66666666-0000-0000-0000-000000000006 \
    -AdminGroupId 55555555-0000-0000-0000-000000000005 -EnableDenyDeletePolicy -AllowAzureCliClient -ApprovalRequireAmr mfa \
    -NotifyWebhookUrl https://hooks.example/secret-path -ApprovalAllowedCidrs 203.0.113.0/24 -ExtraRedirectUris https://copilot.example/cb
check "$work" full
# second run on the same state = in-place upgrade path; the connector secret must be kept
export FAKE_AZ_STATE="$work/full.state.json" FAKE_AZ_LOG="$work/rerun.log"
cp "$work/out/connector-client-secret.txt" "$work/secret.before"
: > "$FAKE_AZ_LOG"; echo "== scenario: rerun (in-place upgrade)"
(cd "$work" && "$PWSH" -NoLogo -NoProfile -File ./Deploy-AzureTerraformMcp.ps1 -SubscriptionId $SUB -Environments dev,prod -EnableApply > "$work/rerun.out" 2>&1) \
    || { echo "FAILED: rerun"; tail -30 "$work/rerun.out"; exit 1; }
check "$work" rerun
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
run destroy -Destroy
check "$work" destroy
# the older HCP Terraform variant: must at least run to completion against the fake CLI
export FAKE_AZ_LOG="$work/hcp.log" FAKE_AZ_STATE="$work/hcp.state.json"; rm -rf "$work/out"; : > "$FAKE_AZ_LOG"
(cd "$work" && TFE_TOKEN=dummy-token-for-test "$PWSH" -NoLogo -NoProfile -File ./Deploy-TerraformMcp.ps1 -SubscriptionId $SUB -EnableOperations > "$work/hcp.out" 2>&1) \
  || { echo "FAILED: hcp variant"; tail -30 "$work/hcp.out"; exit 1; }
grep -q "================ DONE ================" "$work/hcp.out" && grep -q '"containerapp", "create"' "$work/hcp.log" \
  && echo "OK   Deploy-TerraformMcp.ps1 (HCP variant) runs to completion: $(wc -l < "$work/hcp.log") az calls"
echo "ALL DEPLOY-SCRIPT CHECKS PASSED"
