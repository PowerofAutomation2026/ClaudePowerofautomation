<#
.SYNOPSIS
  One-stop installer for the Azure Terraform MCP: prerequisites, sign-in, preflight checks, Entra groups,
  Azure deployment, Power Platform connector, smoke test, summary. Start it with Install.cmd (double-click).

.EXAMPLE
  ./Install-AzureTerraformMcp.ps1                              # interactive wizard
.EXAMPLE
  ./Install-AzureTerraformMcp.ps1 -PreflightOnly               # check everything, change nothing
.EXAMPLE
  ./Install-AzureTerraformMcp.ps1 -Unattended -ConfigFile ./install.config.json     # pipelines
.EXAMPLE
  ./Install-AzureTerraformMcp.ps1 -Uninstall
.EXAMPLE
  ./Install-AzureTerraformMcp.ps1 -RotateConnectorSecret       # new connector client secret (and facade key) in any case

.NOTES
  Re-running is safe (upgrade). After a failure, re-run: finished steps are skipped (use -Force to redo all).
  Executed end to end against FAKE az / pac CLIs (ci/test-installer.sh). NOT run on Windows, and NOT against
  live Azure, Entra ID, Power Platform or Copilot Studio. The Power Platform part is best-effort by design:
  if it fails, the Azure installation still completes and out/agent-setup.md tells you the manual clicks.
#>
#Requires -Version 7.0
[CmdletBinding()]
param(
  [string] $ConfigFile,                 # JSON, see install.config.example.json. Command-line values win.
  [switch] $Unattended,                 # never prompt; fail with a clear message if something is missing
  [switch] $PreflightOnly,              # run the checks and stop
  [switch] $WhatIf,                     # like -PreflightOnly, and print what would be done
  [switch] $Uninstall,
  [switch] $RemoveGroups,               # with -Uninstall: also delete the Entra groups this installer created
  [switch] $Force,                      # do not resume: run every step again
  [switch] $SkipPrerequisites,
  [switch] $SkipPowerPlatform,
  [switch] $SkipPowerPlatformAdmin,     # never load the Power Platform admin PowerShell module (DLP check, connector sharing)
  [switch] $SkipSmokeTest,
  [string] $SubscriptionId,
  [string] $Prefix,
  [string] $Location,
  [string[]] $Environments,
  [switch] $EnableApply,
  [switch] $EnableDestroy,
  [string] $SecondApproverUpn,          # only with -RequireSecondApprover: a second person who is added to the Approvers group
  [switch] $RequireSecondApprover,      # two-person rule for prod (default: the requester approves their own plan on the approval page)
  [string] $PowerPlatformEnvironment,   # environment URL, id or display name
  [ValidateSet('', 'dynamic', 'manual')] [string] $ConnectorAuth = '',   # default dynamic (Copilot Studio 'Dynamic discovery')
  [string[]] $ExtraRedirectUris,        # more exact OAuth redirect URIs the server accepts (dynamic mode)
  [ValidateSet('', 'power-platform', 'exact')] [string] $RedirectPolicy = '',   # default power-platform (see SECURITY.md)
  [switch] $RotateFacadeKey,            # new signing key for the OAuth facade
  [switch] $RotateConnectorSecret,      # new connector client secret in any case. Not needed for a repair: every run checks the
                                        # stored secret against Entra ID and replaces a rejected or expiring one by itself
  [switch] $AllowClientsWithoutPkce,    # only if the sign-in log says the client sends no PKCE (see GUIDE.md)
  [string] $AgentTemplateFile,          # optional: template from `pac copilot extract-template` to create the agent
  # still supported: bring your own groups instead of letting the installer create them
  [string] $RequesterGroupId, [string] $ApproverGroupId, [string] $ViewerGroupId, [string] $AdminGroupId
)
$ErrorActionPreference = 'Stop'
# Nothing may wait silently: no confirmation prompts, no progress bars (a progress bar is the last thing a frozen
# window shows), and the Azure CLI must not ask questions (process-only settings, nothing is written to az config).
$ConfirmPreference = 'None'
$ProgressPreference = 'SilentlyContinue'
$env:AZURE_EXTENSION_USE_DYNAMIC_INSTALL = 'yes_without_prompt'
$env:AZURE_EXTENSION_DYNAMIC_INSTALL_ALLOW_PREVIEW = 'true'
$env:AZURE_CORE_DISABLE_CONFIRM_PROMPT = 'yes'
$env:AZURE_CORE_LOGIN_EXPERIENCE_V2 = 'off'      # no "select a subscription" question after az login; the installer asks itself
$script:Root = $PSScriptRoot
$outDir = Join-Path $Root 'out'
$logDir = Join-Path $Root '.deploy-logs'
$stateFile = Join-Path (Join-Path $Root '.deploy-state') 'install-state.json'
$KnownConfigKeys = @('subscriptionId', 'prefix', 'location', 'environments', 'allowedLocations', 'enableApply', 'enableDestroy',
  'lockEnvironments', 'groupNames', 'secondApproverUpn', 'monthlyBudgetUsd', 'enableScheduledJobs', 'enableMonitoring', 'alertEmail',
  'privateNetworking', 'enableDenyDeletePolicy', 'allowAzureCliClient', 'powerPlatform', 'skipSmokeTest', 'connectorAuth', 'extraRedirectUris', 'redirectPolicy', 'requireSecondApprover', 'allowClientsWithoutPkce', 'skipPowerPlatformAdmin')
$Steps = @('Prerequisites', 'Sign-in', 'Preflight checks', 'Entra groups', 'Azure deployment', 'Power Platform', 'Smoke test', 'Summary')

