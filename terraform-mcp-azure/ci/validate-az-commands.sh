#!/usr/bin/env bash
# Checks every az command line the PowerShell scripts produce against the REAL Azure CLI argument parser.
#   1. runs ci/test-deploy-script.sh and ci/test-installer.sh (fake az) and records every az call they make,
#   2. parses each distinct call with the real CLI (no login, no network; nothing is executed),
#   3. lists the az commands that appear in the scripts' source but were not exercised by any scenario,
#   4. runs every `az containerapp ...` call of whole deployment runs through the real CLI's command code against an
#      in-memory stand-in for Azure Resource Manager (ci/run_containerapp_handlers.py) and checks the request bodies.
# Needs: pwsh, and a Python with azure-cli installed:  python3 -m venv .azcli && .azcli/bin/pip install azure-cli
#   AZ_PYTHON=.azcli/bin/python ci/validate-az-commands.sh
# For containerapp commands the containerapp extension must be installed in that CLI; otherwise they are SKIPPED.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
AZ_PYTHON="${AZ_PYTHON:-python3}"
all="${AZ_CALLS_FILE:-$(mktemp)}"      # set AZ_CALLS_FILE to keep the recording; an existing non-empty file is reused
handlers="${HANDLER_LOG_DIR:-$(mktemp -d)}"   # the az calls of whole deployment runs, replayed in step 4
if [ ! -s "$all" ] || [ ! -s "$handlers/full.log" ]; then
  export FAKE_AZ_ALL_LOG="$all"; : > "$all"
  HANDLER_LOG_DIR="$handlers" bash "$root/ci/test-deploy-script.sh" > /dev/null
  bash "$root/ci/test-installer.sh" > /dev/null
  unset FAKE_AZ_ALL_LOG
fi
echo "recorded $(wc -l < "$all") az calls"
"$AZ_PYTHON" "$root/ci/validate_az_commands.py" "$all"
# 4. the container app commands (stages 5-8) run through the real CLI's validators and command code against an
#    in-memory Azure; the request bodies are checked and the server's settings are loaded from the job variables
TFMCP_SERVER_DIR="$root/server" "$AZ_PYTHON" "$root/ci/run_containerapp_handlers.py" "$handlers/default.log" "$handlers/manual.log" "$handlers/full.log,$handlers/rerun.log"
python3 - "$root" "$all" <<'PY'
import json, re, sys, pathlib
root, calls = pathlib.Path(sys.argv[1]), sys.argv[2]
def words(args):
    out = []
    for a in args:
        if a.startswith("-"): break
        out.append(a)
    return " ".join(out)
ran = {words(json.loads(l)) for l in open(calls) if l.strip()}
missing = set()
for f in ("Deploy-AzureTerraformMcp.ps1", "Install-AzureTerraformMcp.ps1", "Test-TerraformMcp.ps1", "Common.AzCli.ps1", "Get-TerraformMcpAuthLog.ps1"):
    for m in re.finditer(r"(?:Invoke-AzCli|Test-AzCli|Invoke-Cli az|Test-Cli az)\s+((?:[a-z][a-z-]*\s+)*[a-z][a-z-]*)", (root / f).read_text()):
        cmd = m.group(1).strip()
        if not any(r == cmd or r.startswith(cmd + " ") for r in ran):
            missing.add(f"{f}: az {cmd}")
for m in sorted(missing):
    print("NOT EXERCISED (so not parsed):", m)
print(f"{len(missing)} az command(s) in the source were not exercised by a scenario")
PY
