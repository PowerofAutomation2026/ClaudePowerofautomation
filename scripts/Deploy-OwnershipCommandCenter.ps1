<#
.SYNOPSIS
  Zero-touch deploy of "Ownership Command Center" (Power Apps code app) to a Power Platform environment.

.DESCRIPTION
  Prompts for the target environment (or pass -EnvironmentId), installs missing prerequisites,
  signs you in, wires up the connectors the app needs, builds, and publishes with `pac code push`.
  NO Azure app registration is used: the app runs with the signed-in admin's own connections.
  NO keys and no fee for this tool: the default setup uses only free sources. Microsoft's own licences still apply
  (Power Apps Premium for code apps, and premium or custom connectors in Power Automate).

  Connectors wired up:
    - Power Apps for Admins        (shared_powerappsforadmins)      apps + change app owner
    - Power Platform for Admins    (shared_powerplatformforadmins)  list all environments
    - Power Automate Management    (shared_flowmanagement)          list flows + change flow owner (as admin)
    - Power Automate for Admins    (shared_microsoftflowforadmins)  optional extra flow admin operations
    - Office 365 Users             (shared_office365users)          email -> user
    - Power Platform for Admins V2 (shared_powerplatformadminv2)    Copilot Studio agents in ALL environments (inventory + reassign owner)

.PARAMETER EnvironmentId   Target environment GUID (the part after /environments/ in the maker portal URL). Prompted if omitted.
.PARAMETER DisplayName     App display name.
.PARAMETER AlertTo         Who gets breach alerts (comma separated). Default: the signed-in account.
.PARAMETER CompanyDomains  Your mail domains (comma separated). Default: the domain of the first AlertTo address.
.PARAMETER Suppliers       Supplier domains to watch (comma separated, optional).
.PARAMETER Brands          Brand names to watch in news and Reddit (comma separated, optional).
.PARAMETER NoFreeCheck     Skips the custom connector "Blast Map Free Checks" (free breach check, malware-log count, lookalike websites). It needs no key and is added by default.
.PARAMETER WithKeys        Optional extra: the alert flow uses your own Have I Been Pwned connection (paid key) and checks staff one by one.
.PARAMETER AskToLock       Optional extra, needs -WithKeys: the flow also asks "Lock this login?" (Approvals). Only Approve blocks sign-in and ends sessions.
.PARAMETER DomainSearch    Optional extra: adds the "Pwned Domain Search" custom connector (Have I Been Pwned key), to check a whole domain at once.
.PARAMETER AccountSearch   Optional extra: adds the "Brand Web Search" custom connector (Brave Search key), to find social media accounts that use your name.
.PARAMETER IpCheck         Optional extra: adds the "IP Address Check" custom connector (ipapi.is key), to see if an address is a VPN.
.PARAMETER Copilot         Adds the "Blast Map MCP" connector for a Copilot Studio agent. See copilot/README.md.
.PARAMETER ResultsSite     Private SharePoint site. The flow keeps its results there in a list (for a Teams tab), and the flow for the classic agent is added.
.PARAMETER ReplaceAlertFlow Replaces an alert flow that is already there. Its own settings are lost and it must be turned on again.
.PARAMETER SkipAlertFlow   Deploy the app only, without the Power Automate alert flow.
.PARAMETER ZeroTouch       Never stops to ask. Connections are made by the script; what cannot be made is skipped (free checks) or ends the run with one clear message.
.PARAMETER SkipPrereqInstall  Don't try to install Node.js / Power Platform CLI automatically.

.EXAMPLE
  ./scripts/Deploy-OwnershipCommandCenter.ps1
.EXAMPLE
  ./scripts/Deploy-OwnershipCommandCenter.ps1 -EnvironmentId 00000000-0000-0000-0000-000000000000