# ------------------------------------------------------------------------------------------------- helpers
function Write-Banner([int] $Number, [string] $Text) {
  Write-Host ''
  Write-Host (" [{0}/{1}] {2} " -f $Number, $Steps.Count, $Text) -ForegroundColor Black -BackgroundColor Cyan
}
function Stop-Install([string] $Problem, [string] $Fix) {
  # every fatal error names the exact fix
  Write-Host ''
  Write-Host " PROBLEM: $Problem" -ForegroundColor Red
  Write-Host " FIX    : $Fix" -ForegroundColor Yellow
  throw "$Problem | Fix: $Fix"
}
function Invoke-Cli([string] $Exe) {
  # run a native CLI, stdout only, throw on non-zero. (Never name a wrapper like the executable: PowerShell
  # command names are case-insensitive and a function would shadow it.) az goes through the shared wrapper.
  $rest = $args
  if ($Exe -eq 'az') { return (Invoke-AzCli @rest) }
  $path = (Get-Command $Exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
  $previous = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { $all = $null | & $path @rest 2>&1 } finally { $ErrorActionPreference = $previous }
  $code = $LASTEXITCODE
  $stdout = @($all | Where-Object { $_ -isnot [System.Management.Automation.ErrorRecord] }) -join "`n"
  if ($code -ne 0) {
    $stderr = @($all | Where-Object { $_ -is [System.Management.Automation.ErrorRecord] } | ForEach-Object { "$_" }) -join "`n"
    throw "$Exe $($rest[0..([Math]::Min(2, $rest.Count - 1))] -join ' ') failed (exit $code):`n$(Format-CliError "$stderr`n$stdout")"
  }
  $stdout.Trim()
}
function Write-Wait([string] $Text) { Write-Host "   ... $Text" -ForegroundColor DarkGray }   # printed BEFORE anything that can take a while
function Get-Timeout([string] $Kind, [int] $Default) {
  $v = [Environment]::GetEnvironmentVariable("AZTFMCP_${Kind}_TIMEOUT_SECONDS"); if ($v) { [int]$v } else { $Default }
}
function Invoke-Interactive([string] $Exe, [string[]] $Arguments, [string] $What) {
  # A sign-in that needs a person: the CLI writes straight to this window (nothing is captured, so its browser /
  # device-code message is visible) and it is stopped after a time limit instead of waiting for ever.
  $seconds = Get-Timeout 'SIGNIN' 300
  $path = (Get-Command $Exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
  Write-Host "   ${What}: a browser window (or a code to type at a web page) appears now. Waiting up to $seconds seconds." -ForegroundColor Cyan
  $p = Start-Process -FilePath $path -ArgumentList $Arguments -NoNewWindow -PassThru
  $null = $p.Handle      # keeps the exit code readable after the process ended
  if (-not $p.WaitForExit($seconds * 1000)) {
    try { $p.Kill($true) } catch { }
    throw "$What did not finish within $seconds seconds (run '$Exe $(@($Arguments | Where-Object { $_ -notlike '-*' -and $_ -ne 'none' }) -join ' ')' yourself in this window, then run the installer again)"
  }
  if ($p.ExitCode -ne 0) { throw "$What failed (exit code $($p.ExitCode))" }
}
. (Join-Path $PSScriptRoot 'Common.AzCli.ps1')      # Invoke-AzCli, error text + explanations, private extension folder
Initialize-AzExtensionDir
function Test-Cli {
  # $true when the command succeeds ("is it there / signed in?"). Never throws; az goes through Test-AzCli (no error file).
  if ($args[0] -eq 'az') { $rest = @($args | Select-Object -Skip 1); return (Test-AzCli @rest) }
  try { Invoke-Cli @args | Out-Null; $true } catch { $false }
}
function Test-Command([string] $Name) { [bool](Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue) }
function Test-Answer([string] $Value, [scriptblock] $Validate) {
  # returns $null when the value is acceptable, else the reason. "y"/"no" is never a value for a text question.
  if ($Value -match '^(y|yes|n|no|true|false)$') { return "'$Value' looks like a yes/no answer, but this question needs a value." }
  if ($Validate) { return (& $Validate $Value) }
  $null
}
function Read-Answer([string] $Question, [string] $Default, [scriptblock] $Validate) {
  # Text question. Enter = the default shown. The answer is checked at once and asked again when it is not usable.
  if ($Unattended) { return $Default }
  $hint = if ($Default) { " (press Enter for: $Default)" } else { ' (press Enter to skip)' }
  for ($try = 1; $try -le 5; $try++) {
    $answer = Read-Host "$Question$hint"
    if ([string]::IsNullOrWhiteSpace($answer)) { return $Default }
    $answer = $answer.Trim()
    $problem = Test-Answer $answer $Validate
    if (-not $problem) { return $answer }
    Write-Host "   Not accepted: $problem" -ForegroundColor Yellow
    if ($try -ge 2 -and $Default) { Write-Host "   Press Enter to accept the default ($Default)." -ForegroundColor Cyan }
  }
  Stop-Install "No usable answer for '$Question' after 5 attempts." 'Start the installer again, or put the value in a config file (install.config.example.json).'
}
function Read-YesNo([string] $Question, [bool] $Default) {
  if ($Unattended) { return $Default }
  $shown = if ($Default) { 'y' } else { 'n' }
  for ($try = 1; $try -le 5; $try++) {
    $answer = Read-Host "$Question (y/n, press Enter for: $shown)"
    if ([string]::IsNullOrWhiteSpace($answer)) { return $Default }
    if ($answer.Trim() -match '^(y|yes)$') { return $true }
    if ($answer.Trim() -match '^(n|no)$') { return $false }
    Write-Host "   Please answer y or n." -ForegroundColor Yellow
  }
  $Default
}
function Resolve-Value([string] $What, $Given, [string] $Question, [string] $Default, [scriptblock] $Validate, [string] $Fix) {
  # A value from the command line / config file is checked exactly like a typed one. Interactive: ask again.
  # Unattended: stop with a clear message.
  if ($null -ne $Given -and "$Given" -ne '') {
    $problem = Test-Answer "$Given" $Validate
    if (-not $problem) { return "$Given" }
    if ($Unattended) { Stop-Install "$What '$Given' is not usable: $problem" $Fix }
    Write-Host "   $What '$Given' is not usable: $problem" -ForegroundColor Yellow
  }
  Read-Answer $Question $Default $Validate
}
function Select-FromList([string] $Title, [object[]] $Items, [scriptblock] $Label, [string] $Preselected) {
  # returns the chosen item; in unattended mode the preselected one (matched on any property value) or the only one
  if ($Preselected) {
    $hit = @($Items | Where-Object { $item = $_; @($item.PSObject.Properties.Value | Where-Object { "$_" -eq $Preselected }).Count -gt 0 })
    if ($hit.Count -ge 1) { return $hit[0] }
    Stop-Install "'$Preselected' was not found in: $Title." "Use one of: $(($Items | ForEach-Object { & $Label $_ }) -join '; ')"
  }
  if ($Items.Count -eq 1) { return $Items[0] }
  if ($Unattended) { Stop-Install "${Title}: more than one choice and none configured." 'Set it in the config file or on the command line.' }
  Write-Host $Title -ForegroundColor Cyan
  for ($i = 0; $i -lt $Items.Count; $i++) { Write-Host ("  {0,2}. {1}" -f ($i + 1), (& $Label $Items[$i])) }
  for ($try = 1; $try -le 5; $try++) {
    $n = (Read-Host "Number (1-$($Items.Count))") -as [int]
    if ($n -ge 1 -and $n -le $Items.Count) { return $Items[$n - 1] }
    Write-Host "   Type a number from 1 to $($Items.Count)." -ForegroundColor Yellow
  }
  Stop-Install "${Title}: no valid choice after 5 attempts." 'Start the installer again and type the number in front of the line you want.'
}
function Get-Setting([string] $Name, $ParameterValue, $Default) {
  # precedence: command line > config file > default
  if ($null -ne $ParameterValue -and "$ParameterValue" -ne '' -and -not ($ParameterValue -is [switch] -and -not $ParameterValue)) { return $ParameterValue }
  if ($script:Config.Contains($Name) -and $null -ne $script:Config[$Name]) { return $script:Config[$Name] }
  if ($script:Reuse -and $script:Reuse.Contains($Name) -and $null -ne $script:Reuse[$Name] -and "$($script:Reuse[$Name])" -ne '') { return $script:Reuse[$Name] }   # answers of the previous failed run
  $Default
}
function Get-State { if (Test-Path $stateFile) { Get-Content -Raw $stateFile | ConvertFrom-Json -AsHashtable } else { @{ status = 'new'; done = @{}; data = @{} } } }
function Save-State { New-Item -ItemType Directory -Force (Split-Path $stateFile) | Out-Null; $script:State | ConvertTo-Json -Depth 8 | Set-Content $stateFile -Encoding utf8 }
function Invoke-Step([int] $Number, [scriptblock] $Action, [switch] $Always) {
  $name = $Steps[$Number - 1]
  Write-Banner $Number $name
  if (-not $Always -and $script:Resuming -and $script:State.done[$name]) {
    Write-Host "   already done in the previous (failed) run - skipped. Use -Force to run it again." -ForegroundColor DarkGray
    return
  }
  & $Action
  $script:State.done[$name] = (Get-Date).ToString('s')
  Save-State
}
$script:Checks = [System.Collections.Generic.List[object]]::new()
function Add-Check([string] $Name, [string] $Result, [string] $Detail, [string] $Fix) {
  $script:Checks.Add([pscustomobject]@{ name = $Name; result = $Result; detail = $Detail; fix = $Fix })
  $color = @{ PASS = 'Green'; WARN = 'Yellow'; FAIL = 'Red'; INFO = 'Gray' }[$Result]
  Write-Host ("   {0}  {1}{2}" -f $Result, $Name, $(if ($Detail) { " - $Detail" } else { '' })) -ForegroundColor $color
  if ($Fix -and $Result -ne 'PASS') { Write-Host "         fix: $Fix" -ForegroundColor DarkYellow }
}

function Write-FixList([object[]] $Failed) {
  Write-Host ''
  Write-Host ' FIX THESE AND RE-RUN (nothing has been changed) ' -ForegroundColor White -BackgroundColor Red
  $i = 0
  foreach ($f in $Failed) {
    $i++
    Write-Host ("   {0}. {1}{2}" -f $i, $f.name, $(if ($f.detail) { " - $($f.detail)" } else { '' })) -ForegroundColor Red
    Write-Host "      -> $($f.fix)" -ForegroundColor Yellow
  }
}

# ---- Power Platform admin PowerShell module (DLP check, connector sharing).
# Its first cmdlet call opens an interactive sign-in. So: it is only used after an announced sign-in, every call
# has a time limit (it runs in its own runspace that is abandoned when the limit passes), -Unattended never
# starts an interactive sign-in, and -SkipPowerPlatformAdmin bypasses the module completely.
$PpModule = 'Microsoft.PowerApps.Administration.PowerShell'
$script:PpAdmin = @{ state = 'unknown'; reason = ''; runspace = $null }
function Invoke-PpAdminCommand([string] $What, [string] $Script, [hashtable] $Parameters, [int] $Seconds) {
  $ps = [powershell]::Create(); $ps.Runspace = $script:PpAdmin.runspace
  [void]$ps.AddScript($Script); if ($Parameters) { [void]$ps.AddParameters($Parameters) }
  $async = $ps.BeginInvoke()
  if (-not $async.AsyncWaitHandle.WaitOne($Seconds * 1000)) {
    [void]$ps.BeginStop($null, $null)       # do not wait for it; the runspace is not used again
    $script:PpAdmin.state = 'unavailable'; $script:PpAdmin.reason = "timed out after $Seconds seconds: $What"
    throw $script:PpAdmin.reason
  }
  $ps.EndInvoke($async)
}
function Connect-PpAdmin {
  # $true when the module is loaded and signed in (done once, reused). Otherwise $false and $script:PpAdmin.reason says why.
  if ($script:PpAdmin.state -eq 'ready') { return $true }
  if ($script:PpAdmin.state -eq 'unavailable') { return $false }
  $script:PpAdmin.state = 'unavailable'
  $sp = $env:AZTFMCP_PP_APP_ID -and $env:AZTFMCP_PP_CLIENT_SECRET -and $env:AZTFMCP_PP_TENANT_ID
  if ($SkipPowerPlatformAdmin -or (Get-Setting 'skipPowerPlatformAdmin' $null $false)) { $script:PpAdmin.reason = 'skipped on request (-SkipPowerPlatformAdmin)'; return $false }
  if (-not (Get-Module -ListAvailable -Name $PpModule -ErrorAction SilentlyContinue)) { $script:PpAdmin.reason = "module $PpModule is not installed"; return $false }
  if ($Unattended -and -not $sp) { $script:PpAdmin.reason = 'not done in -Unattended mode, because the admin module would open a sign-in window (set AZTFMCP_PP_APP_ID, AZTFMCP_PP_CLIENT_SECRET and AZTFMCP_PP_TENANT_ID for a service principal)'; return $false }
  $seconds = Get-Timeout 'PP_SIGNIN' 120
  if ($sp) { Write-Wait "Power Platform admin module: signing in with the service principal from AZTFMCP_PP_APP_ID (up to $seconds seconds)" }
  else {
    Write-Host "   A sign-in window may open for the Power Platform admin module (used for the data-policy check and to share" -ForegroundColor Cyan
    Write-Host "   the connector). Sign in with your admin account. If nothing happens for $seconds seconds the installer continues without it." -ForegroundColor Cyan
  }
  try {
    $rs = [runspacefactory]::CreateRunspace($Host); $rs.Open(); $script:PpAdmin.runspace = $rs
    Invoke-PpAdminCommand 'sign-in to the Power Platform admin module' @'
param($Module, $AppId, $Secret, $Tenant)
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; $ConfirmPreference = 'None'; $WarningPreference = 'SilentlyContinue'
Import-Module $Module -DisableNameChecking -WarningAction SilentlyContinue 3>$null
if ($AppId) { Add-PowerAppsAccount -Endpoint prod -TenantID $Tenant -ApplicationId $AppId -ClientSecret $Secret | Out-Null }
else { Add-PowerAppsAccount -Endpoint prod | Out-Null }
'@ @{ Module = $PpModule; AppId = $(if ($sp) { $env:AZTFMCP_PP_APP_ID }); Secret = $(if ($sp) { $env:AZTFMCP_PP_CLIENT_SECRET }); Tenant = $(if ($sp) { $env:AZTFMCP_PP_TENANT_ID }) } $seconds | Out-Null
    $script:PpAdmin.state = 'ready'; $script:PpAdmin.reason = ''
    return $true
  } catch {
    if (-not $script:PpAdmin.reason) { $script:PpAdmin.reason = "sign-in failed: $(Get-Reason $_)" }
    $script:PpAdmin.state = 'unavailable'
    return $false
  }
}

# ------------------------------------------------------------------------------------------------- configuration
$script:Config = @{}
if ($ConfigFile) {
  if (-not (Test-Path $ConfigFile)) { Stop-Install "Config file '$ConfigFile' not found." 'Copy install.config.example.json to install.config.json and edit it.' }
  $script:Config = Get-Content -Raw $ConfigFile | ConvertFrom-Json -AsHashtable
  $unknown = @($script:Config.Keys | Where-Object { $_ -notin $KnownConfigKeys })
  if ($unknown) { Stop-Install "Unknown setting(s) in ${ConfigFile}: $($unknown -join ', ')." "Allowed: $($KnownConfigKeys -join ', ')" }
} elseif ($Unattended) { Stop-Install '-Unattended needs -ConfigFile.' './Install-AzureTerraformMcp.ps1 -Unattended -ConfigFile ./install.config.json' }
$pp = if ($script:Config.Contains('powerPlatform') -and $script:Config.powerPlatform) { $script:Config.powerPlatform } else { @{} }
$groupNames = @{ viewers = 'Azure Terraform MCP Viewers'; requesters = 'Azure Terraform MCP Requesters'; approvers = 'Azure Terraform MCP Approvers'; admins = 'Azure Terraform MCP Admins' }
if ($script:Config.Contains('groupNames') -and $script:Config.groupNames) { foreach ($k in @($script:Config.groupNames.Keys)) { $groupNames[$k] = $script:Config.groupNames[$k] } }
if ($WhatIf) { $PreflightOnly = $true }

New-Item -ItemType Directory -Force $logDir, $outDir | Out-Null
$transcript = Join-Path $logDir ("install-{0}.log" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
try { Start-Transcript -Path $transcript | Out-Null } catch { Write-Warning "No transcript: $_" }
$script:State = Get-State
$script:PreviousStatus = $script:State.status
$script:Reuse = @{}
$script:Resuming = ($script:State.status -eq 'failed') -and -not $Force -and -not $Uninstall -and -not $PreflightOnly
if (-not $script:Resuming) { $script:State.done = @{} }
$script:State.status = 'failed'      # until the last step says otherwise
$summary = [ordered]@{ version = '2.3.11'; startedAt = (Get-Date).ToString('s'); mode = $(if ($Uninstall) { 'uninstall' } elseif ($PreflightOnly) { 'preflight' } else { 'install' }); result = 'failed' }
$exitCode = 1
$script:NextStep = $null
Write-Host ''
Write-Host ' Azure Terraform MCP - installer ' -ForegroundColor White -BackgroundColor DarkBlue
Write-Host " Log: $transcript" -ForegroundColor DarkGray
if ($script:Resuming) { Write-Host ' Resuming after the previous failed run.' -ForegroundColor Yellow }

try {
  # ============================================================================================= 1 prerequisites
  Invoke-Step 1 -Always {
    $needs = @(@{ exe = 'az'; id = 'Microsoft.AzureCLI'; what = 'Azure CLI'; url = 'https://aka.ms/installazurecli' })
    if (-not $SkipPowerPlatform) { $needs += @{ exe = 'pac'; id = 'Microsoft.PowerAppsCLI'; what = 'Power Platform CLI'; url = 'https://aka.ms/PowerAppsCLI'; optional = $true } }
    foreach ($n in $needs) {
      if (Test-Command $n.exe) { Write-Host "   $($n.what): found" -ForegroundColor Green; continue }
      if ($SkipPrerequisites -or $PreflightOnly) { Write-Host "   $($n.what): MISSING (not installing in this mode)" -ForegroundColor Yellow; continue }
      if ($IsWindows -and (Test-Command 'winget')) {
        Write-Wait "installing $($n.what) with winget - this can take a few minutes; Windows may ask for permission (UAC) in a separate window"
        & winget install --id $n.id -e --source winget --accept-source-agreements --accept-package-agreements --disable-interactivity --silent | Out-Host
        $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
      } elseif ($n.exe -eq 'pac' -and (Test-Command 'dotnet')) {
        Write-Wait 'installing the Power Platform CLI with dotnet tool install'
        & dotnet tool install --global Microsoft.PowerApps.CLI.Tool | Out-Host
        $env:Path += [IO.Path]::PathSeparator + (Join-Path $HOME '.dotnet/tools')
      }
      if (-not (Test-Command $n.exe)) {
        if ($n.optional) { Write-Warning "$($n.what) is not available: the Power Platform step will be skipped. Install it from $($n.url) and re-run." }
        else { Stop-Install "$($n.what) is not installed and could not be installed automatically." "Install it from $($n.url), open a NEW terminal, and run Install.cmd again." }
      }
    }
    if (-not (Test-Command 'az')) { Stop-Install 'Azure CLI is required.' 'Install it from https://aka.ms/installazurecli' }
    $script:HasPac = (Test-Command 'pac') -and -not $SkipPowerPlatform
  }

  # ============================================================================================= 2 sign-in + choices
  Invoke-Step 2 -Always {
    if (-not (Test-Cli az account show)) {
      if ($Unattended) { Stop-Install 'Not signed in to Azure.' 'Run "az login" (or az login --service-principal ...) before the unattended install.' }
      Invoke-Interactive az @('login', '--output', 'none') 'Azure sign-in'
      if (-not (Test-Cli az account show)) { Stop-Install 'Azure sign-in did not complete.' 'Run "az login" in this window, check it lists your subscription, then run the installer again.' }
    }
    # ---- a failed run left its (non-secret) answers behind: continue with them instead of asking everything again
    $script:Earlier = if ($script:PreviousStatus -eq 'failed' -and $script:State.data -and $script:State.data.answers) { $script:State.data.answers } else { $null }
    if ($script:Earlier -and -not $Unattended) {
      Write-Host '   The previous run did not finish. Its answers:' -ForegroundColor Cyan
      Write-Host "     subscription $($script:Earlier.subscriptionId) | prefix $($script:Earlier.prefix) | region $($script:Earlier.location) | environments $(@($script:Earlier.environments) -join ', ')" -ForegroundColor Cyan
      if (Read-YesNo 'Continue the previous run with the same answers?' $true) { $script:Reuse = $script:Earlier }
    }
    # ---- a finished installation exists (same folder): offer to update it in place with the same answers (upgrade)
    $installed = if ($script:PreviousStatus -eq 'succeeded' -and $script:State.data -and $script:State.data.answers) { $script:State.data.answers } else { $null }
    if ($installed -and -not $Unattended -and -not $Uninstall) {
      Write-Host '   An installation made from this folder exists. Its answers:' -ForegroundColor Cyan
      Write-Host "     subscription $($installed.subscriptionId) | prefix $($installed.prefix) | region $($installed.location) | environments $(@($installed.environments) -join ', ')" -ForegroundColor Cyan
      if (Read-YesNo 'Update this installation with the same answers?' $true) { $script:Reuse = $installed }
    }
    Write-Wait 'reading your Azure subscriptions and regions'
    $subs = @(Invoke-Cli az account list --query "[?state=='Enabled'].{name:name, id:id, tenantId:tenantId}" -o json | ConvertFrom-Json)
    if (-not $subs) { Stop-Install 'No enabled Azure subscription is visible to this account.' 'Sign in with an account that has a subscription: az login --tenant <tenant>' }
    $sub = Select-FromList 'Azure subscriptions' $subs { param($s) "$($s.name)  ($($s.id))" } (Get-Setting 'subscriptionId' $SubscriptionId $null)
    $script:Sub = $sub.id
    Invoke-Cli az account set --subscription $script:Sub | Out-Null
    $script:Me = Invoke-Cli az ad signed-in-user show --query "{id:id, upn:userPrincipalName}" -o json | ConvertFrom-Json
    # every value is checked the moment it is read (typed, config file or command line), not later in preflight
    $script:PrefixValue = Resolve-Value 'Prefix' (Get-Setting 'prefix' $Prefix $null) 'Short name prefix for all resources, 3-12 lowercase letters/digits (it becomes part of storage, registry and app names, which Azure keeps short), e.g. aztfmcp' 'aztfmcp' {
      param($v) if ($v -cnotmatch '^[a-z][a-z0-9]{2,11}$') { 'use 3-12 lowercase letters or digits, starting with a letter, for example aztfmcp.' }
    } 'Set "prefix" to 3-12 lowercase letters or digits, starting with a letter, for example aztfmcp.'
    $script:Regions = @()
    try { $script:Regions = @((Invoke-Cli az account list-locations --query '[].name' -o tsv) -split "`n" | ForEach-Object { $_.Trim().ToLower() } | Where-Object { $_ }) }
    catch { Write-Warning "Could not read the list of Azure regions ($(Get-Reason $_)); the region is only checked for its form." }
    $regionExamples = (@('eastus2', 'westus2', 'westeurope', 'northeurope', 'uksouth', 'southeastasia') | Where-Object { -not $script:Regions -or $_ -in $script:Regions }) -join ', '
    if (-not $regionExamples) { $regionExamples = ($script:Regions | Select-Object -First 6) -join ', ' }
    $script:LocationValue = (Resolve-Value 'Azure region' (Get-Setting 'location' $Location $null) "Azure region name, e.g. $regionExamples" 'eastus2' {
      param($v)
      if ($v -notmatch '^[A-Za-z0-9]+$') { "a region is one word such as $regionExamples (the name, not the display name 'East US 2')." }
      elseif ($script:Regions -and $v.ToLower() -notin $script:Regions) { "this subscription has no region with that name. Valid names include: $regionExamples. Full list: az account list-locations --query `"[].name`" -o tsv" }
    } "Set `"location`" to a region name such as $regionExamples.").ToLower()
    $envCheck = {
      param($v)
      $names = @("$v" -split '[,\s]+' | Where-Object { $_ })
      $bad = @($names | Where-Object { $_ -cnotmatch '^[a-z][a-z0-9]{1,11}$' })
      if (-not $names) { 'give at least one environment name.' }
      elseif ($bad) { "'$($bad -join "', '")' is not usable: each name is 2-12 lowercase letters or digits, starting with a letter (for example dev,test,prod)." }
      elseif (@($names | Select-Object -Unique).Count -ne $names.Count) { 'each environment name may appear only once.' }
    }
    $envs = Resolve-Value 'Environments' (@(Get-Setting 'environments' $Environments $null) -join ',') 'Environments, comma separated' 'dev,test,prod' $envCheck 'Set "environments" to names of 2-12 lowercase letters or digits, for example ["dev","test","prod"].'
    $script:Envs = @($envs -split '[,\s]+' | Where-Object { $_ })
    $script:Apply = [bool](Get-Setting 'enableApply' $EnableApply $false)
    $script:Destroy = [bool](Get-Setting 'enableDestroy' $EnableDestroy $false)
    if (-not $Unattended -and -not $ConfigFile -and -not $EnableApply -and -not $PreflightOnly -and -not $Uninstall -and $script:Reuse.Count -eq 0) {
      $script:Apply = Read-YesNo 'Allow approved changes now? (n = plan-only first, recommended)' $false
      if ($script:Apply) { $script:Destroy = Read-YesNo 'Also allow approved destroys?' $false }
    }
    # Approval: one click on the approval page by the requester (default) or by a second person (opt-in, two-person rule)
    $script:TwoPerson = [bool](Get-Setting 'requireSecondApprover' $RequireSecondApprover $false)
    $script:Approver2 = Get-Setting 'secondApproverUpn' $SecondApproverUpn $null
    if ($script:TwoPerson -and -not $script:Approver2 -and -not $Unattended -and -not $PreflightOnly -and -not $Uninstall -and -not $ApproverGroupId -and $script:Reuse.Count -eq 0) {
      $script:Approver2 = Read-Answer 'Sign-in name (e-mail style, name@company.com) of a second person who may approve; empty = add later' '' {
        param($v) if ($v -notmatch '^[^@\s]+@[^@\s]+\.[^@\s]+$') { 'that is not a sign-in name; it looks like name@company.com.' }
      }
    }
    # ---- Power Platform environment
    $script:PpEnv = $null
    $wantPp = $script:HasPac -and ($pp.Count -eq 0 -or $pp.enabled -ne $false)
    if ($wantPp) {
      try {
        if (-not (Test-Cli pac auth list)) {
          if ($Unattended) { throw 'pac is not signed in (run "pac auth create" first)' }
          Invoke-Interactive pac ('auth create' -split ' ') 'Power Platform sign-in'
        }
        Write-Wait 'reading your Power Platform environments (pac env list)'
        $list = Invoke-Cli pac env list --json | ConvertFrom-Json
        $ppEnvs = @($list | ForEach-Object { [pscustomobject]@{ name = $_.DisplayName ?? $_.FriendlyName; url = ("$($_.EnvironmentUrl ?? $_.Url)").TrimEnd('/'); id = $_.EnvironmentId ?? $_.EnvironmentIdentifier.Id } })
        $wanted = Get-Setting 'ppEnvironment' $PowerPlatformEnvironment $pp.environment
        $script:PpEnv = Select-FromList 'Power Platform environments' $ppEnvs { param($e) "$($e.name)  ($($e.url))" } $wanted
      } catch {
        Write-Warning "Power Platform: could not list or select an environment ($(Get-Reason $_)). The connector step will be skipped."
      }
    }
    # ---- different answers than the failed run: that is a SECOND installation, never a continuation
    $e = $script:Earlier
    if ($e -and -not $Uninstall -and ($e.prefix -ne $script:PrefixValue -or $e.subscriptionId -ne $script:Sub)) {
      Write-Host ''
      Write-Host ' DIFFERENT ANSWERS THAN THE PREVIOUS (UNFINISHED) RUN ' -ForegroundColor Black -BackgroundColor Yellow
      Write-Host "   before: subscription $($e.subscriptionId), prefix $($e.prefix)      now: subscription $($script:Sub), prefix $($script:PrefixValue)" -ForegroundColor Yellow
      Write-Host "   Continuing creates a SECOND, separate set of resources. The earlier run may have left behind (subscription $($e.subscriptionId)):" -ForegroundColor Yellow
      Write-Host "     - resource groups rg-$($e.prefix) and $(@($e.environments | ForEach-Object { "rg-$($e.prefix)-$_" }) -join ', ') (locked ones carry the lock 'tfmcp-do-not-delete')" -ForegroundColor Yellow
      Write-Host "     - custom roles 'Azure Terraform MCP Plan ($($e.prefix))', '... Apply ($($e.prefix))', '... Apply protected ($($e.prefix))', '... State seed ($($e.prefix))'" -ForegroundColor Yellow
      Write-Host "     - Entra app registrations $($e.prefix)-api, $($e.prefix)-connector, $($e.prefix)-approval" -ForegroundColor Yellow
      Write-Host "   Remove them with:  Install.cmd -Uninstall -Prefix $($e.prefix) -SubscriptionId $($e.subscriptionId)   (it prints the commands for what it does not delete itself)" -ForegroundColor Yellow
      Write-Host "   Or continue the earlier run instead: start the installer again and answer Y to 'Continue the previous run with the same answers?'" -ForegroundColor Yellow
      if (-not $Unattended -and -not $PreflightOnly -and -not (Read-YesNo "Create a second, separate installation with prefix '$($script:PrefixValue)'?" $false)) {
        Stop-Install 'Stopped: the answers differ from the previous unfinished run.' "Start the installer again and continue the previous run (prefix $($e.prefix)), or uninstall it first: Install.cmd -Uninstall -Prefix $($e.prefix) -SubscriptionId $($e.subscriptionId)"
      }
      $script:Resuming = $false; $script:State.done = @{ 'Prerequisites' = (Get-Date).ToString('s') }; $script:State.data = @{}      # nothing of the other installation is reused
    } elseif ($e -and -not $Uninstall -and $e.location -and $e.location -ne $script:LocationValue) {
      Write-Warning "The previous unfinished run used region $($e.location); resource groups that already exist stay there and Azure refuses to re-create them in $($script:LocationValue)."
      if ($Unattended -or (Read-YesNo "Keep the earlier region $($e.location)? (recommended)" $true)) { $script:LocationValue = $e.location }
    }
    if (-not $PreflightOnly -and -not $Uninstall) {
      # no secrets here: only what is needed to continue this run
      $script:State.data.answers = @{ subscriptionId = $script:Sub; prefix = $script:PrefixValue; location = $script:LocationValue; environments = @($script:Envs)
        enableApply = $script:Apply; enableDestroy = $script:Destroy; secondApproverUpn = $script:Approver2; requireSecondApprover = $script:TwoPerson; ppEnvironment = $(if ($script:PpEnv) { $script:PpEnv.url }) }
    }
    Write-Host "   subscription $($script:Sub) | prefix $($script:PrefixValue) | region $($script:LocationValue) | environments $($script:Envs -join ', ')" -ForegroundColor Gray
    Write-Host "   apply=$($script:Apply) destroy=$($script:Destroy) | Power Platform environment: $(if ($script:PpEnv) { $script:PpEnv.name } else { '(none)' })" -ForegroundColor Gray
  }
  $prefixV = $script:PrefixValue; $rg = "rg-$prefixV"
  $summary.subscriptionId = $script:Sub; $summary.prefix = $prefixV; $summary.location = $script:LocationValue; $summary.environments = $script:Envs

  # ============================================================================================= uninstall
  if ($Uninstall) {
    Write-Banner 5 'Uninstall'
    & (Join-Path $Root 'Deploy-AzureTerraformMcp.ps1') -SubscriptionId $script:Sub -Prefix $prefixV -Destroy
    if ($RemoveGroups) {
      foreach ($g in $groupNames.Values) {
        $id = Invoke-Cli az ad group list --display-name $g --query '[0].id' -o tsv
        if ($id) { Invoke-Cli az ad group delete --group $id | Out-Null; Write-Host "   deleted group $g" -ForegroundColor DarkGray }
      }
    }
    Write-Host @"

 Removed: resource group $rg (server, state, logs) and the three app registrations.
 NOT removed (delete deliberately if you want them gone):
   - workload resource groups, their locks, policy assignments and the custom role definitions
   - the Power Platform solution "Azure Terraform MCP" (connector, agent): delete it in make.powerapps.com > Solutions
   $(if (-not $RemoveGroups) { '- the Entra groups (re-run with -Uninstall -RemoveGroups)' })
"@
    $script:NextStep = 'Uninstall finished. Nothing else to do; install again any time with Install.cmd.'
    $summary.result = 'uninstalled'; $script:State = @{ status = 'new'; done = @{}; data = @{} }; Save-State
    $exitCode = 0
    return
  }

  # ============================================================================================= 3 preflight
  Invoke-Step 3 -Always {
    $scope = "/subscriptions/$($script:Sub)"
    Write-Wait 'checking your Azure and Entra ID permissions'
    $roles = @((Invoke-Cli az role assignment list --assignee $script:Me.id --scope $scope --include-inherited --include-groups --query '[].roleDefinitionName' -o tsv) -split "`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    if ($roles -contains 'Owner') { Add-Check 'Subscription role' 'PASS' 'Owner' }
    elseif (($roles -contains 'Contributor') -and ($roles -contains 'User Access Administrator')) { Add-Check 'Subscription role' 'WARN' 'Contributor + User Access Administrator' 'Enough for roles and locks; the deny-delete policy also needs Resource Policy Contributor.' }
    else { Add-Check 'Subscription role' 'FAIL' "found: $(if ($roles) { $roles -join ', ' } else { 'none' })" "Ask an Owner to run: az role assignment create --assignee $($script:Me.upn) --role Owner --scope $scope" }

    $dirRoles = @((Invoke-Cli az rest --method GET --url 'https://graph.microsoft.com/v1.0/me/memberOf/microsoft.graph.directoryRole?$select=displayName' --query 'value[].displayName' -o tsv) -split "`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    $policy = Invoke-Cli az rest --method GET --url 'https://graph.microsoft.com/v1.0/policies/authorizationPolicy' --query '{apps:defaultUserRolePermissions.allowedToCreateApps, groups:defaultUserRolePermissions.allowedToCreateSecurityGroups}' -o json | ConvertFrom-Json
    $appAdmin = @($dirRoles | Where-Object { $_ -in 'Global Administrator', 'Application Administrator', 'Cloud Application Administrator' }).Count -gt 0
    if ($appAdmin -or $policy.apps) { Add-Check 'Entra: create app registrations' 'PASS' $(if ($appAdmin) { $dirRoles -join ', ' } else { 'allowed for all users' }) }
    else { Add-Check 'Entra: create app registrations' 'FAIL' 'no admin role and users may not register apps' 'Get the Application Administrator role (Entra ID > Roles and administrators), then re-run.' }
    if ($dirRoles -contains 'Global Administrator' -or $dirRoles -contains 'Privileged Role Administrator') { Add-Check 'Entra: admin consent' 'PASS' 'can grant tenant-wide consent' }
    else { Add-Check 'Entra: admin consent' 'WARN' 'you probably cannot grant admin consent' 'After the install a Global Administrator opens Entra ID > App registrations > <prefix>-connector > API permissions > Grant admin consent.' }
    $groupAdmin = @($dirRoles | Where-Object { $_ -in 'Global Administrator', 'Groups Administrator', 'User Administrator' }).Count -gt 0
    $byoGroups = $RequesterGroupId -and $ApproverGroupId -and $AdminGroupId
    if ($byoGroups) { Add-Check 'Entra: groups' 'PASS' 'using the group ids you passed' }
    elseif ($groupAdmin -or $policy.groups) { Add-Check 'Entra: create security groups' 'PASS' '' }
    else { Add-Check 'Entra: create security groups' 'FAIL' 'not allowed' 'Get the Groups Administrator role, or create four groups yourself and pass -RequesterGroupId -ApproverGroupId -ViewerGroupId -AdminGroupId.' }

    Write-Wait 'checking resource providers, the region and resource names'
    foreach ($ns in 'Microsoft.App', 'Microsoft.ContainerRegistry', 'Microsoft.Storage', 'Microsoft.OperationalInsights') {
      $st = Invoke-Cli az provider show -n $ns --query registrationState -o tsv
      if ($st -eq 'Registered') { Add-Check "Provider $ns" 'PASS' '' } else { Add-Check "Provider $ns" 'WARN' "state: $st" 'The deployment registers it; the first run may take a few minutes longer.' }
    }
    $regions = @((Invoke-Cli az provider show -n Microsoft.App --query "resourceTypes[?resourceType=='managedEnvironments'].locations | [0]" -o tsv) -split "`n" | ForEach-Object { ($_ -replace '\s', '').ToLower() })
    if ($regions -contains $script:LocationValue.ToLower()) { Add-Check 'Container Apps available in region' 'PASS' $script:LocationValue }
    else { Add-Check 'Container Apps available in region' 'FAIL' $script:LocationValue "Choose another region, for example: $(($regions | Select-Object -First 6) -join ', ')" }

    # The deployment needs the container app commands: LOAD them now (az containerapp env create -h: this reads every
    # installed extension, without network), not after the groups and roles were created. The scripts use their own
    # extensions folder, so a broken %USERPROFILE%\.azure\cliextensions cannot stop the run.
    $cliVersion = ''; try { $cliVersion = "$((Invoke-Cli az version -o json | ConvertFrom-Json).'azure-cli')" } catch { }
    $cliOld = $cliVersion -match '^(\d+)\.(\d+)' -and ([int]$Matches[1] -lt 2 -or ([int]$Matches[1] -eq 2 -and [int]$Matches[2] -lt 60))
    $extDir = $env:AZURE_EXTENSION_DIR
    if ($cliOld) { Add-Check 'Azure CLI extensions' 'FAIL' "Azure CLI $cliVersion is older than 2.60" 'Run: winget upgrade Microsoft.AzureCLI   (or: az upgrade). Open a NEW terminal and run the installer again.' }
    else {
      Write-Wait 'loading the Azure CLI container app commands'
      $ready = Get-ContainerAppReadiness
      if ($ready.ok) { Add-Check 'Azure CLI extensions' 'PASS' "Azure CLI $cliVersion; container app commands load$(if ($ready.repaired) { ' (the private extensions folder was unreadable and has been emptied)' }); extensions folder: $extDir" }
      elseif ($ready.missing) {
        Write-Wait 'this Azure CLI has no built-in container app commands: checking that the containerapp extension can be downloaded'
        try {
          $n = Invoke-Cli az extension list-available --query "[?name=='containerapp'] | length(@)" -o tsv
          if ("$n" -match '^[1-9]') { Add-Check 'Azure CLI extensions' 'PASS' "Azure CLI $cliVersion; the containerapp extension is not installed yet and can be downloaded" "It is installed into $extDir in the deployment step." }
          else { Add-Check 'Azure CLI extensions' 'FAIL' 'the extension index does not offer containerapp for this Azure CLI' 'Run: winget upgrade Microsoft.AzureCLI   (2.84 has the container app commands built in), open a NEW terminal, run the installer again.' }
        } catch {
          Add-Check 'Azure CLI extensions' 'FAIL' "containerapp is not installed and the extension index cannot be read: $(Get-Reason ("$_" -replace '^[^\n]*\n', ''))" 'Easiest: winget upgrade Microsoft.AzureCLI (2.84 has the container app commands built in). Otherwise: proxy / TLS inspection (set HTTPS_PROXY and REQUESTS_CA_BUNDLE=<company root certificate .pem>), or the firewall blocks azcliprod.blob.core.windows.net.'
        }
      } else {
        $permission = $ready.problem -match '(?i)PermissionError|\[Errno 13\]|Access is denied'
        Add-Check 'Azure CLI extensions' 'FAIL' "the Azure CLI cannot load its commands: $(Get-Reason ($ready.problem -replace '^[^\n]*\n', ''))" $(if ($permission) {
            "The CLI cannot read its extensions folder $extDir and it could not be emptied automatically. Close ALL other az / PowerShell windows, pause OneDrive sync and virus-scanner locks for that folder, then run:  takeown /f `"$extDir`" /r /d y   and   icacls `"$extDir`" /grant `"`${env:USERNAME}:(OI)(CI)F`" /t   and   Remove-Item -Recurse -Force `"$extDir`"   - then run the installer again."
          } else { 'Run: winget upgrade Microsoft.AzureCLI   (or: az upgrade), open a NEW terminal, run the installer again. Details: az containerapp env create -h --debug' })
      }
    }

    $sub6 = $script:Sub.Replace('-', '').Substring(0, 6).ToLower()
    $sa = "st$prefixV$sub6"; if ($sa.Length -gt 24) { $sa = $sa.Substring(0, 24) }
    $acr = "acr$prefixV$sub6"
    foreach ($c in @(@{ kind = 'Storage account'; name = $sa; mine = { Test-Cli az storage account show -g $rg -n $sa }; check = { Invoke-Cli az storage account check-name --name $sa --query nameAvailable -o tsv } },
                     @{ kind = 'Container registry'; name = $acr; mine = { Test-Cli az acr show -g $rg -n $acr }; check = { Invoke-Cli az acr check-name --name $acr --query nameAvailable -o tsv } })) {
      if (& $c.mine) { Add-Check "$($c.kind) name" 'PASS' "$($c.name) (exists in $rg - upgrade)" }
      elseif ((& $c.check) -eq 'true') { Add-Check "$($c.kind) name" 'PASS' "$($c.name) is available" }
      else { Add-Check "$($c.kind) name" 'FAIL' "$($c.name) is taken by someone else" 'Choose a different -Prefix.' }
    }
    if (-not $script:HasPac) { Add-Check 'Power Platform CLI' 'WARN' 'pac not available' 'The connector will not be created automatically; follow out/agent-setup.md.' }
    elseif (-not $script:PpEnv) { Add-Check 'Power Platform environment' 'WARN' 'none selected' 'Run "pac auth create", then re-run; or create the connector by hand (out/agent-setup.md).' }
    else {
      Add-Check 'Power Platform environment' 'PASS' "$($script:PpEnv.name) ($($script:PpEnv.url))"
      $byHand = 'Check Power Platform admin center > Policies > Data policies: custom connectors to https://*.azurecontainerapps.io must be allowed (Custom connectors tab).'
      if (Connect-PpAdmin) {
        $seconds = Get-Timeout 'PP' 60
        Write-Wait "reading the data (DLP) policies with the Power Platform admin module (up to $seconds seconds)"
        try {
          $dlp = @(Invoke-PpAdminCommand 'reading the data policies' @'
param($EnvironmentId)
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; $ConfirmPreference = 'None'
@((Get-DlpPolicy).value | Where-Object { $_.environmentType -eq 'AllEnvironments' -or @($_.environments.name) -contains $EnvironmentId } | ForEach-Object { "$($_.displayName)" })
'@ @{ EnvironmentId = $script:PpEnv.id } $seconds)
          if ($dlp) { Add-Check 'DLP policies' 'WARN' "$($dlp.Count) policy(ies) apply: $($dlp -join ', ')" $byHand }
          else { Add-Check 'DLP policies' 'PASS' 'no data policy applies to this environment' }
        } catch {
          $why = if ("$_" -like 'timed out*') { 'timed out - check Data policies by hand' } else { "could not be read ($(Get-Reason $_))" }
          Add-Check 'DLP policies' 'WARN' $why $byHand
        }
      } else {
        $why = if ($script:PpAdmin.reason -like 'timed out*') { 'timed out - check Data policies by hand' } else { "not checked ($($script:PpAdmin.reason))" }
        Add-Check 'DLP policies' 'WARN' $why $byHand
      }
    }
    $script:ConnAuth = Get-Setting 'connectorAuth' $ConnectorAuth 'dynamic'
    if ($script:ConnAuth -eq 'dynamic') { Add-Check 'Copilot Studio sign-in mode' 'WARN' 'Dynamic discovery (paste only the server URL)' 'Your Copilot Studio MCP wizard must offer OAuth 2.0 > Dynamic discovery; some tenants do not have it yet. If yours does not, use the FALLBACK section of out/copilot-studio-wizard-values.md (Manual) - no reinstall needed.' }
    else { Add-Check 'Copilot Studio sign-in mode' 'INFO' 'Manual (paste values and client secret)' '' }
    Add-Check 'Licences' 'INFO' 'each user of the agent needs Copilot Studio access (tenant licence or user licence / message capacity); this cannot be checked from here' ''
    $failed = @($script:Checks | Where-Object { $_.result -eq 'FAIL' })
    $summary.preflight = $script:Checks
    Write-Host ("   => {0} passed, {1} warnings, {2} failed" -f @($script:Checks | Where-Object result -eq 'PASS').Count, @($script:Checks | Where-Object result -eq 'WARN').Count, $failed.Count) -ForegroundColor $(if ($failed) { 'Red' } else { 'Green' })
    if ($failed) {
      Write-FixList $failed
      $script:NextStep = "Fix the $($failed.Count) item(s) listed under FIX THESE AND RE-RUN, then run the installer again."
      if (-not $PreflightOnly) { throw "$($failed.Count) preflight check(s) failed: $(($failed.name) -join '; '). Nothing has been changed yet." }
    }
  }
  if ($PreflightOnly) {
    if ($WhatIf) {
      Write-Host @"

 WHAT WOULD HAPPEN (nothing was changed):
   1. Entra groups: $(($groupNames.Values) -join ', ') - created if missing; you are added to Admins and Requesters.
   2. Azure: resource group $rg in $($script:LocationValue) with two container apps, two managed identities, storage, registry,
      logs; one resource group per environment ($($script:Envs -join ', ')); custom roles; locks; three app registrations.
   3. Power Platform: solution "Azure Terraform MCP" + custom connector in $(if ($script:PpEnv) { $script:PpEnv.name } else { '(skipped: no environment)' }).
   4. Smoke test and summary files in out/.
"@
    }
    $summary.result = if (@($script:Checks | Where-Object result -eq 'FAIL')) { 'preflight-failed' } else { 'preflight-ok' }
    $script:State.status = $(if ($script:PreviousStatus -eq 'failed') { 'failed' } else { 'new' }); Save-State      # a check-only run does not forget an unfinished install
    $exitCode = if ($summary.result -eq 'preflight-ok') { 0 } else { 2 }
    if ($exitCode -eq 0) { $script:NextStep = 'Preflight passed. Start the installer again without -PreflightOnly / -WhatIf to install.' }
    return
  }

  # ============================================================================================= 4 groups
  Invoke-Step 4 {
    function Resolve-Group([string] $Key, [string] $GivenId) {
      if ($GivenId) { return $GivenId }
      $name = $groupNames[$Key]
      $id = Invoke-Cli az ad group list --display-name $name --query '[0].id' -o tsv
      if ($id) { Write-Host "   group '$name' exists" -ForegroundColor DarkGray }
      else {
        $id = Invoke-Cli az ad group create --display-name $name --mail-nickname (($name -replace '[^A-Za-z0-9]', '')) --description "Azure Terraform MCP role: $Key" --query id -o tsv
        Write-Host "   created group '$name'" -ForegroundColor Green
        $script:State.data["createdGroup:$Key"] = $id
      }
      $id
    }
    function Add-Member([string] $GroupId, [string] $MemberId, [string] $What) {
      if ((Invoke-Cli az ad group member check --group $GroupId --member-id $MemberId --query value -o tsv) -ne 'true') {
        Invoke-Cli az ad group member add --group $GroupId --member-id $MemberId | Out-Null
        Write-Host "   added $What" -ForegroundColor Green
      }
    }
    $g = @{ viewers = Resolve-Group 'viewers' $ViewerGroupId; requesters = Resolve-Group 'requesters' $RequesterGroupId
            approvers = Resolve-Group 'approvers' $ApproverGroupId; admins = Resolve-Group 'admins' $AdminGroupId }
    if (-not $AdminGroupId) { Add-Member $g.admins $script:Me.id "$($script:Me.upn) to Admins" }
    if (-not $RequesterGroupId) { Add-Member $g.requesters $script:Me.id "$($script:Me.upn) to Requesters" }
    if ($script:Approver2) {
      $other = Invoke-Cli az ad user show --id $script:Approver2 --query id -o tsv
      Add-Member $g.approvers $other "$($script:Approver2) to Approvers"
    } elseif ($script:TwoPerson) { Write-Warning "No second approver yet: add at least one OTHER person to '$($groupNames.approvers)' or nobody can approve production changes (two-person rule)." }
    else { Write-Host "   Approval: each requester approves their own plan with one click on the approval page (two-person rule: -RequireSecondApprover)." -ForegroundColor DarkGray }
    $script:State.data.groups = $g
  }
  $groups = $script:State.data.groups
  $summary.groups = $groups

  # ============================================================================================= 5 deploy
  Invoke-Step 5 -Always {
    $deploy = @{
      SubscriptionId = $script:Sub; Prefix = $prefixV; Location = $script:LocationValue; Environments = $script:Envs
      AllowedLocations = (Get-Setting 'allowedLocations' $null $script:LocationValue)
      RequesterGroupId = $groups.requesters; ApproverGroupId = $groups.approvers; ViewerGroupId = $groups.viewers; AdminGroupId = $groups.admins
      SkipPacConnector = $true; ConnectorAuth = $script:ConnAuth
    }
    $extra = Get-Setting 'extraRedirectUris' $ExtraRedirectUris $null; if ($extra) { $deploy.ExtraRedirectUris = $extra }
    $policy = Get-Setting 'redirectPolicy' $RedirectPolicy 'power-platform'
    if ($policy -notin 'power-platform', 'exact') { Stop-Install "redirectPolicy must be 'power-platform' or 'exact' (found '$policy')." }
    $deploy.RedirectPolicy = $policy
    if ($script:TwoPerson) { $deploy.RequireSecondApprover = $true }
    if (Get-Setting 'allowClientsWithoutPkce' $AllowClientsWithoutPkce $false) { $deploy.AllowClientsWithoutPkce = $true }
    if ($RotateFacadeKey) { $deploy.RotateFacadeKey = $true }
    if ($RotateConnectorSecret) { $deploy.RotateConnectorSecret = $true }
    if ($script:Apply) { $deploy.EnableApply = $true }
    if ($script:Destroy) { $deploy.EnableDestroy = $true }
    foreach ($pair in @(@('lockEnvironments', 'LockEnvironments'), @('monthlyBudgetUsd', 'MonthlyBudgetUsd'), @('alertEmail', 'AlertEmail'))) {
      $v = Get-Setting $pair[0] $null $null; if ($v) { $deploy[$pair[1]] = $v }
    }
    foreach ($pair in @(@('enableScheduledJobs', 'EnableScheduledJobs'), @('enableMonitoring', 'EnableMonitoring'), @('privateNetworking', 'PrivateNetworking'),
                        @('enableDenyDeletePolicy', 'EnableDenyDeletePolicy'), @('allowAzureCliClient', 'AllowAzureCliClient'))) {
      if (Get-Setting $pair[0] $null $false) { $deploy[$pair[1]] = $true }
    }
    Write-Wait 'starting the Azure deployment - typically 10 to 20 minutes; every step prints a line'
    & (Join-Path $Root 'Deploy-AzureTerraformMcp.ps1') @deploy
    $script:State.data.mcpUrl = "https://$(Invoke-Cli az containerapp show -g $rg -n "ca-$prefixV" --query properties.configuration.ingress.fqdn -o tsv)/mcp"
    $script:State.data.approvalUrl = "https://$(Invoke-Cli az containerapp show -g $rg -n "ca-$prefixV-approval" --query properties.configuration.ingress.fqdn -o tsv)/"
  }
  $summary.mcpUrl = $script:State.data.mcpUrl; $summary.approvalUrl = $script:State.data.approvalUrl; $summary.connectorAuth = $script:ConnAuth

  # ============================================================================================= 6 Power Platform
  $ppResult = [ordered]@{ connector = 'not attempted'; solution = 'not attempted'; sharing = 'manual'; agent = 'manual' }
  Invoke-Step 6 -Always {
    if (-not $script:PpEnv) { Write-Host '   skipped (no Power Platform environment). See out/agent-setup.md.' -ForegroundColor Yellow; return }
    $envUrl = $script:PpEnv.url; $solution = 'AzureTerraformMcp'
    $swagger = Join-Path $outDir 'terraform-mcp.swagger.json'; $props = Join-Path $outDir 'apiProperties.json'
    try {   # (a) publisher + solution through the Dataverse Web API, so the connector can travel between environments
      $api = "$envUrl/api/data/v9.2"
      $pubId = Invoke-Cli az rest --method GET --url "$api/publishers?`$select=publisherid&`$filter=uniquename eq 'aztfmcp'" --resource $envUrl --query 'value[0].publisherid' -o tsv
      if (-not $pubId) {
        $body = Join-Path $outDir 'tmp-publisher.json'
        @{ uniquename = 'aztfmcp'; friendlyname = 'Azure Terraform MCP'; customizationprefix = 'aztf'; customizationoptionvalueprefix = 72700 } | ConvertTo-Json | Set-Content $body
        Invoke-Cli az rest --method POST --url "$api/publishers" --resource $envUrl --headers 'Content-Type=application/json' --body "@$body" | Out-Null
        Remove-Item $body -Force
        $pubId = Invoke-Cli az rest --method GET --url "$api/publishers?`$select=publisherid&`$filter=uniquename eq 'aztfmcp'" --resource $envUrl --query 'value[0].publisherid' -o tsv
      }
      $solId = Invoke-Cli az rest --method GET --url "$api/solutions?`$select=solutionid&`$filter=uniquename eq '$solution'" --resource $envUrl --query 'value[0].solutionid' -o tsv
      if (-not $solId) {
        $body = Join-Path $outDir 'tmp-solution.json'
        @{ uniquename = $solution; friendlyname = 'Azure Terraform MCP'; version = '2.2.0.0'; 'publisherid@odata.bind' = "/publishers($pubId)" } | ConvertTo-Json | Set-Content $body
        Invoke-Cli az rest --method POST --url "$api/solutions" --resource $envUrl --headers 'Content-Type=application/json' --body "@$body" | Out-Null
        Remove-Item $body -Force
      }
      $ppResult.solution = "ok ($solution)"
    } catch { $ppResult.solution = "failed: $(Get-Reason $_)"; Write-Warning "Solution not created ($($ppResult.solution)). The connector is created outside a solution." }
    try {   # (b) custom connector
      $existing = $null
      try { $existing = @(Invoke-Cli pac connector list --environment $envUrl --json | ConvertFrom-Json) | Where-Object { ($_.DisplayName ?? $_.Name) -eq 'Azure Terraform MCP' } | Select-Object -First 1 } catch { }
      if ($existing) {
        Invoke-Cli pac connector update --connector-id ($existing.ConnectorId ?? $existing.Id) --api-definition-file $swagger --api-properties-file $props --environment $envUrl | Out-Null
        $ppResult.connector = 'updated'
      } else {
        $extra = if ($ppResult.solution -like 'ok*') { @('--solution-unique-name', $solution) } else { @() }
        Invoke-Cli pac connector create --api-definition-file $swagger --api-properties-file $props --environment $envUrl @extra | Out-Null
        $ppResult.connector = 'created'
      }
    } catch { $ppResult.connector = "failed: $(Get-Reason $_)"; Write-Warning "Connector not created automatically. Follow out/agent-setup.md (2 minutes)." }
    if ($ppResult.connector -in 'created', 'updated' -and ($pp.Count -eq 0 -or $pp.shareWithGroups -ne $false)) {
      if (Connect-PpAdmin) {
        $seconds = Get-Timeout 'PP' 60
        Write-Wait "sharing the connector with the groups through the Power Platform admin module (up to $seconds seconds)"
        try {   # (c) share the connector with the requester and viewer groups
          $conn = @(Invoke-Cli pac connector list --environment $envUrl --json | ConvertFrom-Json) | Where-Object { ($_.DisplayName ?? $_.Name) -eq 'Azure Terraform MCP' } | Select-Object -First 1
          Invoke-PpAdminCommand 'sharing the connector' @'
param($Connector, $EnvironmentId, $GroupIds)
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; $ConfirmPreference = 'None'
foreach ($g in $GroupIds) { Set-AdminPowerAppConnectorRoleAssignment -ConnectorName $Connector -EnvironmentName $EnvironmentId -PrincipalType Group -PrincipalObjectId $g -RoleName CanView | Out-Null }
'@ @{ Connector = ($conn.Name ?? $conn.ConnectorId); EnvironmentId = $script:PpEnv.id; GroupIds = @($groups.requesters, $groups.viewers, $groups.admins) } $seconds | Out-Null
          $ppResult.sharing = 'connector shared with requesters, viewers, admins (CanView)'
        } catch { $ppResult.sharing = "manual (sharing failed: $(Get-Reason $_))" }
      } else { $ppResult.sharing = "manual ($($script:PpAdmin.reason)) - share the connector in the maker portal" }
    }
    $template = Get-Setting 'agentTemplateFile' $AgentTemplateFile $pp.agentTemplateFile
    if ($template -and $ppResult.connector -in 'created', 'updated') {
      try {   # (d) agent from YOUR exported template (pac copilot extract-template); there is no supported way to generate one from scratch
        $extra = if ($ppResult.solution -like 'ok*') { @('--solution', $solution) } else { @() }
        Invoke-Cli pac copilot create --schemaName 'aztf_azurePlatformAssistant' --templateFileName $template --displayName 'Azure Platform Assistant' --environment $envUrl @extra | Out-Null
        $ppResult.agent = 'created from template (open it once in Copilot Studio to check the tool connection, then publish)'
      } catch { $ppResult.agent = "manual (pac copilot create failed: $(Get-Reason $_))" }
    }
    Write-Host "   solution: $($ppResult.solution) | connector: $($ppResult.connector) | sharing: $($ppResult.sharing) | agent: $($ppResult.agent)" -ForegroundColor Gray
  }
  $summary.powerPlatform = $ppResult

  # ============================================================================================= 7 smoke test
  $smoke = 'skipped'
  Invoke-Step 7 -Always {
    if ($SkipSmokeTest -or (Get-Setting 'skipSmokeTest' $null $false)) { Write-Host '   skipped on request' -ForegroundColor Yellow; return }
    $cliAllowed = [bool](Get-Setting 'allowAzureCliClient' $null $false)
    $args2 = @{ SubscriptionId = $script:Sub; Prefix = $prefixV }
    if (-not $cliAllowed) { $args2.AnonymousOnly = $true; Write-Host '   anonymous checks only (the server accepts the connector app only; set allowAzureCliClient for the full test)' -ForegroundColor DarkGray }
    # The installation is complete at this point: a smoke test that cannot run is reported as FAIL, it never stops the
    # installer before the summary and the setup guides are written.
    try {
      $global:LASTEXITCODE = 0
      & (Join-Path $Root 'Test-TerraformMcp.ps1') @args2
      $script:SmokeResult = if ($LASTEXITCODE -eq 0) { 'PASS' } else { 'FAIL' }
    } catch {
      Write-Warning "The smoke test could not run: $(Get-Reason $_)"
      $script:SmokeResult = 'FAIL'
    }
  }
  if ($script:SmokeResult) { $smoke = $script:SmokeResult }
  $summary.smokeTest = $smoke

  # ============================================================================================= 8 summary
  Invoke-Step 8 -Always {
    $mcp = $summary.mcpUrl; $approval = $summary.approvalUrl
    $dynamic = $script:ConnAuth -eq 'dynamic'
    @"
# Finish the agent in Copilot Studio

$(if ($dynamic) { @"
## Recommended: Dynamic discovery (about one minute, nothing to paste but the URL)
1. Copilot Studio > Create > New agent > name it **Azure Platform Assistant**.
2. Tools > Add a tool > New tool > **Model Context Protocol**.
3. Server URL: **$mcp**  -  Authentication: **OAuth 2.0 > Dynamic discovery**  -  Create.
4. Create new connection > sign in.  Add to agent.
5. Instructions: paste ``agent-instructions.md``.  Publish.
6. Share the agent with "$($groupNames.requesters)" and "$($groupNames.viewers)" (Share > add the security groups).

Upgrading from v2.3.5 or older, where "Create" failed with "RegisterDynamicClientAsync failed ... invalid_redirect_uri":
delete the half-created tool (Tools > ... > Delete) and its connection (Power Apps > Connections), then do steps 2-4 again.
If that error still appears, the refused redirect URI is the first thing in the error text; it is also in the server log
(search for oauth_rejected). Re-run the installer with -ExtraRedirectUris followed by that URI.

If the sign-in fails with "Invalid client secret" (AADSTS7000215) or an expired secret (AADSTS7000222): run Install.cmd
again (same answers). Every run checks the connector secret against Entra ID, replaces it when Entra ID rejects it and
hands the new one to the server - look for the line "connector client secret ..." in step 3 and "the running server holds
a connector client secret that Entra ID accepts" in step 7. Then sign in again in Copilot Studio (retry "Create new
connection"; an existing connection keeps working).

If Copilot Studio reports an authentication problem that does not explain itself: try once more, then run
``pwsh ./Get-TerraformMcpAuthLog.ps1 -SubscriptionId $($script:Sub) -Prefix $prefixV`` in the installer folder and send
the output (also saved under ``out/``). It shows every sign-in step the server saw and why one was refused.

If the wizard has no "Dynamic discovery" option or it fails: use the FALLBACK section of
``out/copilot-studio-wizard-values.md`` (OAuth 2.0 > Manual), or the pre-built connector below.
"@ } else { "## Sign-in mode: Manual`nUse the paste-ready values in ``out/copilot-studio-wizard-values.md`` (OAuth 2.0 > Manual), or the pre-built connector below." })

## Alternative: the pre-built custom connector (solution "Azure Terraform MCP")
What the installer did in Power Platform: solution **$($ppResult.solution)**, connector **$($ppResult.connector)**, sharing **$($ppResult.sharing)**, agent **$($ppResult.agent)**.
The connector uses the manual OAuth settings. To use it: make.powerapps.com > Solutions > **Azure Terraform MCP** > the connector >
Edit > **Security** > paste the client secret from ``out/connector-client-secret.txt`` > Update connector; then in the agent:
Tools > Add a tool > search **Azure Terraform MCP** > Add (end user authentication).
$(if ($dynamic) { 'With Dynamic discovery working you do not need this connector.' })

## What only a human can do (Microsoft requires it)
* Each user signs in to the connection once, on first use of the agent.
* A Global Administrator grants admin consent if the installer could not (preflight said so).
* Licensing: users need access to Copilot Studio agents in this environment.
"@ | Set-Content (Join-Path $outDir 'agent-setup.md') -Encoding utf8
    @"
# Azure Platform Assistant - what you do now

You can now ask for Azure infrastructure in chat.

1. Open the agent **Azure Platform Assistant** (Teams or the link your admin sends) and sign in when asked - once.
2. Ask, for example: *"What can you build?"* or *"Plan a storage account called team-data in dev."*
3. Read the plan the assistant shows: what will be created, the risk and the estimated monthly cost.
4. Nothing is created from the chat alone. Ask the assistant to request approval; it gives you a link.
$(if ($script:TwoPerson) { "   - dev/test: open the link, sign in again, approve your own plan.`n   - prod: send the link to an approver. A second person must approve." } else { "   Open the link, sign in again and click Approve. (The approval is deliberately not a chat message: it is one click`n   on a separate page after a fresh sign-in.)" })
5. Back in the chat say "apply". The assistant reports the names and addresses of what was built.

Approvers: $approval
You only see your own deployments. Temporary things: say "for 8 hours" and it removes itself.
Questions: your platform team.
"@ | Set-Content (Join-Path $outDir 'what-users-do-now.md') -Encoding utf8
    $summary.result = 'succeeded'; $summary.finishedAt = (Get-Date).ToString('s')
    $warn = @($script:Checks | Where-Object result -eq 'WARN')
    @"
# Install summary - Azure Terraform MCP $($summary.version)

| | |
|---|---|
| Result | **$($summary.result)** ($($summary.finishedAt)) |
| Subscription / prefix / region | $($script:Sub) / $prefixV / $($script:LocationValue) |
| Environments | $($script:Envs -join ', ') (apply: $($script:Apply), destroy: $($script:Destroy)) |
| Approval | $(if ($script:TwoPerson) { 'prod: a second person (approver) must click Approve on the approval page; other environments: the requester' } else { 'the requester clicks Approve on the approval page (fresh sign-in, never in chat); no second person required' }) |
| MCP endpoint | $mcp (Copilot Studio sign-in mode: $($script:ConnAuth)) |
| Approval page | $approval |
| Groups | $(($groupNames.Values) -join '; ') |
| Power Platform | solution: $($ppResult.solution); connector: $($ppResult.connector); sharing: $($ppResult.sharing); agent: $($ppResult.agent) |
| Smoke test | $smoke |
| Preflight | $(@($script:Checks | Where-Object result -eq 'PASS').Count) passed, $($warn.Count) warnings |

## Still to do
$(if ($warn) { ($warn | ForEach-Object { "* $($_.name): $($_.fix)" }) -join "`n" } else { '* nothing from preflight' })
* Finish the agent: ``out/agent-setup.md``. Send users: ``out/what-users-do-now.md``.
* Put a Conditional Access policy (MFA, sign-in every time) on the app registration ``$prefixV-approval``.

Log: $transcript
"@ | Set-Content (Join-Path $outDir 'install-summary.md') -Encoding utf8
    $summary | ConvertTo-Json -Depth 8 | Set-Content (Join-Path $outDir 'install-summary.json') -Encoding utf8
    Write-Host ''
    Write-Host ' INSTALLED ' -ForegroundColor Black -BackgroundColor Green
    Write-Host "   MCP endpoint  : $mcp"
    Write-Host "   Approval page : $approval"
    Write-Host "   Power Platform: connector $($ppResult.connector); agent $($ppResult.agent)"
    Write-Host "   Smoke test    : $smoke"
    Write-Host '   Next          : out/agent-setup.md (finish the agent), out/what-users-do-now.md (send to users)' -ForegroundColor Cyan
  }
  $script:State.status = 'succeeded'; Save-State
  $exitCode = if ($smoke -eq 'FAIL') { 3 } else { 0 }
  $script:NextStep = if ($smoke -eq 'FAIL') { 'Installed, but the smoke test failed: read its output above, then run ./Test-TerraformMcp.ps1 again.' } else { 'Open out/agent-setup.md and finish the agent in Copilot Studio (about one minute).' }
}
catch {
  $summary.error = "$_"
  Write-Host ''
  Write-Host ' INSTALL STOPPED ' -ForegroundColor White -BackgroundColor Red
  # the WHOLE reason (what the failed command printed), not only its first line; the transcript records the same text
  foreach ($line in ((Format-CliError "$_" 30) -split "`n")) { Write-Host " $line" -ForegroundColor Red }
  if (-not $script:NextStep) { $script:NextStep = 'Fix the problem shown above and run the installer again (finished steps are skipped).' }
  Save-State
  $exitCode = 1
}
finally {
  if ($summary.result -ne 'succeeded') { try { $summary | ConvertTo-Json -Depth 8 | Set-Content (Join-Path $outDir 'install-summary.json') -Encoding utf8 } catch { } }
  # the last line of every run: what to do next and where the log is
  Write-Host ''
  Write-Host " NEXT: $($script:NextStep ?? 'See the messages above.')  LOG: $transcript" -ForegroundColor $(if ($exitCode -eq 0) { 'Green' } else { 'Yellow' })
  try { Stop-Transcript | Out-Null } catch { }
  exit $exitCode      # inside finally on purpose: the early "return"s above must still set the exit code
}
