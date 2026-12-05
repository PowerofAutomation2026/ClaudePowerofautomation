<# Tests the decision "how is az started" (Common.AzCli.ps1) without Windows: a stand-in az.cmd and a stand-in
   <CLI>\python.exe (both small scripts) record how they were called. Also checks the error text helpers.
   What this cannot show: how the real cmd.exe treats an argument - that is exactly why az.cmd stays the default and
   python.exe is used only for arguments cmd.exe is known to damage. #>
param([Parameter(Mandatory)][string] $Common, [Parameter(Mandatory)][string] $Work)
$ErrorActionPreference = 'Stop'
$failed = 0
function Check([string] $What, [bool] $Ok, [string] $Detail = '') {
  if ($Ok) { Write-Host "OK   $What" } else { $script:failed++; Write-Host "FAILED: $What $Detail" -ForegroundColor Red }
}
Remove-Item -Recurse -Force $Work -ErrorAction SilentlyContinue
$wbin = Join-Path (Join-Path $Work 'CLI2') 'wbin'
New-Item -ItemType Directory -Force $wbin | Out-Null
$log = Join-Path $Work 'calls.jsonl'
# one stand-in CLI: answers "version" (with a JMESPath literal query) and "account show", records everything else
$cli = Join-Path $Work 'cli.py'
@'
import json, os, sys
via, args = sys.argv[1], sys.argv[2:]
if via == "python":
    assert args[:2] == ["-IBm", "azure.cli"], args
    args = args[2:]
    if os.environ.get("STANDIN_PY_BROKEN") == "start": sys.exit(9)
with open(os.environ["STANDIN_LOG"], "a") as f: f.write(json.dumps({"via": via, "args": args}) + "\n")
def opt(n): return args[args.index(n) + 1] if n in args else None
if args[:1] == ["version"]:
    q = opt("--query")
    if q:
        value = json.loads(q.strip("`"))
        if via == "python" and os.environ.get("STANDIN_PY_BROKEN") == "args": value = value.replace('"', "")
        print(value)
    else:
        ext = {"x": "1"} if via == "python" and os.environ.get("STANDIN_PY_BROKEN") == "ext" else {}
        print(json.dumps({"azure-cli": "2.84.0", "extensions": ext}, indent=2 if via == "cmd" else None))
elif args[:2] == ["account", "show"]:
    if via == "python" and os.environ.get("STANDIN_PY_BROKEN") == "login":
        sys.stderr.write("ERROR: Please run 'az login' to setup account.\n"); sys.exit(1)
    print("11111111-1111-1111-1111-111111111111")
elif args[:1] == ["fail"]:
    sys.stderr.write("ERROR: refused --client-secret s3cr3t-value-1 sharedKey=abc123456 connector-secret=zzz999\n"); sys.exit(1)
else:
    print("ok")
'@ | Set-Content $cli
foreach ($pair in @(@((Join-Path $wbin 'az.cmd'), 'cmd'), @((Join-Path (Split-Path $wbin) 'python.exe'), 'python'))) {
  "#!/bin/sh`nexec python3 `"$cli`" $($pair[1]) `"`$@`"" | Set-Content $pair[0] -NoNewline
  chmod +x $pair[0]
}
$env:STANDIN_LOG = $log
function Reset([string] $Broken = '', [string] $ViaCmd = '', [string] $ViaPython = '') {
  . $Common
  $script:AzOnWindows = $true; $script:AzLauncher = (Join-Path $wbin 'az.cmd')
  $env:STANDIN_PY_BROKEN = $Broken; $env:AZTFMCP_AZ_VIA_CMD = $ViaCmd; $env:AZTFMCP_AZ_VIA_PYTHON = $ViaPython
  $env:AZTFMCP_LOG_DIR = Join-Path $Work 'logs'
  Set-Content $log '' -NoNewline
}
function Calls { @(Get-Content $log | Where-Object { $_ } | ForEach-Object { $_ | ConvertFrom-Json }) }
function Last { (Calls)[-1] }

# the functions are dot-sourced into THIS script's scope by Reset; call them through a script block defined after it
. $Common
$script:AzOnWindows = $true; $script:AzLauncher = (Join-Path $wbin 'az.cmd')
$env:AZTFMCP_LOG_DIR = Join-Path $Work 'logs'; $env:STANDIN_PY_BROKEN = ''; $env:AZTFMCP_AZ_VIA_CMD = ''; $env:AZTFMCP_AZ_VIA_PYTHON = ''
Set-Content $log '' -NoNewline

# ---- which arguments cmd.exe would damage
foreach ($safe in 'eastus2', '[0].appId', "appRoles[?value=='viewer'].id | [0]", 'Content-Type=application/json', 'a,b;c=d', 'Azure Terraform MCP Plan (aztfmcp)',
                  'https://graph.microsoft.com/v1.0/applications/x?$select=id,api', "https://org.crm.dynamics.com/api/data/v9.2/publishers?`$select=publisherid&`$filter=uniquename eq 'aztfmcp'",
                  '*/15 * * * *', 'KEY=abc+/==', '@C:\Users\First Last\AppData\Local\Temp\tmp1.tmp', 'C:\Program Files\x\server', '') {
  Check "cmd-safe: $safe" (-not (Test-CmdUnsafeArgument $safe))
}
foreach ($unsafe in 'https://hooks.example/x?a=1&b=2', 'a|b', 'a<b', 'a>b', 'a^b', 'name(x)', '50%', '{"a":"b"}', 'say "hi" now', "line1`nline2", 'C:\Program Files\x\') {
  Check "cmd-unsafe: $($unsafe -replace '\s+', ' ')" (Test-CmdUnsafeArgument $unsafe)
}