#>
[CmdletBinding()]
param(
  [string]$EnvironmentId,
  [string]$DisplayName = 'Ownership Command Center',
  [string]$AlertTo,
  [string]$CompanyDomains,
  [string]$Suppliers,
  [string]$Brands,
  [switch]$NoFreeCheck,
  [switch]$WithKeys,
  [switch]$AskToLock,
  [switch]$DomainSearch,
  [switch]$AccountSearch,
  [switch]$IpCheck,
  [switch]$Copilot,
  [string]$ResultsSite,
  [switch]$ReplaceAlertFlow,
  [switch]$SkipAlertFlow,
  [switch]$ZeroTouch,
  [switch]$SkipPrereqInstall
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Step($m) { Write-Host "`n==> $m" -ForegroundColor Cyan }
function Ok($m)   { Write-Host "    $m" -ForegroundColor Green }
function Warn($m) { Write-Host "    $m" -ForegroundColor Yellow }
function Have($c) { [bool](Get-Command $c -ErrorAction SilentlyContinue) }
function Open-Page($u) { try { Start-Process $u } catch { Warn "The browser did not open. Open this page yourself: $u" } }
function Run {
  param([string]$Exe, [string[]]$Args_)
  & $Exe @Args_
  if ($LASTEXITCODE -ne 0) { throw "'$Exe $($Args_ -join ' ')' failed (exit $LASTEXITCODE)" }
}

# ---------- 1. prerequisites ----------
Step 'Checking prerequisites'
if (-not (Have 'node')) {
  if ($SkipPrereqInstall) { throw 'Node.js is required (https://nodejs.org).' }
  if (Have 'winget') { Warn 'Installing Node.js LTS via winget...'; winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
    $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User') }
  else { throw 'Node.js not found and winget unavailable. Install Node.js LTS and re-run.' }
}
Ok "node $(node --version)"

if (-not (Have 'pac')) {
  if ($SkipPrereqInstall) { throw 'Power Platform CLI (pac) is required.' }
  if (Have 'dotnet') { Warn 'Installing Power Platform CLI via dotnet tool...'; dotnet tool install --global Microsoft.PowerApps.CLI.Tool
    $env:Path += ";$HOME\.dotnet\tools" }
  elseif (Have 'winget') { Warn 'Installing Power Platform CLI via winget...'; winget install -e --id Microsoft.PowerAppsCLI --accept-source-agreements --accept-package-agreements }
  else { throw 'pac not found. Install: https://aka.ms/PowerAppsCLI' }
}
if (-not (Have 'pac')) { throw 'pac was installed but is not on PATH yet. Open a NEW PowerShell window and re-run.' }
Ok 'Power Platform CLI present'

# ---------- 2. sign in ----------
Step 'Signing in (a browser window opens; use a Power Platform admin account)'
$who = (& pac auth who 2>&1) | Out-String
if ($who -notmatch 'Tenant|User') { Run pac @('auth','create') } else { Ok 'Existing pac profile found' }

# ---------- 3. choose environment ----------
Step 'Choosing target environment'
if (-not $EnvironmentId) {
  if ($ZeroTouch) { throw '-ZeroTouch also needs -EnvironmentId.' }
  $list = (& pac env list 2>&1) | Out-String
  Write-Host $list
  $EnvironmentId = Read-Host 'Enter the Environment ID (GUID) to deploy to'
}
$EnvironmentId = $EnvironmentId.Trim()
if ($EnvironmentId -notmatch '^[0-9a-fA-F-]{36}$') { throw "'$EnvironmentId' is not a valid environment GUID." }
Run pac @('env','select','--environment',$EnvironmentId)
Ok "Target: $EnvironmentId"
Write-Host '    If you saw "non-recoverable error" just above: this is a known problem of pac. It is harmless when the name of the environment was shown.' -ForegroundColor DarkGray

# ---------- 4. install + init ----------
Step 'Installing npm packages'
Run npm @('install','--no-audit','--no-fund')

Step 'Initialising code app'
$cfgPath   = Join-Path $root 'power.config.json'
$stateDir  = Join-Path (Join-Path $root '.deploy-state') $EnvironmentId     # per-environment: each environment has its own app id + connections
$cfgBackup = Join-Path $stateDir 'power.config.json'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)   # pac (Node) cannot parse a BOM

function Save-ConfigBackup { if (Test-Path $cfgPath) { New-Item -ItemType Directory -Force -Path $stateDir | Out-Null; Copy-Item $cfgPath $cfgBackup -Force } }
function Restore-ConfigIfMissing { if (-not (Test-Path $cfgPath) -and (Test-Path $cfgBackup)) { Copy-Item $cfgBackup $cfgPath -Force; Warn 'Restored power.config.json from .deploy-state' } }

# If the folder was last used for a DIFFERENT environment, park that environment's files so they do not leak into this deployment.
if (Test-Path $cfgPath) {
  $otherEnv = $null
  try { $otherEnv = ([System.IO.File]::ReadAllText($cfgPath).TrimStart([char]0xFEFF) | ConvertFrom-Json).environmentId } catch { }
  if ($otherEnv -and $otherEnv -ne $EnvironmentId) {
    $parked = Join-Path (Join-Path $root '.deploy-state') $otherEnv
    New-Item -ItemType Directory -Force -Path $parked | Out-Null
    Copy-Item $cfgPath (Join-Path $parked 'power.config.json') -Force
    Remove-Item $cfgPath -Force
    foreach ($d in @('.power','src\generated')) { $dp = Join-Path $root $d; if (Test-Path $dp) { Remove-Item $dp -Recurse -Force } }
    Warn "This folder was set up for environment $otherEnv - parked its config and starting clean for $EnvironmentId."
  }
}

if (-not (Test-Path $cfgPath) -and (Test-Path $cfgBackup)) {
  Copy-Item $cfgBackup $cfgPath -Force
  Ok 'Restored power.config.json from previous deploy (keeps the same app)'
}
# A newer version in a new folder: take the settings from the folder next to it, so the same app is updated.
if (-not (Test-Path $cfgPath)) {
  $old = Get-Item (Join-Path (Split-Path -Parent $root) '*/power.config.json') -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Where-Object {
    try { $j = [System.IO.File]::ReadAllText($_.FullName).TrimStart([char]0xFEFF) | ConvertFrom-Json; $j.environmentId -eq $EnvironmentId -and $j.appId -and $j.appDisplayName -eq $DisplayName } catch { $false }
  } | Select-Object -First 1
  if ($old) { Copy-Item $old.FullName $cfgPath -Force; Ok "Settings taken from $($old.DirectoryName) (updates the same app)" }
}
if (-not (Test-Path $cfgPath)) {
  Run pac @('code','init','--displayName',$DisplayName)
} else { Ok 'power.config.json exists - reusing' }
Save-ConfigBackup

# ---------- 5. connectors ----------
Step 'Wiring connectors (uses YOUR connections - no app registration)'
$needed = @(
  @{ Label = 'Power Apps for Admins';     Apis = @('shared_powerappsforadmins');     Link = 'shared_powerappsforadmins' },
  @{ Label = 'Power Platform for Admins'; Apis = @('shared_powerplatformforadmins'); Link = 'shared_powerplatformforadmins' },
  @{ Label = 'Power Automate Management'; Apis = @('shared_flowmanagement');         Link = 'shared_flowmanagement' },
  @{ Label = 'Office 365 Users';          Apis = @('shared_office365users');         Link = 'shared_office365users' },
  @{ Label = 'Power Automate for Admins (optional)'; Apis = @('shared_microsoftflowforadmins'); Link = 'shared_microsoftflowforadmins'; Optional = $true },
  @{ Label = 'Power Platform for Admins V2 (Copilot Studio agents, all environments)'; Apis = @('shared_powerplatformadminv2'); Link = 'shared_powerplatformadminv2' },
  @{ Label = 'Microsoft Dataverse (optional: live-check agents in other environments)'; Apis = @('shared_commondataserviceforapps'); Link = 'shared_commondataserviceforapps'; Optional = $true },
  @{ Label = 'Office 365 Outlook (optional: email reports and notifications)'; Apis = @('shared_office365'); Link = 'shared_office365'; Optional = $true },
  @{ Label = 'Microsoft Entra ID (optional: Blast Map - revoke sessions, block sign-in)'; Apis = @('shared_azuread'); Link = 'shared_azuread'; Optional = $true },
  @{ Label = 'Blast Map Free Checks (Blast Map - free breach check and lookalike websites, no key)'; Apis = @('shared_*blast*map*free*checks*'); Optional = [bool]$NoFreeCheck; Soft = $true },
  # Extras with a key of their own. They are shown only when asked for, or when the connection is already there.
  @{ Label = 'Have I Been Pwned (extra: breach check with your own key)'; Apis = @('shared_haveibeenpwnedip'); Link = 'shared_haveibeenpwnedip'; Optional = (-not $WithKeys); Keyed = $true; Asked = [bool]$WithKeys },
  @{ Label = 'Pwned Domain Search (extra: whole domain, -DomainSearch)'; Apis = @('shared_*pwned*domain*'); Optional = (-not $DomainSearch); Keyed = $true; Asked = [bool]$DomainSearch },
  @{ Label = 'Brand Web Search (extra: fake accounts, -AccountSearch)'; Apis = @('shared_*brand*web*search*'); Optional = (-not $AccountSearch); Keyed = $true; Asked = [bool]$AccountSearch },
  @{ Label = 'IP Address Check (extra: VPN check, -IpCheck)'; Apis = @('shared_*ip*address*check*'); Optional = (-not $IpCheck); Keyed = $true; Asked = [bool]$IpCheck }
)

# Small read-only custom connectors from the connector folder. "Blast Map Free Checks" needs no key at all.
# The others hold no key either: you type your own key once in the connection.
$extra = @()
$script:freeChanged = ''   # what this run did to the connector "Blast Map Free Checks": updated, created, failed or nothing
if (-not $NoFreeCheck) { $extra += @{ Name = 'Blast Map Free Checks'; Match = '(?i)blast.{0,6}map.{0,6}free.{0,6}checks'; File = 'free-checks'; Script = $true } }
if ($DomainSearch)  { $extra += @{ Name = 'Pwned Domain Search'; Match = '(?i)pwned.{0,6}domain'; File = 'pwned-domain' } }
if ($AccountSearch) { $extra += @{ Name = 'Brand Web Search'; Match = '(?i)brand.{0,6}web.{0,6}search'; File = 'brand-search' } }
if ($IpCheck)       { $extra += @{ Name = 'IP Address Check'; Match = '(?i)ip.{0,6}address.{0,6}check'; File = 'ip-check' } }
if ($extra) {
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $have = (& pac connector list 2>&1 | ForEach-Object { $_.ToString() }) -join "`n"
  $listed = ($LASTEXITCODE -eq 0)
  foreach ($x in $extra) {
    $row = $needed | Where-Object { $_.Label -like "$($x.Name)*" }
    if (-not $listed) { Warn "Custom connectors could not be read (does this environment have Dataverse?). Off for now: $($x.Name)."; $row.Optional = $true; continue }
    if ($have -match $x.Match) {
      # The one with code is updated each time: an earlier try can have left it without working code.
      $line = ($have -split "`n") | Where-Object { $_ -match $x.Match } | Select-Object -First 1
      if ($x.Script -and $line -match '[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}') {
        $o = (& pac connector update --connector-id $Matches[0] --api-definition-file (Join-Path $root "connector/$($x.File).swagger.json") --api-properties-file (Join-Path $root "connector/$($x.File).properties.json") --script-file (Join-Path $root "connector/$($x.File).csx") 2>&1 | ForEach-Object { $_.ToString() }) -join "`n"
        if ($LASTEXITCODE -eq 0 -and $o -notmatch '(?im)^\s*error') { Ok "Custom connector `"$($x.Name)`" updated"; $script:freeChanged = 'updated' }
        else { Warn "The connector `"$($x.Name)`" could not be updated: $o"; $script:freeChanged = 'failed' }
      } else { Ok "Custom connector `"$($x.Name)`" exists" }
      continue
    }
    $make = @('connector','create','--api-definition-file',(Join-Path $root "connector/$($x.File).swagger.json"),'--api-properties-file',(Join-Path $root "connector/$($x.File).properties.json"))
    if ($x.Script) { $make += @('--script-file',(Join-Path $root "connector/$($x.File).csx")) }
    $o = (& pac @make 2>&1 | ForEach-Object { $_.ToString() }) -join "`n"
    if ($LASTEXITCODE -eq 0 -and $o -notmatch '(?im)^\s*error') { Ok "Custom connector `"$($x.Name)`" created"; if ($x.Script) { $script:freeChanged = 'created' } }
    else { Warn "The connector `"$($x.Name)`" could not be created, so that check stays off: $o"; $row.Optional = $true }
  }
  $ErrorActionPreference = $prev
}

function Get-Connections {
  $out = (& pac connection list 2>&1) | Out-String
  foreach ($line in ($out -split "`n")) {
    if ($line -match '(?i)\b([0-9a-f]{32}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\b.*?(shared_[a-z0-9_\-]+)') {
      [pscustomobject]@{ Id = $Matches[1]; Api = $Matches[2].ToLower() }
    } elseif ($line -match '(?i)(shared_[a-z0-9_\-]+).*?\b([0-9a-f]{32}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\b') {
      [pscustomobject]@{ Id = $Matches[2]; Api = $Matches[1].ToLower() }
    }
  }
  # Connections this run made itself and that the list does not show yet.
  foreach ($m in $script:paMade) { if ($out -notmatch [regex]::Escape($m.Api)) { $m } }
}

function Find-Connection($n, $conns) {
  foreach ($a in $n.Apis) {
    $hit = $conns | Where-Object { $_.Api -like $a } | Select-Object -First 1
    if ($hit) { return [pscustomobject]@{ Api = $hit.Api; Id = $hit.Id } }
  }
  return $null
}

# ---- connections made by the script, with Microsoft's own Power Apps CLI ("pa"). It works without a question for connectors
# without a sign-in (the free checks) and for Microsoft connectors that accept the sign-in you already have.
$paPackage = '@microsoft/power-apps-cli@1.6.0'
# "pa" takes the environment from power.config.json when that file is in the current folder, and then it does not know
# -e at all ("unknown option '-e'"; the same for --cloud when the file names a region). So it is never run in the app folder:
# it runs in an empty folder, and the environment (and the cloud) are always given on the command line.
$script:paDir = $null
$script:paCloud = $null
$script:paMade = @()
function Get-PaFolder {
  if (-not $script:paDir -or -not (Test-Path $script:paDir)) {
    $script:paDir = Join-Path ([System.IO.Path]::GetTempPath()) "occ-pa-$([guid]::NewGuid().ToString('N'))"
    $null = New-Item -ItemType Directory -Path $script:paDir -Force
  }
  return $script:paDir
}
function Get-AppConfig { try { return ([System.IO.File]::ReadAllText($cfgPath) | ConvertFrom-Json) } catch { return $null } }
function Get-PaCloud {
  # The region pac wrote into power.config.json, as the name "pa --cloud" knows. Empty = the normal (commercial) cloud.
  if ($null -eq $script:paCloud) {
    $script:paCloud = ''
    $cfg = Get-AppConfig
    $region = if ($cfg -and $cfg.region) { "$($cfg.region)".ToLower() } else { '' }
    switch -Regex ($region) {
      '^(gccmoderate|gov|usgov|gcc)$' { $script:paCloud = 'usgov' }
      '^(gcchigh|high|usgovhigh)$'    { $script:paCloud = 'usgovhigh' }
      '^(dod|usgovdod)$'              { $script:paCloud = 'usgovdod' }
      '^(mooncake|china)$'            { $script:paCloud = 'china' }
    }
  }
  return $script:paCloud
}
function Get-PaJson([string]$Text) {
  # The answer is one JSON object, on one line or on many, and other text can follow it (a line about telemetry).
  $rows = @($Text -split "\r?\n"); $from = -1
  for ($i = 0; $i -lt $rows.Count; $i++) {
    if ($from -lt 0) { if ($rows[$i] -match '^\{') { $from = $i } else { continue } }
    if ($rows[$i] -match '^\{.*\}\s*$' -or $rows[$i] -match '^\}\s*$') {
      try { return (($rows[$from..$i] -join "`n") | ConvertFrom-Json) } catch { return $null }
    }
  }
  return $null
}
function Invoke-PaOnce([string]$Arguments, [int]$Seconds, [string]$Folder) {
  # Runs with a time limit, so a closed browser window can never leave the script waiting.
  $o = [System.IO.Path]::GetTempFileName(); $e = [System.IO.Path]::GetTempFileName(); $done = $false
  try {
    # The answer goes to files by the shell itself: then all of it is there when the shell ends, and a browser that
    # the sign-in starts cannot keep the script waiting.
    $line = "npx --yes --package=$paPackage pa $Arguments"
    $shell = if ($env:ComSpec) { @{ FilePath = $env:ComSpec; ArgumentList = "/d /s /c `"$line > `"$o`" 2> `"$e`"`""; WindowStyle = 'Hidden' } } else { @{ FilePath = '/bin/sh'; ArgumentList = "-c `"$line > '$o' 2> '$e'`"" } }
    $p = Start-Process @shell -PassThru -WorkingDirectory $Folder
    $null = $p.Handle
    $done = $p.WaitForExit($Seconds * 1000)
    if (-not $done) { if ($env:ComSpec) { & taskkill /pid $p.Id /t /f 2>&1 | Out-Null } else { $p.Kill() } }
    $text = ([System.IO.File]::ReadAllText($o) + "`n" + [System.IO.File]::ReadAllText($e))
    if (-not $done) { return [pscustomobject]@{ Ok = $false; Json = $null; Text = $text; Error = "no answer within $Seconds seconds" } }
    $json = Get-PaJson $text
    $good = if ($json) { $json.success -eq $true } else { $text -match '"success"\s*:\s*true' }
    $err = ''
    if (-not $good) {
      $err = if ($json -and $json.errorMessage) { "$($json.errorMessage)" } elseif ($text -match '"errorMessage"\s*:\s*"([^"]+)') { $Matches[1] } else { "$(@($text -split "\r?\n" | Where-Object { $_.Trim() -and $_ -notmatch '(?i)telemetry|^npm (warn|notice)' })[0])" }
      # One line, without the long address of the service.
      $err = (($err -replace '\\n', ' ') -replace ' for (GET|PUT|POST|DELETE|PATCH) https?://\S+?(?=:? |$)', '' -replace '\s+', ' ' -replace ' To fix: .*$', '').Trim()
      if (-not $err) { $err = 'no answer' }
      if ($err.Length -gt 300) { $err = $err.Substring(0, 300) + '...' }
    }
    return [pscustomobject]@{ Ok = $good; Json = $json; Text = $text; Error = $err }
  } catch { return [pscustomobject]@{ Ok = $false; Json = $null; Text = "$_"; Error = "$_" } }
  finally { Remove-Item $o, $e -Force -ErrorAction SilentlyContinue }
}
function Invoke-Pa([string]$Arguments, [int]$Seconds = 90, [switch]$InEnvironment) {
  $cloud = Get-PaCloud
  $tail = "$(if ($InEnvironment) { " -e $EnvironmentId" })$(if ($cloud) { " --cloud $cloud" }) --json --non-interactive"
  $r = Invoke-PaOnce "$Arguments$tail" $Seconds (Get-PaFolder)
  if (-not $r.Ok -and $r.Error -match "unknown option '?(-e|--environment-id|--cloud)") {
    # Only if a later version of the tool changes this again: let it read the environment from the app folder,
    # which is right only when that file names the environment chosen here.
    $cfg = Get-AppConfig
    if ($cfg -and "$($cfg.environmentId)" -eq $EnvironmentId) { $r = Invoke-PaOnce "$Arguments --json --non-interactive" $Seconds $root }
  }
  return $r
}
$script:paReady = $null
function Connect-Pa([switch]$Again) {
  if ($null -ne $script:paReady -and -not $Again) { return $script:paReady }
  $script:paReady = $false
  $nodeMajor = 0; [void][int]::TryParse(((node --version) -replace '^v(\d+).*', '$1'), [ref]$nodeMajor)
  if ($nodeMajor -lt 22) { Warn 'Connections cannot be made automatically: Node.js 22 or newer is needed.'; return $false }
  # It must be the same account as pac, or the new connection would belong to somebody else.
  $me = if ((& pac auth who 2>&1 | Out-String) -match '[\w.+\-]+@[\w\-]+(\.[\w\-]+)+') { $Matches[0] } else { $null }
  if (-not $me) { Warn 'The signed-in account could not be read.'; return $false }
  $cached = { param($s) if ($s.Json) { @($s.Json.accounts | ForEach-Object { "$($_.username)" }) -contains $me } else { $s.Text -match [regex]::Escape($me) } }
  $st = Invoke-Pa 'auth status' 180
  if ($Again -or -not (& $cached $st)) {
    Warn "Signing in once more for Microsoft's connection tool. If a browser window opens, choose $me."
    $r = Invoke-Pa "auth login --account $me" 180
    if (-not $r.Ok) { Warn "That sign-in did not finish: $($r.Error)"; return $false }
    $st = Invoke-Pa 'auth status'
    if (-not (& $cached $st)) { Warn "Another account was chosen, not $me."; return $false }
  }
  $sw = Invoke-Pa "auth switch --account $me"
  if (-not $sw.Ok) { Warn "The account $me could not be selected: $($sw.Error)"; return $false }
  $script:paReady = $true
  return $true
}
$script:paSignedAgain = $false
function Invoke-PaSigned([string]$Arguments) {
  # A saved sign-in can be too old. Then the tool says so, and one new sign-in puts it right.
  $r = Invoke-Pa $Arguments -InEnvironment
  if (-not $r.Ok -and -not $script:paSignedAgain -and $r.Error -match '(?i)not signed in|sign-in session has expired|interactive sign-in is required|pa auth login|sign-in cache') {
    $script:paSignedAgain = $true
    if (Connect-Pa -Again) { $r = Invoke-Pa $Arguments -InEnvironment }
  }
  return $r
}
function New-Connection($n) {
  if (-not (Connect-Pa)) { return $false }
  $api = $n.Link; $sso = ' --use-sso'; $title = ($n.Label -split '\(')[0].Trim()
  if (-not $api) {
    # Our own connector: its real name is found by its title. A new custom connector can take a moment to appear.
    $sso = ''; $r = $null; $failed = 0
    $want = '(?i)blast.{0,6}map.{0,6}free.{0,6}checks'
    foreach ($try in 1..6) {
      $r = Invoke-PaSigned 'connector list --search blast'
      if ($r.Ok -and $r.Json) {
        $hit = @($r.Json.items | Where-Object { $_ -and ("$($_.displayName)" -match $want -or "$($_.name)" -match $want) }) | Select-Object -First 1
        if ($hit -and "$($hit.name)" -match '^[A-Za-z0-9_.\-]+$') { $api = "$($hit.name)" }
      }
      if (-not $api -and $r.Text -match '(?i)\bshared_[a-z0-9_.\-]*blast[a-z0-9_.\-]*free[a-z0-9_.\-]*checks[a-z0-9_.\-]*') { $api = $Matches[0] }
      if ($api) { break }
      # An error is tried once more; an empty list is waited for.
      if (-not $r.Ok -and (++$failed -ge 2)) { break }
      if ($try -lt 6) { Start-Sleep -Seconds $(if ($env:ComSpec) { 10 } else { 1 }) }
    }
    if (-not $api) {
      if ($r.Ok) { Warn "The connector `"$title`" is not in the list of this environment yet." } else { Warn "The connector `"$title`" could not be looked up: $($r.Error)" }
      return $false
    }
    $n.Found = $api
  }
  $r = Invoke-PaSigned "connection create --connector $api$sso"
  if ($r.Ok) {
    # The new connection can be missing from "pac connection list" for a moment, so its id is kept from this answer.
    if ($r.Json -and "$($r.Json.connectionId)" -match '^[A-Za-z0-9_.\-]+$') { $script:paMade += [pscustomobject]@{ Id = "$($r.Json.connectionId)"; Api = $api.ToLower() } }
    Ok "Connection made: $title"; return $true
  }
  Warn "${title}: $($r.Error)"
  return $false
}

$autoTried = $false
$attempt = 0
while ($true) {
  $conns = @(Get-Connections)
  Write-Host ''
  $missing = @()
  foreach ($n in $needed) {
    if ($n.Skipped) { Write-Host "    [skipped] $($n.Label)" -ForegroundColor DarkGray; continue }
    if ($n.Keyed -and -not $n.Asked -and -not (Find-Connection $n $conns)) { continue }
    if (Find-Connection $n $conns) { Write-Host "    [  OK  ]  $($n.Label)" -ForegroundColor Green }
    elseif ($n.Optional) { Write-Host "    [  --  ]  $($n.Label) - not created (fine to skip)" -ForegroundColor DarkGray }
    else { Write-Host "    [MISSING] $($n.Label)" -ForegroundColor Red; $missing += $n }
  }
  if (-not $missing) { break }

  # Keyed extras need a key only you have, so they are never made here.
  if (-not $autoTried) {
    $autoTried = $true
    $auto = @($missing | Where-Object { -not $_.Keyed })
    if ($auto) { Write-Host ''; Ok 'Making the missing connection(s) for you...'; $made = @($auto | ForEach-Object { New-Connection $_ }) -contains $true; if ($made) { continue } }
  }
  if ($ZeroTouch) {
    $hard = @($missing | Where-Object { -not $_.Soft -and -not $_.Keyed })
    if ($hard) { throw "These connections could not be made automatically: $($hard.Label -join ', '). Create them once at https://make.powerapps.com/environments/$EnvironmentId/connections and run this again." }
    foreach ($m in $missing) {
      $m.Skipped = $true
      Warn "Going on without: $($m.Label)."
      Warn '   Nothing else is affected: the app is built and published as usual, only these checks stay off.'
      Warn "   To switch them on later (one minute): open https://make.powerapps.com/environments/$EnvironmentId/connections"
      $name = $m.Label.Split('(')[0].Trim()
      if ($m.Link) { Warn "   click '+ New connection', type '$name' in the search box, click that name, click 'Create' and sign in." }
      else { Warn "   click '+ New connection', type '$name' in the search box, click that name, then click 'Create'. It asks for no key and no sign-in." }
      Warn '   Then run this again.'
    }
    continue
  }

  Write-Host ''
  Warn 'These connections must be created once (OAuth sign-in cannot be scripted):'
  $missing | ForEach-Object { Warn "   - $($_.Label)" }
  Warn 'Opening your browser. For each page: click "Create" / "+ New connection" and sign in with your admin account.'
  $base = "https://make.powerapps.com/environments/$EnvironmentId/connections"
  foreach ($n in $missing) {
    if ($n.Link) { Open-Page "$base/available?apiName=$($n.Link)" }
  }
  if ($missing | Where-Object { -not $_.Link }) {
    Open-Page $base
    $names = @($missing | Where-Object { -not $_.Link } | ForEach-Object { $_.Label.Split('(')[0].Trim() }) -join ', '
    Warn "On the Connections page click '+ New connection' and search for: $names"
    if ($missing | Where-Object { $_.Soft }) { Warn '"Blast Map Free Checks" asks for no key: choose it and click Create. That is all.' }
  }

  $ans = Read-Host 'Press Enter when done to re-check (or type S to skip the missing ones)'
  if ($ans -match '^[sS]') { $missing | ForEach-Object { $_.Skipped = $true; Warn "Skipped $($_.Label) - related features will show as 'missing' in Diagnostics." }; $attempt = 0; continue }
  if (++$attempt -ge 10) {
    # The free checks are never a reason to stop the deployment.
    if ($missing | Where-Object { -not $_.Soft }) { throw 'Connections still missing after 10 checks.' }
    $missing | ForEach-Object { $_.Skipped = $true; Warn "Skipped $($_.Label). Run this script again when the connection exists." }; $attempt = 0
  }
}

if ($script:paDir) { Remove-Item $script:paDir -Recurse -Force -ErrorAction SilentlyContinue; $script:paDir = $null }
$blast = @($needed | Where-Object { $_.Label -match 'Blast Map|Power Automate for Admins' -and $_.Link -and -not $_.Keyed -and -not (Find-Connection $_ (Get-Connections)) })
if ($blast) {
  Warn 'Blast Map works without these, but some buttons stay off. To switch them on, create the connection and run this script again:'
  $blast | ForEach-Object { Warn "   - $($_.Label)  https://make.powerapps.com/environments/$EnvironmentId/connections/available?apiName=$($_.Link)" }
}

function Remove-FreeChecks {
  # Takes the free checks out of the app's settings. A connector that is blocked or not wanted would otherwise stop every publish.
  if (-not (Test-Path $cfgPath)) { return $false }
  $js = @'
const f = require("fs"), p = process.argv[2], drop = process.argv[3] === "drop", j = JSON.parse(f.readFileSync(p, "utf8").replace(/^\uFEFF/, "")), r = j.connectionReferences || {};
const hit = Object.keys(r).filter((k) => /shared_[^"]*blast[^"]*map[^"]*free[^"]*checks/i.test(JSON.stringify(r[k])));
for (const k of hit) { const api = String(r[k].id || "").split("/").pop(); for (const d of [].concat(r[k].dataSources || [])) console.log("source " + api + " " + d); if (drop) delete r[k]; }
if (drop && hit.length) f.writeFileSync(p, JSON.stringify(j, null, 2));
console.log("found=" + hit.length);
'@
  $file = Join-Path ([System.IO.Path]::GetTempPath()) "occ-$([guid]::NewGuid().ToString('N')).cjs"
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try {
    [System.IO.File]::WriteAllText($file, $js, $utf8NoBom)
    $o = @(& node $file $cfgPath list)
    if (($o -join "`n") -notmatch 'found=[1-9]') { return $false }
    foreach ($l in $o) { if ($l -match '^source (\S+) (.+)$') { & pac code delete-data-source -a $Matches[1] -ds $Matches[2] 2>&1 | Out-Null } }
    & node $file $cfgPath drop | Out-Null
    return $true
  } finally { $ErrorActionPreference = $prev; Remove-Item $file -Force -ErrorAction SilentlyContinue }
}

# ---- The free checks: does the app really know every function of the connector?
# "pac code add-data-source" copies the description of the connector from Power Platform into the app. Seconds after an
# update of the connector that copy can still be the old one. The app is then published without the new functions and
# parts of the Dashboard stay off, although every step said OK. So the copy is compared with the file of this download.
function Test-FreeSchema([string]$Mode = 'check') {
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { $o = @(& node (Join-Path $PSScriptRoot 'free-schema.mjs') $Mode $root 2>$null | ForEach-Object { $_.ToString() }) } catch { $o = @() }
  $ErrorActionPreference = $prev
  $r = [pscustomobject]@{ State = 'unreadable'; Missing = @(); Filled = @() }
  foreach ($l in $o) {
    if ($l -match '^state=(\w+)') { $r.State = $Matches[1] }
    elseif ($l -match '^missing=(.*)$') { $r.Missing = @($Matches[1].Trim() -split ',' | Where-Object { $_ }) }
    elseif ($l -match '^filled=(.*)$') { $r.Filled = @($Matches[1].Trim() -split ',' | Where-Object { $_ }) }
  }
  return $r
}
function Get-FreeSources {
  # The data sources of the free checks as power.config.json names them: "api name".
  if (-not (Test-Path $cfgPath)) { return @() }
  $cfg = Get-AppConfig
  $out = @()
  if ($cfg -and $cfg.connectionReferences) {
    foreach ($p in $cfg.connectionReferences.PSObject.Properties) {
      if ("$($p.Value.id)" -match '(?i)shared_[^/"]*blast[^/"]*map[^/"]*free[^/"]*checks[^/"]*') {
        $api = $Matches[0]
        foreach ($d in @($p.Value.dataSources)) { if ($d) { $out += [pscustomobject]@{ Api = $api; Name = "$d" } } }
      }
    }
  }
  return $out
}
$script:freeOff = @()
function Confirm-FreeSchema($c) {
  $t = Test-FreeSchema
  if ($t.State -eq 'ok') { Ok 'Checked: the app knows every function of the connector "Blast Map Free Checks".'; return }
  if ($script:freeChanged -eq 'failed') {
    # The connector itself is the old one, so waiting or adding names would not help.
    $script:freeOff = @($t.Missing)
    Warn "The connector in your environment is an older version, and its update failed (see above). These functions are not in it: $($t.Missing -join ', ')."
    Warn '   The app is published all the same. The Dashboard shows the parts that work and names the others.'
    return
  }
  # In total 90 seconds of waiting, and with the fetches about 2 to 3 minutes. No key is pressed, so -ZeroTouch never stops here.
  $waits = @(15, 30, 45)
  for ($i = 0; $i -lt $waits.Count -and $t.State -ne 'ok'; $i++) {
    $sec = if ($env:ComSpec) { $waits[$i] } else { 1 }
    if ($t.State -eq 'missing') { Warn "The app got an OLD copy of the connector: $($t.Missing.Count) function(s) are missing ($($t.Missing -join ', ')). Power Platform needs a moment after an update." }
    else { Warn 'The copy of the connector in the app could not be read.' }
    Warn "   Waiting $sec seconds, then fetching it again (try $($i + 1) of $($waits.Count))..."
    Start-Sleep -Seconds $sec
    $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    # First the plain way: adding it again overwrites the copy. When the tool says "already", and from the third try on,
    # the data source is removed first, so that nothing old can be reused. What the app has now is kept and put back
    # if the new fetch fails: a late copy must never cost the functions that already work.
    $out = (& pac code add-data-source -a $c.Api -c $c.Id 2>&1) | Out-String
    $good = ($LASTEXITCODE -eq 0)
    $now = Test-FreeSchema
    if ($now.State -ne 'ok' -and (($good -and $i -ge 2) -or $out -match '(?i)already')) {
      $keep = Join-Path ([System.IO.Path]::GetTempPath()) "occ-keep-$([guid]::NewGuid().ToString('N'))"
      $null = New-Item -ItemType Directory -Path $keep -Force
      Copy-Item $cfgPath (Join-Path $keep 'power.config.json') -Force
      if (Test-Path (Join-Path $root '.power')) { Copy-Item (Join-Path $root '.power') (Join-Path $keep '.power') -Recurse -Force }
      foreach ($d in @(Get-FreeSources)) { & pac code delete-data-source -a $d.Api -ds $d.Name 2>&1 | Out-Null }
      $out = (& pac code add-data-source -a $c.Api -c $c.Id 2>&1) | Out-String
      $good = ($LASTEXITCODE -eq 0)
      $now = Test-FreeSchema
      if ($now.State -ne 'ok' -and $now.State -ne 'missing') {
        Copy-Item (Join-Path $keep 'power.config.json') $cfgPath -Force
        if (Test-Path (Join-Path $keep '.power')) { if (Test-Path (Join-Path $root '.power')) { Remove-Item (Join-Path $root '.power') -Recurse -Force }; Copy-Item (Join-Path $keep '.power') (Join-Path $root '.power') -Recurse -Force }
        $now = Test-FreeSchema
      }
      Remove-Item $keep -Recurse -Force -ErrorAction SilentlyContinue
    }
    if (-not $good) { Warn "   Fetching it again failed: $(($out.Trim() -split "`n")[0])" }
    $ErrorActionPreference = $prev
    $t = $now
  }
  if ($t.State -eq 'ok') { Ok 'The new copy of the connector has arrived: the app knows every function now.'; return }
  if ($t.State -eq 'missing') {
    # The connector in the environment was updated by this run, only the copy for the app is late. The app needs no more
    # than the path and the parameters of each function, and those are in the file of this download.
    $f = Test-FreeSchema 'fill'
    if ($f.State -eq 'ok' -and $f.Filled) {
      Warn "Power Platform still gives the old copy. The missing function(s) were added to the app from the file of this download: $($f.Filled -join ', ')."
      Warn '   The connector in your environment has them since the update above, so they should answer.'
      Warn '   If a part of the Dashboard still gives no answer after 15 minutes, run this script again.'
      return
    }
  }
  $script:freeOff = @($t.Missing)
  Warn "DASHBOARD: the app could not get the new version of the connector `"Blast Map Free Checks`". Missing: $($t.Missing -join ', ')."
  Warn '   The app is published all the same. The Dashboard shows the parts that work and names the others.'
  Warn '   Next step: wait 15 minutes and run this script again. Nothing else is wrong.'
}

if ($NoFreeCheck) {
  ($needed | Where-Object { $_.Soft }).Skipped = $true
  if (Remove-FreeChecks) { Ok 'The free checks were taken out of the app (-NoFreeCheck).' }
}

foreach ($n in $needed) {
  if ($n.Skipped) { continue }
  $c = Find-Connection $n (Get-Connections)
  if ($c) {
    $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    $out = (& pac code add-data-source -a $c.Api -c $c.Id 2>&1) | Out-String
    $ErrorActionPreference = $prev
    if ($LASTEXITCODE -eq 0) { Ok "$($n.Label): added ($($c.Api))" }
    elseif ($out -match '(?i)already') { Ok "$($n.Label): already added" }
    else { Warn "$($n.Label): could not add - $($out.Trim())" }
    if ($n.Soft) { Confirm-FreeSchema $c }
  }
}

# Dataverse tables of THIS environment (Copilot Studio agents live in 'bot'); no extra connection needed.
Step 'Adding Dataverse tables for Copilot Studio agents (this environment)'
foreach ($tbl in @('bot','systemuser')) {
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $o = (& pac code add-data-source -a dataverse -t $tbl 2>&1) | Out-String
  $ErrorActionPreference = $prev
  if ($LASTEXITCODE -eq 0) { Ok "Dataverse table '$tbl' added" }
  elseif ($o -match '(?i)already') { Ok "Dataverse table '$tbl' already added" }
  else { Warn "Could not add Dataverse table '$tbl' (agents will be skipped): $($o.Trim())" }
}

# The list with the saved results feeds the Dashboard tab. The alert flow makes the list in its first run.
$dashboardLater = $false
if ($ResultsSite) {
  Step 'Connecting the results list for the Dashboard'
  $sp = @(Get-Connections) | Where-Object { $_.Api -eq 'shared_sharepointonline' } | Select-Object -First 1
  if (-not $sp) { $dashboardLater = $true; Warn "Create a SharePoint connection, then run this script again: https://make.powerapps.com/environments/$EnvironmentId/connections/available?apiName=shared_sharepointonline" }
  else {
    $dashboardLater = $true
    foreach ($list in @('Blast%20Map%20Results', 'Blast Map Results')) {
      $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
      $o = (& pac code add-data-source -a shared_sharepointonline -c $sp.Id -d $ResultsSite.TrimEnd('/') -t $list 2>&1) | Out-String
      $ErrorActionPreference = $prev
      if (($LASTEXITCODE -eq 0 -and $o -notmatch '(?im)^\s*error') -or $o -match '(?i)already') { $dashboardLater = $false; Ok 'Results list connected'; break }
    }
    if ($dashboardLater) { Warn "The list is not there yet or could not be read: $($o.Trim())" }
  }
}

# ---------- 6. build + publish ----------
# Adding the tables above writes the list of functions again. One last look, so that the build gets the full list.
$freeRow = $needed | Where-Object { $_.Soft }
if ($freeRow -and -not $freeRow.Skipped -and $script:freeChanged -ne 'failed' -and -not $script:freeOff -and (Test-FreeSchema).State -eq 'missing') {
  $f = Test-FreeSchema 'fill'
  if ($f.State -ne 'ok') { Warn "DASHBOARD: some functions of the connector `"Blast Map Free Checks`" are not in the app: $($f.Missing -join ', '). Run this script again in 15 minutes." }
}

Step 'Building'
# pac sometimes generates TypeScript that does not compile (e.g. parameters named api-version). The app does not
# use src/generated, so the type-check ignores it; if the strict build still fails, fall back to a plain bundle.
& npm run build
if ($LASTEXITCODE -ne 0) {
  Warn 'Type-checked build failed - retrying with a plain bundle (the app does not import generated code).'
  Run npx @('vite','build')
}
if (-not (Test-Path (Join-Path $root 'dist\index.html'))) { throw 'Build produced no dist\index.html' }
Ok 'Build OK'

Step 'Publishing to Power Platform'
function Push-App {
  # pac exits 0 even when the service rejects the push, so judge success by its output.
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $text = (& pac code push 2>&1 | ForEach-Object { $_.ToString() }) -join "`n"
  $ErrorActionPreference = $prev
  Write-Host $text
  return $text
}

$configBefore = if (Test-Path $cfgPath) { [System.IO.File]::ReadAllText($cfgPath) } else { $null }
$out = Push-App
if ($configBefore -and -not (Test-Path $cfgPath)) { [System.IO.File]::WriteAllText($cfgPath, $configBefore, $utf8NoBom); Warn 'pac removed power.config.json - restored it' }

# Same app name already exists (power.config.json was recreated): bind to the existing app and update it in place.
if ($out -match 'ApplicationDisplayNameIsInUse' -and $out -match "Existing App: '([0-9a-fA-F-]{36})'") {
  $existing = $Matches[1]
  Warn "An app named '$DisplayName' already exists ($existing). Updating that app instead of creating a new one..."
  $raw = [System.IO.File]::ReadAllText($cfgPath).TrimStart([char]0xFEFF)
  if ($raw -match '"appId"\s*:') { $raw = [regex]::Replace($raw, '"appId"\s*:\s*(null|"[^"]*")', '"appId": "' + $existing + '"') }
  else { $raw = [regex]::Replace($raw, '^\s*\{', '{' + "`n  `"appId`": `"$existing`",", 1) }
  [System.IO.File]::WriteAllText($cfgPath, $raw, $utf8NoBom)   # no BOM, no re-serialisation
  Write-Host "    power.config.json now:`n$raw" -ForegroundColor DarkGray
  $out = Push-App
  if (-not (Test-Path $cfgPath)) { [System.IO.File]::WriteAllText($cfgPath, $raw, $utf8NoBom) }
}

# Last resort: binding to the old app did not work - publish under a new, dated name so you still get a working deployment.
if ($out -notmatch '(?i)pushed successfully' -and $out -match 'ApplicationDisplayNameIsInUse' -and (Test-Path $cfgPath)) {
  $newName = "$DisplayName " + (Get-Date -Format 'yyMMdd-HHmm')
  Warn "Could not update the existing app. Publishing as a NEW app named '$newName' (delete the old one later in make.powerapps.com)."
  $raw = [System.IO.File]::ReadAllText($cfgPath).TrimStart([char]0xFEFF)
  $raw = [regex]::Replace($raw, '"appId"\s*:\s*"[^"]*"', '"appId": null')
  $raw = [regex]::Replace($raw, '"appDisplayName"\s*:\s*"[^"]*"', '"appDisplayName": "' + $newName + '"')
  [System.IO.File]::WriteAllText($cfgPath, $raw, $utf8NoBom)
  $out = Push-App
}

# Only the free checks are blocked: publish the rest of the app instead of stopping.
if ($out -notmatch '(?i)pushed successfully' -and $out -match '(?i)AcpDlpPolicyEvaluation|DlpPolicy') {
  $named = @([regex]::Matches($out, '(?i)shared_[a-z0-9_.\-]+') | ForEach-Object { $_.Value.ToLower() } | Select-Object -Unique)
  $other = @($named | Where-Object { $_ -notmatch 'blast.*map.*free.*checks' })
  if ($named -and -not $other -and (Remove-FreeChecks)) {
    Warn 'A rule of your tenant blocks the connector "Blast Map Free Checks". Publishing the app again without it...'
    & npm run build
    if ($LASTEXITCODE -ne 0) { Run npx @('vite','build') }
    $out = Push-App
  }
}

if ($out -notmatch '(?i)pushed successfully' -and $out -match '(?i)AcpDlpPolicyEvaluation|DlpPolicy') {
  # A rule of your tenant blocks one or more connectors of this app. Only an admin can change that.
  $blocked = @([regex]::Matches($out, '(?i)shared_[a-z0-9_\-]+') | ForEach-Object { $_.Value.ToLower() } | Select-Object -Unique)
  Write-Host ''
  Warn 'PUBLISH WAS BLOCKED BY A CONNECTOR RULE OF YOUR TENANT (AcpDlpPolicyEvaluation).'
  if ($blocked) { Warn "Blocked connectors named in the message: $($blocked -join ', ')" } else { Warn 'The message above names the blocked connectors.' }
  Warn 'Where to allow them (Power Platform admin center, https://admin.powerplatform.microsoft.com):'
  Warn '  1. Manage > Environment groups > open the group of this environment > Rules > Advanced connector policies.'
  Warn '  2. Add connectors > tick the connectors named above > Save.'
  Warn '  3. Click "Apply changes" at the top left. Without this step nothing changes.'
  Warn '  If the environment is in no group: Security > Data and privacy > Advanced connector policies, and allow the connectors there.'
  Warn '  Custom connectors (names that start with shared_new or contain "blast-20map") are ruled by the classic Data policies on that same Security page. To publish without the free checks, add -NoFreeCheck.'
  Warn 'Then run this script again. Nothing else is wrong with the app.'
}
if ($out -notmatch '(?i)pushed successfully') {
  Restore-ConfigIfMissing
  throw "Publish failed (see the pac message above). Copy everything shown above and send it for diagnosis."
}

Save-ConfigBackup
$playUrl = if ($out -match '(https://apps\.powerapps\.com/play/\S+)') { $Matches[1] } else { $null }

# ---------- 7. Power Automate alert flow (optional, never stops the deployment) ----------
function Install-AlertFlow {
  Step 'Adding the Power Automate flow "Blast Map - Breach watch" (arrives turned OFF)'
  $manual = 'The app is published. You can add the flow later: Blast Map tab, "Download the flow".'
  $sol = (& pac solution list 2>&1 | ForEach-Object { $_.ToString() }) -join "`n"
  if ($LASTEXITCODE -ne 0) { Warn "Solutions could not be read (does this environment have Dataverse?). $manual"; return }
  if ($sol -match 'BlastMapBreachWatch' -and -not $ReplaceAlertFlow) { Ok 'The flow is already in this environment - left as it is, so your settings stay. Use -ReplaceAlertFlow to get the new version.'; return }

  $mail = $AlertTo
  if (-not $mail) {
    $me = (& pac auth who 2>&1 | ForEach-Object { $_.ToString() }) -join "`n"
    if ($me -match "[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}") { $mail = $Matches[0] }
  }
  if (-not $mail) { Warn "No alert address known. Run again with -AlertTo you@company.com. $manual"; return }
  $domains = if ($CompanyDomains) { $CompanyDomains } else { (($mail -split '[,;]')[0].Trim() -split '@')[-1] }

  New-Item -ItemType Directory -Force -Path $stateDir | Out-Null
  $zip = Join-Path $stateDir 'BlastMapBreachWatch.zip'
  $settings = Join-Path $stateDir 'BlastMapBreachWatch.settings.json'
  $link = if ($playUrl) { $playUrl } else { '' }
  $conns = @(Get-Connections)
  # Default: no key. The flow then has no Have I Been Pwned connection and does not check staff one by one (its reports say so).
  $keyed = [bool]$WithKeys
  if (-not $keyed -and ($AskToLock -or $DomainSearch)) { Warn 'The flow is added in the free setup. -AskToLock and the whole-domain check in the flow also need -WithKeys (your own Have I Been Pwned key).' }
  $domainApi = if ($keyed) { ($conns | Where-Object { $_.Api -like 'shared_*pwned*domain*' } | Select-Object -First 1).Api } else { $null }
  $searchApi = ($conns | Where-Object { $_.Api -like 'shared_*brand*web*search*' } | Select-Object -First 1).Api
  # A flow with custom connectors can be refused by an environment. Then the same flow is added without them.
  foreach ($withCustom in @($true, $false)) {
    if (-not $withCustom) { $domainApi = $null; $searchApi = $null }
    $o = (& node (Join-Path $PSScriptRoot 'build-alert-flow.mjs') $zip "--alertTo=$mail" "--domains=$domains" "--suppliers=$Suppliers" "--brands=$Brands" "--appUrl=$link" "--askToLock=$("$AskToLock".ToLower())" "--resultsSite=$ResultsSite" "--domainApi=$domainApi" "--searchApi=$searchApi" "--keyed=$("$keyed".ToLower())" 2>&1 | ForEach-Object { $_.ToString() }) -join "`n"
    if ($LASTEXITCODE -ne 0) { Warn "The flow could not be built: $o. $manual"; return }

    $refs = @(); $missing = @()
    $wanted = @(@('occ_office365','shared_office365'), @('occ_teams','shared_teams'))
    if ($keyed) {
      $wanted += ,@('occ_haveibeenpwned','shared_haveibeenpwnedip')
      if (-not $domainApi) { $wanted += ,@('occ_office365users','shared_office365users') } else { $wanted += ,@('occ_domain',$domainApi) }
    }
    # The news pages of the Dashboard are read through the RSS connector too.
    if ($Brands -or $ResultsSite) { $wanted += ,@('occ_rss','shared_rss') }
    if ($Brands -and $searchApi) { $wanted += ,@('occ_search',$searchApi) }
    if ($ResultsSite) { $wanted += ,@('occ_sharepoint','shared_sharepointonline') }
    if ($keyed -and $AskToLock) { $wanted += ,@('occ_approvals','shared_approvals'); $wanted += ,@('occ_entra','shared_azuread') }
    foreach ($r in $wanted) {
      $hit = $conns | Where-Object { $_.Api -eq $r[1] } | Select-Object -First 1
      if ($hit) { $refs += [ordered]@{ LogicalName = $r[0]; ConnectionId = $hit.Id; ConnectorId = "/providers/Microsoft.PowerApps/apis/$($r[1])" } } else { $missing += $r[1] }
    }
    if ($missing) {
      Warn 'The flow was NOT added because these connections do not exist yet. Create them, then run this script again:'
      $missing | ForEach-Object { Warn "   https://make.powerapps.com/environments/$EnvironmentId/connections/available?apiName=$_" }
      return
    }
    [System.IO.File]::WriteAllText($settings, (ConvertTo-Json -Depth 5 -InputObject ([ordered]@{ EnvironmentVariables = @(); ConnectionReferences = @($refs) })), $utf8NoBom)
    $o = (& pac solution import --path $zip --settings-file $settings 2>&1 | ForEach-Object { $_.ToString() }) -join "`n"
    $good = ($LASTEXITCODE -eq 0 -and $o -notmatch '(?im)^\s*error')
    if ($good) { break }
    if (-not ($withCustom -and ($domainApi -or $searchApi))) { Warn "The flow import failed:`n$o`n$manual"; return }
    Warn 'The flow with the custom connectors was refused. Trying again without them: staff are then checked one by one, and social accounts are searched in the app only.'
  }
  Ok "Flow added. Alerts go to $mail, company domain $domains."
  if (-not $keyed) { Ok 'It needs no key. It does not check staff email addresses one by one, and every report says so.' }
  Ok "Turn it on: https://make.powerautomate.com/environments/$EnvironmentId/solutions -> Blast Map - Breach watch"
}
if (-not $SkipAlertFlow) {
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { Install-AlertFlow } catch { Warn "The alert flow step failed: $($_.Exception.Message). The app itself is published." }
  $ErrorActionPreference = $prev
}

# ---------- 7b. Flow that a classic Copilot Studio agent calls (optional) ----------
function Install-AnswerFlow {
  Step 'Adding the flow "Blast Map - Answers for the agent" (for a classic agent, no AI)'
  $sol = (& pac solution list 2>&1 | ForEach-Object { $_.ToString() }) -join "`n"
  if ($LASTEXITCODE -ne 0) { Warn 'Solutions could not be read, so this flow was not added.'; return }
  if ($sol -match 'BlastMapAnswers' -and -not $ReplaceAlertFlow) { Ok 'It is already in this environment - left as it is.'; return }
  $sp = @(Get-Connections) | Where-Object { $_.Api -eq 'shared_sharepointonline' } | Select-Object -First 1
  if (-not $sp) { Warn "Create a SharePoint connection, then run this script again: https://make.powerapps.com/environments/$EnvironmentId/connections/available?apiName=shared_sharepointonline"; return }
  New-Item -ItemType Directory -Force -Path $stateDir | Out-Null
  $zip = Join-Path $stateDir 'BlastMapAnswers.zip'; $settings = Join-Path $stateDir 'BlastMapAnswers.settings.json'
  $link = if ($playUrl) { $playUrl } else { '' }
  $o = (& node (Join-Path $PSScriptRoot 'build-alert-flow.mjs') $zip '--kind=answers' '--alertTo=a@example.com' '--domains=example.com' "--appUrl=$link" "--resultsSite=$ResultsSite" 2>&1 | ForEach-Object { $_.ToString() }) -join "`n"
  if ($LASTEXITCODE -ne 0) { Warn "The flow could not be built: $o"; return }
  $ref = [ordered]@{ LogicalName = 'occ_sharepoint'; ConnectionId = $sp.Id; ConnectorId = '/providers/Microsoft.PowerApps/apis/shared_sharepointonline' }
  [System.IO.File]::WriteAllText($settings, (ConvertTo-Json -Depth 5 -InputObject ([ordered]@{ EnvironmentVariables = @(); ConnectionReferences = @($ref) })), $utf8NoBom)
  $o = (& pac solution import --path $zip --settings-file $settings 2>&1 | ForEach-Object { $_.ToString() }) -join "`n"
  if ($LASTEXITCODE -ne 0 -or $o -match '(?im)^\s*error') { Warn "The flow import failed:`n$o"; return }
  Ok 'Flow added. Turn it on, then follow copilot/CLASSIC-AGENT.md.'
}
if ($ResultsSite) {
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { Install-AnswerFlow } catch { Warn "The answer flow step failed: $($_.Exception.Message). The app itself is published." }
  $ErrorActionPreference = $prev
}

if ($dashboardLater) { Warn 'DASHBOARD: turn on the flow "Blast Map - Breach watch", run it once, then run this same command again without -ReplaceAlertFlow. That connects the Dashboard tab.' }

# ---------- 8. MCP connector for Copilot Studio (optional, never stops the deployment) ----------
function Install-Mcp {
  Step 'Adding the connector "Blast Map MCP" for Copilot Studio'
  $have = (& pac connector list 2>&1 | ForEach-Object { $_.ToString() }) -join "`n"
  if ($LASTEXITCODE -ne 0) { Warn 'Custom connectors could not be read (does this environment have Dataverse?). The MCP connector was not added.'; return }
  if ($have -match '(?i)blast.{0,6}map.{0,6}mcp') { Ok 'It is already in this environment - left as it is.' }
  else {
    New-Item -ItemType Directory -Force -Path $stateDir | Out-Null
    $csx = Join-Path $stateDir 'blast-map-mcp.csx'
    $link = if ($playUrl) { $playUrl } else { '' }
    [System.IO.File]::WriteAllText($csx, [System.IO.File]::ReadAllText((Join-Path $root 'connector/blast-map-mcp.csx')).Replace('__APP_URL__', $link), $utf8NoBom)
    $o = (& pac connector create --api-definition-file (Join-Path $root 'connector/blast-map-mcp.swagger.json') --api-properties-file (Join-Path $root 'connector/blast-map-mcp.properties.json') --script-file $csx 2>&1 | ForEach-Object { $_.ToString() }) -join "`n"
    if ($LASTEXITCODE -ne 0 -or $o -match '(?im)^\s*error') { Warn "The MCP connector could not be added: $o"; return }
    Ok 'Connector added.'
  }
  Ok 'Next: open https://copilotstudio.microsoft.com and follow copilot/README.md (create the agent, add the tool, type your keys).'
}
if ($Copilot) {
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { Install-Mcp } catch { Warn "The MCP step failed: $($_.Exception.Message). The app itself is published." }
  $ErrorActionPreference = $prev
}

Write-Host "`nDone. App published." -ForegroundColor Green
if ($script:freeOff) { Warn "Not everything is on yet: the Dashboard works without $($script:freeOff -join ', '). Run this script again in 15 minutes to add them." }
if ($playUrl) { Write-Host "Open it: $playUrl" -ForegroundColor Green }
Write-Host "Or from https://make.powerapps.com/environments/$EnvironmentId/apps  (look for '$DisplayName')." -ForegroundColor Green
Write-Host 'No key and no fee for this tool. Microsoft licences still apply: Power Apps Premium for code apps, and premium or custom connectors in Power Automate.' -ForegroundColor Gray
Write-Host 'First launch: approve the connector consent prompts. You need Power Platform admin (or Environment admin) rights for the admin connectors to return data.' -ForegroundColor Gray
Write-Host 'Keep power.config.json - it links this folder to the published app for future updates.' -ForegroundColor Gray
Write-Host 'Copilot Studio agents: discovered tenant-wide through the Power Platform for Admins V2 connector. To TRANSFER an agent: your connection account needs System Administrator in the agent environment, and the new owner must be a MEMBER of that environment with a Copilot licence (add them first in the admin center; System Customizer only if that still fails).' -ForegroundColor Gray
