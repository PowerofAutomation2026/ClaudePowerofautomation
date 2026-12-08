#!/usr/bin/env bash
# Runs Install-AzureTerraformMcp.ps1 end to end against the fake az and pac CLIs (ci/fake-az): preflight-only,
# unattended install, re-run (upgrade), failure + resume, interactive wizard, failed preflight, Power Platform
# failure, uninstall; plus the 'nothing may hang' cases: a Power Platform admin module that blocks (fake module,
# ci/fake-ppadmin), an az login that never returns, wrong answers typed at the prompts. No Azure, Entra or Power Platform is involved; Install.cmd itself is not executed (Windows).
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
PWSH="${PWSH:-pwsh}"
export POWERSHELL_TELEMETRY_OPTOUT=1 POWERSHELL_UPDATECHECK=Off AZTFMCP_RETRY_SECONDS=0
work="$(mktemp -d)"; trap '[ -n "${KEEP:-}" ] && echo "kept $work" || rm -rf "$work"' EXIT
cp -r "$root"/*.ps1 "$root"/*.json "$root/server" "$root/monitoring" "$root/agent-instructions.md" "$work/"; rm -rf "$work/server/tests"
mkdir -p "$work/bin"; cp "$root/ci/fake-az/az" "$root/ci/fake-az/pac" "$work/bin/"; chmod +x "$work/bin/"*
export PATH="$work/bin:$PATH" AZTFMCP_EXTENSION_DIR="$work/azext"      # never touch the real ~/.aztfmcp or ~/.azure
SUB=11111111-1111-1111-1111-111111111111
# v2.3.8: the deploy script asks Entra ID (and the running server) about the connector secret over HTTP - both are
# played by ci/fake-entra.py, which shares the valid secrets with the fake az (FAKE_ENTRA_DIR)
export FAKE_ENTRA_DIR="$work/entra"; mkdir -p "$FAKE_ENTRA_DIR"
python3 "$root/ci/fake-entra.py" "$FAKE_ENTRA_DIR" & entra_pid=$!
trap 'kill $entra_pid 2>/dev/null || true; [ -n "${KEEP:-}" ] && echo "kept $work" || rm -rf "$work"' EXIT
for _ in $(seq 1 100); do [ -s "$FAKE_ENTRA_DIR/port" ] && break; sleep 0.1; done
export AZTFMCP_LOGIN_ENDPOINT="http://127.0.0.1:$(cat "$FAKE_ENTRA_DIR/port")" AZTFMCP_HEALTHZ_URL="http://127.0.0.1:$(cat "$FAKE_ENTRA_DIR/port")/healthz"
export NO_PROXY="127.0.0.1,localhost${NO_PROXY:+,$NO_PROXY}"; export no_proxy="$NO_PROXY"
python3 - "$work" <<'PY'
import json, sys
w = sys.argv[1]
cfg = json.load(open(f"{w}/install.config.example.json"))
cfg.update(subscriptionId="11111111-1111-1111-1111-111111111111", skipSmokeTest=True, enableApply=True)
cfg["powerPlatform"]["environment"] = "https://platform.crm.dynamics.com"
json.dump(cfg, open(f"{w}/install.config.json", "w"))
PY
run() {  # run <name> <expected exit code> <installer args...>
  local name="$1" want="$2"; shift 2
  export FAKE_AZ_LOG="$work/$name.az.log" FAKE_PAC_LOG="$work/$name.pac.log" FAKE_PP_LOG="$work/$name.pp.log"; : > "$FAKE_AZ_LOG"; : > "$FAKE_PAC_LOG"; : > "$FAKE_PP_LOG"
  local code=0 started=$SECONDS
  (cd "$work" && timeout 600 "$PWSH" -NoLogo -NoProfile -File ./Install-AzureTerraformMcp.ps1 "$@" > "$work/$name.out" 2>&1 < "${STDIN:-/dev/null}") || code=$?
  if [ "$code" != "$want" ]; then echo "FAILED: $name exited $code, expected $want"; tail -25 "$work/$name.out" | sed 's/\x1b\[[0-9;]*m//g'; exit 1; fi
  echo $((SECONDS - started)) > "$work/$name.seconds"
  python3 "$root/ci/check_installer_run.py" "$work" "$name"
}
fresh() { rm -rf "$work/out" "$work/.deploy-state" "$work"/state*.json*; export FAKE_AZ_STATE="$work/state-$1.json"; }
CFG=(-Unattended -ConfigFile ./install.config.json)

echo "== parse"; "$PWSH" -NoLogo -NoProfile -File "$root/ci/Test-ScriptSyntax.ps1" -Path "$root" | grep -E "Install|PARSE" || true
fresh a; run preflight 0 "${CFG[@]}" -PreflightOnly
run whatif 0 "${CFG[@]}" -WhatIf
run install 0 "${CFG[@]}"
run rerun 0 "${CFG[@]}"
# v2.3.6: upgrade of an existing installation. "upgrade" = same folder (out/ and state kept), with the new switches;
# "upgradenew" = the new package was extracted into a NEW folder (no out/, no state), Azure and Entra already exist.
run upgrade 0 "${CFG[@]}" -RedirectPolicy exact -ExtraRedirectUris https://copilot.example/cb
rm -rf "$work/out" "$work/.deploy-state"; run upgradenew 0 "${CFG[@]}"
# v2.3.8: the copy of the connector secret in out/ is stale (the reported AADSTS7000215): a plain re-run repairs it;
# -RotateConnectorSecret exists in the installer (the server's error text names it)
printf 'stale-secret-from-another-folder-0000' > "$work/out/connector-client-secret.txt"; run stalesecret 0 "${CFG[@]}"
run rotatesecret 0 "${CFG[@]}" -RotateConnectorSecret
fresh b; FAKE_AZ_FAIL="acr build" run failure 1 "${CFG[@]}"
run resume 0 "${CFG[@]}"
fresh c; FAKE_AZ_ROLES="Reader" run badpreflight 2 "${CFG[@]}" -PreflightOnly
FAKE_AZ_ROLES="Reader" run blocked 1 "${CFG[@]}"
fresh d; FAKE_PAC_FAIL="connector create" run pacfail 0 "${CFG[@]}"
fresh e; printf '2\n\n\ndev\nn\n2\n' > "$work/answers.txt"      # v2.3.7: no question about a second approver any more
FAKE_AZ_SUBS=2 STDIN="$work/answers.txt" run wizard 0 -SkipSmokeTest
fresh g; run manualmode 0 "${CFG[@]}" -ConnectorAuth manual
# v2.3.7: the two-person rule is opt-in; an existing installation is switched by a plain re-run
fresh tp; run twoperson 0 "${CFG[@]}" -RequireSecondApprover -SecondApproverUpn second.approver@contoso.com
run oneclick 0 "${CFG[@]}"
fresh f; run install2 0 "${CFG[@]}"; run uninstall 0 "${CFG[@]}" -Uninstall -RemoveGroups

echo "== nothing may hang (v2.3.1)"
# interactive = -ConfigFile without -Unattended (stdin is empty, so every remaining question takes its default)
INT=(-ConfigFile ./install.config.json)
withpp() { PSModulePath="$root/ci/fake-ppadmin" AZTFMCP_PP_TIMEOUT_SECONDS=3 AZTFMCP_PP_SIGNIN_TIMEOUT_SECONDS=3 "$@"; }
fresh h; FAKE_PP_BLOCK=Get-DlpPolicy withpp run ppblock 0 "${INT[@]}" -PreflightOnly
FAKE_PP_BLOCK=Add-PowerAppsAccount withpp run ppsigninblock 0 "${INT[@]}"
fresh i; withpp run ppok 0 "${INT[@]}"
fresh j; withpp run ppunattended 0 "${CFG[@]}"
fresh k; AZTFMCP_PP_APP_ID=app-1 AZTFMCP_PP_CLIENT_SECRET=pp-s3cret-value AZTFMCP_PP_TENANT_ID=tenant-1 withpp run ppsp 0 "${CFG[@]}"
fresh l; withpp run ppskip 0 "${INT[@]}" -SkipPowerPlatformAdmin
fresh m; FAKE_AZ_ROLES="Reader" FAKE_PP_BLOCK=Get-DlpPolicy withpp run blockedafterdlp 1 "${INT[@]}"
fresh n; printf '2\nBad_Prefix\n\ny\nEast US 2\nnowhere\neastus2\nDev Env\ndev\nmaybe\nn\n9\n2\n' > "$work/answers2.txt"
FAKE_AZ_SUBS=2 STDIN="$work/answers2.txt" run wizard2 0 -SkipSmokeTest
fresh o; sed 's/"location": "eastus2"/"location": "y"/' "$work/install.config.json" > "$work/bad.config.json"; grep -q '"location": "y"' "$work/bad.config.json"
run badregion 1 -Unattended -ConfigFile ./bad.config.json
run badprefix 1 "${CFG[@]}" -Prefix "My-Prefix"
fresh p; FAKE_AZ_LOGGED_OUT=1 FAKE_AZ_LOGIN_HANGS=1 AZTFMCP_SIGNIN_TIMEOUT_SECONDS=3 run loginhang 1 "${INT[@]}"
FAKE_AZ_LOGGED_OUT=1 run loggedout 1 "${CFG[@]}"
echo "== Azure CLI extension problems are visible and found early"
fresh r; FAKE_AZ_VERSION=2.50.0 run oldcli 2 "${CFG[@]}" -PreflightOnly
FAKE_AZ_NO_CORE_CONTAINERAPP=1 FAKE_AZ_FAIL="extension list-available" run extindex 2 "${CFG[@]}" -PreflightOnly
FAKE_AZ_NO_CORE_CONTAINERAPP=1 FAKE_AZ_FAIL="extension add" run extfail 1 "${CFG[@]}"
FAKE_AZ_NO_CORE_CONTAINERAPP=1 run extresume 0 "${CFG[@]}"
echo "== unreadable Azure CLI extensions folder (v2.3.4)"
fresh s; FAKE_AZ_BROKEN_GLOBAL_EXT=1 run brokenglobal 0 "${CFG[@]}"
FAKE_AZ_BROKEN_ALWAYS=1 run brokenalways 2 "${CFG[@]}" -PreflightOnly
mkdir -p "$work/azext/containerapp"; : > "$work/azext/containerapp/unreadable"; run brokenprivate 0 "${CFG[@]}" -PreflightOnly
echo "== resume keeps the answers; different answers are a second installation (v2.3.4)"
fresh t; printf '2\n\n\ndev\nn\n2\n' > "$work/answers3.txt"
FAKE_AZ_SUBS=2 FAKE_AZ_FAIL="acr build" STDIN="$work/answers3.txt" run wizfail 1 -SkipSmokeTest
printf '\n' > "$work/enter.txt"; FAKE_AZ_SUBS=2 STDIN="$work/enter.txt" run wizresume 0 -SkipSmokeTest
# v2.3.6: a FINISHED installation is updated in place with the same answers (one Enter) - the upgrade path of an admin
FAKE_AZ_SUBS=2 STDIN="$work/enter.txt" run wizupgrade 0 -SkipSmokeTest
fresh u; FAKE_AZ_FAIL="acr build" run prefail 1 "${CFG[@]}"
printf 'n\nn\n' > "$work/nn.txt"; STDIN="$work/nn.txt" run prefstop 1 "${INT[@]}" -Prefix other1
printf 'n\ny\n' > "$work/ny.txt"; STDIN="$work/ny.txt" run prefsecond 0 "${INT[@]}" -Prefix other1
echo "== smoke test (v2.3.5): it is tried again while the new address does not answer, and it never stops the installer"
python3 - "$work" <<'PY'
import json, sys
w = sys.argv[1]
cfg = json.load(open(f"{w}/install.config.json")); cfg.update(skipSmokeTest=False, allowAzureCliClient=True)
json.dump(cfg, open(f"{w}/smoke.config.json", "w"))
PY
SMOKE=(-Unattended -ConfigFile ./smoke.config.json)
fresh v; FAKE_AZ_FQDN=127.0.0.1:9 AZTFMCP_SMOKE_WAIT_SECONDS=0 NO_PROXY=127.0.0.1 no_proxy=127.0.0.1 run smokefail 3 "${SMOKE[@]}"
fresh w; FAKE_AZ_FQDN=EMPTY AZTFMCP_SMOKE_WAIT_SECONDS=0 run smokethrow 3 "${SMOKE[@]}"
fresh q; FAKE_PAC_LOGGED_OUT=1 run pacsignin 0 "${INT[@]}" -PreflightOnly
FAKE_PAC_LOGGED_OUT=1 run pacloggedout 0 "${CFG[@]}" -PreflightOnly
echo "ALL INSTALLER CHECKS PASSED"