# ---- default: az.cmd; python.exe only for a call with an unsafe argument, after the self-test
$out = Invoke-AzCli group create -n rg-x -l eastus2 --tags 'a=b c' 'd=e'
Check 'default call goes through az.cmd' ((Last).via -eq 'cmd' -and $out -eq 'ok' -and (Calls).Count -eq 1) "$(Get-Content $log)"
Check 'arguments arrive one by one, blanks kept' (((Last).args -join '|') -eq 'group|create|-n|rg-x|-l|eastus2|--tags|a=b c|d=e')
$out = Invoke-AzCli containerapp secret set --secrets 'notify-webhook=https://hooks.example/x?a=1&b=2'
$c = Calls
Check 'a call with an & argument goes through python.exe' ($c[-1].via -eq 'python' -and $c[-1].args[-1] -eq 'notify-webhook=https://hooks.example/x?a=1&b=2')
Check 'python.exe was self-tested first: special characters, version + extensions, sign-in (both ways)' (@($c | Where-Object { $_.args[0] -eq 'version' }).Count -eq 3 -and @($c | Where-Object { $_.args[0] -eq 'account' }).Count -eq 2 -and $c[1].via -eq 'python')
Check 'the self-test sent the special characters as ONE argument' ($c[1].args[2] -eq '`"a b & c | d < e > f ^ g % h ( i ) \"j\" \\"`')
$n = (Calls).Count
Invoke-AzCli rest --url 'https://x/y?a=1&b=2' | Out-Null; Invoke-AzCli group show -n rg-x | Out-Null
$c = Calls
Check 'the self-test runs once; later unsafe calls use python.exe, safe calls az.cmd' ($c.Count -eq $n + 2 -and $c[-2].via -eq 'python' -and $c[-1].via -eq 'cmd')
Check 'Resolve-AzCommand without arguments (az login) is az.cmd' ((@(Resolve-AzCommand) -join '|') -eq (Join-Path $wbin 'az.cmd'))

# ---- python.exe that fails any part of the self-test is never used
foreach ($broken in 'start', 'args', 'ext', 'login') {
  Reset -Broken $broken
  $w = $null
  Invoke-AzCli rest --url 'https://x/y?a=1&b=2' -WarningVariable w 3>$null | Out-Null
  $real = @(Calls | Where-Object { $_.args[0] -eq 'rest' })
  Check "python.exe failing its self-test ($broken): the call goes through az.cmd" ($real.Count -eq 1 -and $real[0].via -eq 'cmd' -and $script:AzPython -eq '' -and $script:AzPythonWhy) $script:AzPythonWhy
}
Reset -ViaCmd 1
Invoke-AzCli rest --url 'https://x/y?a=1&b=2' 3>$null | Out-Null
Check 'AZTFMCP_AZ_VIA_CMD=1: never python.exe, no self-test' ((Calls).Count -eq 1 -and (Last).via -eq 'cmd')
Reset -ViaPython 1
Invoke-AzCli group show -n rg-x | Out-Null
Check 'AZTFMCP_AZ_VIA_PYTHON=1: every call through python.exe (after the self-test)' ((Last).via -eq 'python')
Reset
$script:AzOnWindows = $false
Invoke-AzCli rest --url 'https://x/y?a=1&b=2' | Out-Null
Check 'not Windows: az as it is, no self-test' ((Calls).Count -eq 1 -and (Last).via -eq 'cmd')

# ---- error text
Reset
$err = ''
try { Invoke-AzCli fail --client-secret s3cr3t-value-1 --logs-workspace-key k3y-value-22 } catch { $err = "$_" }
$file = @(Get-ChildItem (Join-Path $Work 'logs') -Filter 'az-error-*.txt')
Check 'a failed call throws with the az text and names the file with the full output' ($err -match 'az fail --client-secret' -and $err -match 'FULL OUTPUT: ' -and $file.Count -eq 1) $err
$full = if ($file) { Get-Content -Raw $file[0].FullName } else { '' }
Check 'secrets are blanked in the message and in the file' (-not (($err + $full) -match 's3cr3t-value-1|k3y-value-22|abc123456|zzz999')) ($err + $full)
Check 'Test-AzCli leaves no error file' ((-not (Test-AzCli fail)) -and @(Get-ChildItem (Join-Path $Work 'logs') -Filter 'az-error-*.txt').Count -eq 1)
$spin = (-join (1..300 | ForEach-Object { "`r/ Running .." })) + "ERROR: first`n" + ((1..50 | ForEach-Object { "  frame $_" }) -join "`n") + "`nPermissionError: the reason"
$shown = Format-CliError $spin 10
Check 'spinner removed, first and last lines kept' ($shown -notmatch 'Running' -and $shown -match '^ERROR: first' -and $shown -match 'PermissionError: the reason$' -and $shown -match 'lines not shown' -and @($shown -split "`n").Count -eq 11) $shown
Check 'Get-Reason is one line without the pointer lines' ((Get-Reason "az x failed:`nWHAT THIS MEANS: a`nWHAT TO DO: b`nERROR: real`nFULL OUTPUT: f") -eq 'az x failed: | ERROR: real')
if ($failed) { Write-Host "$failed call-path check(s) failed" -ForegroundColor Red; exit 1 }
Write-Host 'ALL CALL-PATH CHECKS PASSED'
