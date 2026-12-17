<#
.SYNOPSIS
  Zero-touch deploy of "Camera Recorder" (Power Apps code app, SharePoint edition) to a Power Platform environment.

.DESCRIPTION
  Asks only for the target environment (or pass -EnvironmentId); one more OPTIONAL question (the SharePoint site for
  the recordings) can be answered with Enter. Installs missing prerequisites, signs you in,
  wires up the connectors the app needs, builds, publishes with `pac code push` and puts a shortcut on your desktop.
  NO Azure app registration is used: the app runs with each signed-in user's own connections.

  Connectors wired up:
    - SharePoint             (shared_sharepointonline)     REQUIRED  stores the recordings as write-once records
    - Office 365 Users       (shared_office365users)       optional  your name / email (owner, watermark)
    - Office 365 Outlook     (shared_office365)            optional  "Email link" from the Share menu

.PARAMETER EnvironmentId      Target environment GUID (the part after /environments/ in the maker portal URL). Prompted if omitted.
.PARAMETER DisplayName        App display name.
.PARAMETER SkipPrereqInstall  Don't try to install Node.js / Power Platform CLI automatically.
.PARAMETER SiteUrl            Optional. NOT baked into the app any more. The storage site is one environment setting
                              (Dataverse environment variable vr_CameraRecorderSiteUrl) that an administrator enters ONCE
                              in the app ("Admin setup") or in the solution import dialog. -SiteUrl only (a) pre-selects
                              that address in the Admin setup of THIS environment and (b) is used to attach SharePoint.
.PARAMETER SolutionName       Optional. Solution the app is published into (default 'CameraRecorder'), so that it can be
                              exported and imported into another tenant. Best effort: used when this pac version supports
                              'pac code push --solutionName' and the solution exists; otherwise add the app to a solution
                              in make.powerapps.com > Solutions > Add existing > App > Code app.
.PARAMETER LibraryName        Optional. Library name the Admin setup proposes. Default 'Camera Recordings'.
.PARAMETER RetentionLabel     Optional. Name of a published Purview retention label. The app applies it to every saved
                              recording (best effort). Real enforcement belongs in Purview policies and SharePoint permissions.
.PARAMETER NoDesktopShortcut  Don't create the "Camera Recorder" desktop shortcut.
.PARAMETER NoBackgroundRemoval  Leave the background-replacement files (about 10 MB) out; Testimonial mode uses its Studio frame.
.PARAMETER LogoPath           Optional. Your organisation's official logo file (.svg or .png). Copied to src\brand\logo.<ext> before the build.
.PARAMETER BrandName          Optional. Organisation name shown in the app ("<BrandName> Camera Recorder"). Written to src\brand\brand.json.
                              Without -LogoPath / -BrandName the files already in src\brand are used as they are.

.EXAMPLE
  ./scripts/Deploy-CameraRecorder.ps1
.EXAMPLE
  ./scripts/Deploy-CameraRecorder.ps1 -EnvironmentId 00000000-0000-0000-0000-000000000000
.EXAMPLE
  ./scripts/Deploy-CameraRecorder.ps1 -SiteUrl https://contoso.sharepoint.com/sites/Compliance -RetentionLabel 'Record 7 years'
.EXAMPLE
  ./scripts/Deploy-CameraRecorder.ps1 -LogoPath C:\Brand\company-logo.svg -BrandName 'Contoso'
#>
[CmdletBinding()]
param(
  [string]$EnvironmentId,
  [string]$DisplayName = 'Camera Recorder',
  [string]$SiteUrl,
  [string]$SolutionName = 'CameraRecorder',
  [string]$LibraryName = 'Camera Recordings',
  [string]$RetentionLabel,
  [switch]$SkipPrereqInstall,
  [switch]$NoDesktopShortcut,
  [string]$LogoPath,
  [string]$BrandName,
  [switch]$NoBackgroundRemoval
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
# Resolve a relative -LogoPath against the folder the script was started from, before changing directory.
if ($LogoPath) {
  if (-not (Test-Path -LiteralPath $LogoPath -PathType Leaf)) { throw "Logo file not found: $LogoPath" }
  $LogoPath = (Resolve-Path -LiteralPath $LogoPath).Path
}
Set-Location $root

function Step($m) { Write-Host "`n==> $m" -ForegroundColor Cyan }
function Ok($m)   { Write-Host "    $m" -ForegroundColor Green }
function Warn($m) { Write-Host "    $m" -ForegroundColor Yellow }
function Have($c) { [bool](Get-Command $c -ErrorAction SilentlyContinue) }
function Run {
  param([string]$Exe, [string[]]$Args_)
  & $Exe @Args_
  if ($LASTEXITCODE -ne 0) { throw "'$Exe $($Args_ -join ' ')' failed (exit $LASTEXITCODE)" }
}

# ---------- 1. prerequisites ----------
Step 'Checking prerequisites'
if (-not (Have 'node')) {
  if ($SkipPrereqInstall) { throw 'Node.js is required (https://nodejs.org).' }
  if (Have 'winget') {
    Warn 'Installing Node.js LTS via winget...'
    winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
    $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
  }
  else { throw 'Node.js not found and winget unavailable. Install Node.js LTS and re-run.' }
}
if (-not (Have 'node')) { throw 'Node.js was installed but is not on PATH yet. Close this window, double-click Deploy.cmd again.' }
Ok "node $(node --version)"

if (-not (Have 'pac')) {
  if ($SkipPrereqInstall) { throw 'Power Platform CLI (pac) is required.' }
  if (Have 'dotnet') {
    Warn 'Installing Power Platform CLI via dotnet tool...'
    dotnet tool install --global Microsoft.PowerApps.CLI.Tool
    $env:Path += ";$HOME\.dotnet\tools"
  }
  elseif (Have 'winget') {
    Warn 'Installing Power Platform CLI via winget...'
    winget install -e --id Microsoft.PowerAppsCLI --accept-source-agreements --accept-package-agreements
    $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
  }
  else { throw 'pac not found. Install: https://aka.ms/PowerAppsCLI' }
}
if (-not (Have 'pac')) { throw 'pac was installed but is not on PATH yet. Close this window, double-click Deploy.cmd again.' }
Ok 'Power Platform CLI present'

# ---------- 2. sign in ----------
Step 'Signing in (a browser window opens; use your work account)'
$who = (& pac auth who 2>&1) | Out-String
if ($who -notmatch 'Tenant|User') { Run pac @('auth','create') } else { Ok 'Existing pac profile found' }

# ---------- 3. choose environment ----------
Step 'Choosing target environment'
if (-not $EnvironmentId) {
  $list = (& pac env list 2>&1) | Out-String
  Write-Host $list
  $EnvironmentId = Read-Host 'Enter the Environment ID (GUID) to deploy to'
}
$EnvironmentId = "$EnvironmentId".Trim().Trim('{','}')
if ($EnvironmentId -notmatch '^[0-9a-fA-F-]{36}$') { throw "'$EnvironmentId' is not a valid environment GUID." }
Run pac @('env','select','--environment',$EnvironmentId)
Ok "Target: $EnvironmentId"

# ---------- 3b. storage is NOT asked here ----------
# Where recordings are saved is ONE setting of the environment (Dataverse environment variable vr_CameraRecorderSiteUrl).
# An administrator enters it once inside the app, or in the solution import dialog. -SiteUrl is only a suggestion.
$SiteUrl = "$SiteUrl".Trim().Trim('"').Trim("'")
if ($SiteUrl) {
  if ($SiteUrl -notmatch '^(?i)https://') { $SiteUrl = 'https://' + ($SiteUrl -replace '^(?i)http://','') }
  # keep only the site part of a pasted page address: https://host/sites/name (or /teams/name, or the root site)
  if ($SiteUrl -match '^(?i)(https://[a-z0-9.\-]+)(/(?:sites|teams)/[^/?#]+)?') { $SiteUrl = $Matches[1] + $Matches[2] }
  else { throw "'$SiteUrl' does not look like a SharePoint site address (https://<tenant>.sharepoint.com/sites/<name>)." }
  $SiteUrl = [System.Uri]::UnescapeDataString($SiteUrl)
}
$LibraryName = ("$LibraryName" -replace '[~"#%&*:<>?/\\{|}]+',' ').Trim().Trim('.')
if (-not $LibraryName) { $LibraryName = 'Camera Recordings' }
$RetentionLabel = "$RetentionLabel".Trim()
if ($SiteUrl) { Ok "Suggested site for the one-time Admin setup: $SiteUrl (nothing is baked into the app)" }
else { Ok 'Storage site: entered ONCE by an administrator in the app (Admin setup) - nobody else is ever asked.' }
if ($RetentionLabel) { Ok "Retention label applied after each save (best effort): $RetentionLabel" }

# ---------- 4. install + init ----------
Step 'Installing npm packages'
Run npm @('install','--no-audit','--no-fund')

Step 'Initialising code app'
$cfgPath   = Join-Path $root 'power.config.json'
$stateDir  = Join-Path (Join-Path $root '.deploy-state') $EnvironmentId     # per-environment: each environment has its own app id + connections
$cfgBackup = Join-Path $stateDir 'power.config.json'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)   # pac (Node) cannot parse a BOM

function Read-Config { if (Test-Path $cfgPath) { return [System.IO.File]::ReadAllText($cfgPath).TrimStart([char]0xFEFF) } return $null }
function Save-ConfigBackup { if (Test-Path $cfgPath) { New-Item -ItemType Directory -Force -Path $stateDir | Out-Null; Copy-Item $cfgPath $cfgBackup -Force } }
function Restore-ConfigIfMissing { if (-not (Test-Path $cfgPath) -and (Test-Path $cfgBackup)) { Copy-Item $cfgBackup $cfgPath -Force; Warn 'Restored power.config.json from .deploy-state' } }

# If the folder was last used for a DIFFERENT environment, park that environment's files so they do not leak into this deployment.
if (Test-Path $cfgPath) {
  $otherEnv = $null
  try { $otherEnv = ((Read-Config) | ConvertFrom-Json).environmentId } catch { }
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
if (-not (Test-Path $cfgPath)) {
  Run pac @('code','init','--displayName',$DisplayName)
} else { Ok 'power.config.json exists - reusing' }
# A BOM in power.config.json breaks pac: rewrite the file without one if needed.
if (Test-Path $cfgPath) {
  $bytes = [System.IO.File]::ReadAllBytes($cfgPath)
  if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) {
    [System.IO.File]::WriteAllText($cfgPath, (Read-Config), $utf8NoBom)
    Warn 'Removed a byte-order mark from power.config.json'
  }
}
Save-ConfigBackup

# ---------- 5. connectors ----------
Step 'Wiring connectors (uses YOUR connections - no app registration)'
Write-Host '    Every user signs in to the connectors with THEIR OWN account. Never use a shared or service connection:' -ForegroundColor Gray
Write-Host '    SharePoint records who created each file from the connection, so a shared one would make every recording look like' -ForegroundColor Gray
Write-Host '    it came from the same person and would bypass each user''s own SharePoint permissions.' -ForegroundColor Gray
$needed = @(
  @{ Label = 'SharePoint (stores the recordings)';                     Apis = @('shared_sharepointonline');    Link = 'shared_sharepointonline' },
  @{ Label = 'Office 365 Users (optional: your name on recordings)';   Apis = @('shared_office365users');      Link = 'shared_office365users'; Optional = $true },
  @{ Label = 'Office 365 Outlook (optional: email a recording link)';  Apis = @('shared_office365');           Link = 'shared_office365';      Optional = $true }
)

function Get-Connections {
  $out = (& pac connection list 2>&1) | Out-String
  foreach ($line in ($out -split "`n")) {
    if ($line -match '(?i)\b([0-9a-f]{32}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\b.*?(shared_[a-z0-9_\-]+)') {
      [pscustomobject]@{ Id = $Matches[1]; Api = $Matches[2].ToLower() }
    } elseif ($line -match '(?i)(shared_[a-z0-9_\-]+).*?\b([0-9a-f]{32}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\b') {
      [pscustomobject]@{ Id = $Matches[2]; Api = $Matches[1].ToLower() }
    }
  }
}

function Find-Connection($n, $conns) {
  foreach ($a in $n.Apis) {
    $hit = $conns | Where-Object { $_.Api -eq $a } | Select-Object -First 1
    if ($hit) { return [pscustomobject]@{ Api = $a; Id = $hit.Id } }
  }
  return $null
}

$attempt = 0
$offeredOptional = $false
while ($true) {
  $conns = @(Get-Connections)
  Write-Host ''
  $missing = @()
  $missingOptional = @()
  foreach ($n in $needed) {
    if ($n.Skipped) { Write-Host "    [skipped] $($n.Label)" -ForegroundColor DarkGray; continue }
    if (Find-Connection $n $conns) { Write-Host "    [  OK  ]  $($n.Label)" -ForegroundColor Green }
    elseif ($n.Optional) { Write-Host "    [  --  ]  $($n.Label) - not created (fine to skip)" -ForegroundColor DarkGray; $missingOptional += $n }
    else { Write-Host "    [MISSING] $($n.Label)" -ForegroundColor Red; $missing += $n }
  }
  if (-not $missing) { break }

  Write-Host ''
  Warn 'This connection must be created once (OAuth sign-in cannot be scripted):'
  $missing | ForEach-Object { Warn "   - $($_.Label)" }
  Warn 'Opening your browser. On each page click "Create" / "+ New connection" and sign in with your work account.'
  $base = "https://make.powerapps.com/environments/$EnvironmentId/connections"
  $toOpen = @($missing)
  if (-not $offeredOptional) { $toOpen += $missingOptional; $offeredOptional = $true }   # offer the optional ones in the same go, once
  foreach ($n in $toOpen) { Start-Process "$base/available?apiName=$($n.Link)" }

  $ans = Read-Host 'Press Enter when done to re-check (or type S to skip the missing ones - the app then runs in Local mode)'
  if ($ans -match '^[sS]') {
    foreach ($n in $missing) { $n.Skipped = $true; Warn "Skipped $($n.Label) - the app will keep recordings on the device only." }
    $attempt = 0
    continue
  }
  $attempt = $attempt + 1
  if ($attempt -ge 10) { throw 'Connections still missing after 10 checks.' }
}

$connsNow = @(Get-Connections)
foreach ($n in $needed) {
  if ($n.Skipped) { continue }
  $c = Find-Connection $n $connsNow
  if ($c) {
    $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    $out = (& pac code add-data-source -a $c.Api -c $c.Id 2>&1) | Out-String
    $code = $LASTEXITCODE
    $ErrorActionPreference = $prev
    if ($code -eq 0) { Ok "$($n.Label): added ($($c.Api))" }
    elseif ($out -match '(?i)already') { Ok "$($n.Label): already added" }
    elseif ($c.Api -eq 'shared_sharepointonline' -and $SiteUrl) {
      # Some pac versions only accept SharePoint in its tabular form (dataset = site, table = library). The app itself
      # only uses the connector ACTIONS (create file, get file content, send an HTTP request), which that form brings along.
      Warn 'SharePoint was not accepted as a plain connector - retrying in tabular form (site + library).'
      $ErrorActionPreference = 'Continue'
      $out2 = (& pac code add-data-source -a $c.Api -c $c.Id -d $SiteUrl -t $LibraryName 2>&1) | Out-String
      $code2 = $LASTEXITCODE
      $ErrorActionPreference = $prev
      if ($code2 -eq 0 -or $out2 -match '(?i)already') { Ok "$($n.Label): added in tabular form" }
      else {
        Warn "$($n.Label): could not add - $($out.Trim())"
        Warn "   tabular retry: $($out2.Trim())"
        Warn "   If the library '$LibraryName' does not exist on the site yet, create it (or start the app once from 'npm run dev'), then run this script again."
      }
    }
    else {
      Warn "$($n.Label): could not add - $($out.Trim())"
      if ($c.Api -eq 'shared_sharepointonline') { Warn '   Tip: run the script again and answer the site question (or pass -SiteUrl) - SharePoint is then added in its tabular form.' }
    }
  }
}

# ---------- 5-verify. did SharePoint arrive WITH its actions? ----------
# A plain add can report success and still attach only the connection (no CreateFile / GetDataSets / HttpRequest in the
# generated schema). The app copes (it carries its own definitions of these actions), but the generated ones are better,
# so the add is repeated in the tabular form, which brings the actions along. The site asked for here is ONLY used for
# that binding: it does not become the place recordings are stored (that is -SiteUrl / the choice inside the app).
function Get-SchemaFiles {
  $found = @()
  foreach ($d in @((Join-Path $root '.power'), (Join-Path $root 'src\generated'))) {
    if (Test-Path $d) { $found += @(Get-ChildItem -Path $d -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^dataSourcesInfo\.(ts|js)$' }) }
  }
  return $found
}
function Get-SharePointState {
  $cfgText = Read-Config
  $inConfig = [bool]($cfgText -and ($cfgText -match '(?i)shared_sharepointonline'))
  $text = ''
  $files = @(Get-SchemaFiles)
  foreach ($f in $files) { $text += [System.IO.File]::ReadAllText($f.FullName) + "`n" }
  $ops = @()
  foreach ($o in @('CreateFile','GetDataSets','HttpRequest','GetFileContentByPath','GetFileContent','GetFileMetadataByPath','ListFolder','GetAllTables')) {
    if ($text -match ('(?i)\b' + $o + '(V\d+)?\b')) { $ops += $o }
  }
  $mentions = [bool]($text -match '(?i)sharepoint')
  $complete = ($ops -contains 'CreateFile') -and (($ops -contains 'GetDataSets') -or ($ops -contains 'HttpRequest'))
  return New-Object PSObject -Property @{ InConfig = $inConfig; Files = $files; Ops = $ops; Mentions = $mentions; Complete = $complete }
}
function Show-SharePointState($st) {
  if ($st.Files.Count -gt 0) { foreach ($f in $st.Files) { Write-Host "    schema file: $($f.FullName.Substring($root.Length + 1)) ($($f.Length) bytes)" -ForegroundColor Gray } }
  else { Write-Host '    schema file: none generated (no dataSourcesInfo.ts under .power or src\generated)' -ForegroundColor Gray }
  if ($st.InConfig) { Write-Host '    power.config.json: lists shared_sharepointonline' -ForegroundColor Gray } else { Write-Host '    power.config.json: does NOT list shared_sharepointonline' -ForegroundColor Yellow }
  if ($st.Ops.Count -gt 0) { Write-Host "    SharePoint actions in the schema: $($st.Ops -join ', ')" -ForegroundColor Gray } else { Write-Host '    SharePoint actions in the schema: none' -ForegroundColor Yellow }
}
function Add-SharePointTabular($connId, $site, $table) {
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $o = (& pac code add-data-source -a shared_sharepointonline -c $connId -d $site -t $table 2>&1) | Out-String
  $c = $LASTEXITCODE
  $ErrorActionPreference = $prev
  if ($c -eq 0 -or $o -match '(?i)already') { Ok "SharePoint added in tabular form ($site > $table)"; return $true }
  Warn "Tabular add with '$table' did not work: $($o.Trim())"
  return $false
}
$script:SpSummary = $null
$spNeed = $needed | Where-Object { $_.Apis -contains 'shared_sharepointonline' } | Select-Object -First 1
$spConn = $null
if ($spNeed -and -not $spNeed.Skipped) { $spConn = Find-Connection $spNeed $connsNow }
if ($spConn) {
  Step 'Checking that SharePoint came with its actions'
  $spState = Get-SharePointState
  Show-SharePointState $spState
  if (-not $spState.Complete) {
    Warn 'SharePoint is attached, but its file actions are not in the generated schema. Adding it again in the tabular form.'
    $bindSite = $SiteUrl
    if (-not $bindSite) {
      Write-Host ''
      Write-Host '    One more question, only to attach SharePoint properly: the address of ANY SharePoint site you can open,' -ForegroundColor Yellow
      Write-Host '    for example https://yourtenant.sharepoint.com/sites/YourTeam. It is NOT where recordings are stored -' -ForegroundColor Yellow
      Write-Host '    you still choose that inside the app. Press Enter to skip.' -ForegroundColor Yellow
      $bindSite = Read-Host 'Any SharePoint site URL (binding only)'
      $bindSite = "$bindSite".Trim().Trim('"').Trim("'")
      if ($bindSite) {
        if ($bindSite -notmatch '^(?i)https://') { $bindSite = 'https://' + ($bindSite -replace '^(?i)http://','') }
        if ($bindSite -match '^(?i)(https://[a-z0-9.\-]+)(/(?:sites|teams)/[^/?#]+)?') { $bindSite = [System.Uri]::UnescapeDataString($Matches[1] + $Matches[2]) }
        else { Warn "'$bindSite' does not look like a SharePoint site address - skipping the tabular add."; $bindSite = '' }
      }
    }
    if ($bindSite) {
      $tables = @()
      if ($SiteUrl) { $tables += $LibraryName }
      $tables += @('Documents', 'Shared Documents')
      $done = $false
      foreach ($t in ($tables | Select-Object -Unique)) { if (-not $done) { $done = Add-SharePointTabular $spConn.Id $bindSite $t } }
      if (-not $done) {
        $t2 = Read-Host "Name of any document library on that site (press Enter to skip)"
        if ("$t2".Trim()) { $done = Add-SharePointTabular $spConn.Id $bindSite "$t2".Trim() }
      }
    }
    $spState = Get-SharePointState
    if (-not $spState.Complete) {
      # Newer toolchains ship an npm CLI ("npx power-apps add-data-source"). Use it only when it is already installed.
      $npmCli = Join-Path $root 'node_modules\.bin\power-apps.cmd'
      if (Test-Path $npmCli) {
        Warn 'Trying the npm power-apps CLI as well.'
        $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
        $o3 = (& $npmCli add-data-source -a shared_sharepointonline -c $spConn.Id 2>&1) | Out-String
        $ErrorActionPreference = $prev
        Write-Host "    $($o3.Trim())" -ForegroundColor Gray
        $spState = Get-SharePointState
      }
    }
    Write-Host '    After the retry:' -ForegroundColor Gray
    Show-SharePointState $spState
  }
  if ($spState.Complete) { Ok "SharePoint is bound with its actions: $($spState.Ops -join ', ')" }
  elseif ($spState.InConfig) {
    Warn 'SharePoint is attached WITHOUT generated actions. The app then uses its own built-in definitions of the SharePoint'
    Warn 'actions (shown as "builtin" under Diagnostics). If the app shows "SharePoint is connected but its actions were not'
    Warn 'added to this app", run this script again and give a site address at the question above.'
  }
  else {
    Warn 'SharePoint did NOT end up in power.config.json - the app will say "SharePoint is not connected to this app".'
    Warn 'Run this script again; if it repeats, send us power.config.json, the .power folder listing and "pac --version".'
  }
  $script:SpSummary = $spState
  if (-not $spState.Complete -and -not $spState.InConfig) {
    Write-Host ''
    Write-Host 'STOPPING: SharePoint is not attached to this app, so the published app could not save anything.' -ForegroundColor Red
    Write-Host '  "pac code add-data-source" reported success, but neither power.config.json nor the generated schema lists SharePoint.' -ForegroundColor Red
    Write-Host '  Run this script again and, at the question "Any SharePoint site URL (binding only)", paste the address of a site you can open.' -ForegroundColor Red
    Write-Host '  If it stops here again, send us: power.config.json, a file listing of the .power folder, "pac --version" and this console output.' -ForegroundColor Red
    throw 'SharePoint data source missing - nothing was published.'
  }
}

# ---------- 5-dataverse. the organisation-wide setting lives in Dataverse environment variables ----------
# The app READS vr_CameraRecorderSiteUrl / vr_CameraRecorderLibrary / vr_CameraRecorderRetentionLabel for every user and
# lets an administrator WRITE them once (Admin setup). No extra connection is needed: these are tables of this environment.
Step 'Adding the Dataverse tables for the one-time Admin setup (environment variables)'
$script:DvAdded = @()
foreach ($tbl in @('environmentvariabledefinition','environmentvariablevalue','role')) {
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $o = (& pac code add-data-source -a dataverse -t $tbl 2>&1) | Out-String
  $c = $LASTEXITCODE
  $ErrorActionPreference = $prev
  if ($c -eq 0 -and $o -notmatch '(?i)\berror\b|not found|failed') { Ok "Dataverse table '$tbl' added"; $script:DvAdded += $tbl }
  elseif ($o -match '(?i)already') { Ok "Dataverse table '$tbl' already added"; $script:DvAdded += $tbl }
  elseif ($tbl -eq 'role') { Warn "Dataverse table 'role' not added (optional: the app then finds out by trying whether a user may run the Admin setup)." }
  else { Warn "Could not add Dataverse table '$tbl': $($o.Trim())" }
}
if (($script:DvAdded -contains 'environmentvariabledefinition') -and ($script:DvAdded -contains 'environmentvariablevalue')) {
  Ok 'One-time Admin setup is available: the first administrator who opens the app chooses the site for everyone.'
} else {
  Warn 'The environment-variable tables are missing: the app still works, but each user is asked where to save (no central setting).'
}

# ---------- 5-list. what the build will contain ----------
Step 'Data sources the build will contain'
$cfgNow = Read-Config
if ($cfgNow) {
  $apis = [regex]::Matches($cfgNow, '(?i)shared_[a-z0-9_]+') | ForEach-Object { $_.Value.ToLower() } | Select-Object -Unique
  Write-Host "    power.config.json connectors: $(@($apis) -join ', ')" -ForegroundColor Gray
} else { Warn 'power.config.json is missing.' }
foreach ($f in @(Get-SchemaFiles)) {
  $t = [System.IO.File]::ReadAllText($f.FullName)
  $keys = [regex]::Matches($t, '(?m)^\s{2,4}["'']?([A-Za-z0-9_ ]+)["'']?\s*:\s*\{') | ForEach-Object { $_.Groups[1].Value } | Select-Object -Unique -First 30
  Write-Host "    $($f.FullName.Substring($root.Length + 1)): $(@($keys) -join ', ')" -ForegroundColor Gray
}
if (@(Get-SchemaFiles).Count -eq 0) { Warn 'No dataSourcesInfo.ts was generated (.power / src\generated). The app relies on power.config.json and its built-in SharePoint actions.' }

# ---------- 5a. storage preset (baked into the build) ----------
Step 'Writing the storage preset'
$storagePath = Join-Path $root 'src\config\storage.json'
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $storagePath) | Out-Null
# siteUrl stays EMPTY on purpose: the site is an environment setting, not part of the package (it must survive export / import).
$storage = [ordered]@{ siteUrl = ''; libraryName = $LibraryName; retentionLabel = $RetentionLabel; suggestSiteUrl = $SiteUrl }
[System.IO.File]::WriteAllText($storagePath, ($storage | ConvertTo-Json -Depth 3), (New-Object System.Text.UTF8Encoding($false)))   # no BOM
Ok 'src\config\storage.json: no site baked in (set once in the app by an administrator)'

# ---------- 5b. branding (optional) ----------
$brandDir = Join-Path $root 'src\brand'
if ($LogoPath -or $BrandName) {
  Step 'Applying branding'
  New-Item -ItemType Directory -Force -Path $brandDir | Out-Null
  if ($LogoPath) {
    $logoExt = [System.IO.Path]::GetExtension($LogoPath).ToLowerInvariant()
    if ($logoExt -ne '.svg' -and $logoExt -ne '.png') { throw 'The logo must be an .svg or .png file.' }
    # Remove the placeholder (and any earlier logo) so exactly one logo file is packaged. The mark falls back to the logo.
    foreach ($old in @('logo.svg', 'logo.png', 'logo-mark.svg', 'logo-mark.png')) {
      $oldPath = Join-Path $brandDir $old
      if (Test-Path $oldPath) { Remove-Item $oldPath -Force }
    }
    Copy-Item -LiteralPath $LogoPath -Destination (Join-Path $brandDir ('logo' + $logoExt)) -Force
    Ok "Logo copied to src\brand\logo$logoExt"
  }
  if ($BrandName) {
    $brandJson = Join-Path $brandDir 'brand.json'
    $brand = $null
    if (Test-Path $brandJson) {
      try { $brand = [System.IO.File]::ReadAllText($brandJson).TrimStart([char]0xFEFF) | ConvertFrom-Json } catch { $brand = $null }
    }
    if (-not $brand) {
      $brand = New-Object PSObject
      $brand | Add-Member -NotePropertyName appName -NotePropertyValue 'Camera Recorder'
      $brand | Add-Member -NotePropertyName footerText -NotePropertyValue ''
      Warn 'src\brand\brand.json was missing or unreadable - created a new one without colours (the neutral theme is used until you add primary / primaryDark / accent).'
    }
    if ($brand.PSObject.Properties['orgName']) { $brand.orgName = $BrandName }
    else { $brand | Add-Member -NotePropertyName orgName -NotePropertyValue $BrandName }
    [System.IO.File]::WriteAllText($brandJson, ($brand | ConvertTo-Json -Depth 5), (New-Object System.Text.UTF8Encoding($false)))
    Ok "Organisation name set to '$BrandName' in src\brand\brand.json"
  }
} elseif (Test-Path (Join-Path $brandDir 'brand.json')) {
  Write-Host '    Branding: using the files already in src\brand (pass -LogoPath / -BrandName to change them).' -ForegroundColor Gray
}

# ---------- 6. build + publish ----------
Step 'Building'
# pac sometimes generates TypeScript that does not compile. The app does not import src/generated, so the
# type-check ignores it; if the strict build still fails, fall back to a plain bundle.
# Testimonial mode: background replacement (MediaPipe, Apache-2.0) is served from the app itself - about 10 MB, no CDN.
# -NoBackgroundRemoval leaves it out; the mode then uses its Studio frame layout.
if ($NoBackgroundRemoval) { $env:CR_NO_MEDIAPIPE = '1'; Ok 'Background replacement is left out of this build (-NoBackgroundRemoval).' } else { $env:CR_NO_MEDIAPIPE = '' }
$prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
& npm run build
$buildExit = $LASTEXITCODE
$ErrorActionPreference = $prev
if ($buildExit -ne 0) {
  Warn 'Type-checked build failed - retrying with a plain bundle (the app does not import generated code).'
  Run npx @('vite','build')
}
if (-not (Test-Path (Join-Path $root 'dist\index.html'))) { throw 'Build produced no dist\index.html' }
Ok 'Build OK'

Step 'Publishing to Power Platform'
# Best effort: publish INTO a solution so that the app can be exported / imported (ALM).
$script:PushSolution = $null
if ($SolutionName) {
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $pushHelp = (& pac code push --help 2>&1) | Out-String
  $solList = (& pac solution list 2>&1) | Out-String
  $ErrorActionPreference = $prev
  if ($pushHelp -notmatch '(?i)solution') { Warn "This pac version cannot push into a solution. Afterwards: make.powerapps.com > Solutions > (your solution) > Add existing > App > Code app." }
  elseif ($solList -notmatch ('(?im)^\s*' + [regex]::Escape($SolutionName) + '\s')) { Warn "Solution '$SolutionName' does not exist in this environment. Create it in make.powerapps.com > Solutions > New solution and run this script again, or add the app there by hand (Add existing > App > Code app)." }
  else { $script:PushSolution = $SolutionName; Ok "Publishing into the solution '$SolutionName'" }
}
function Push-App {
  # pac exits 0 even when the service rejects the push, so judge success by its output.
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  if ($script:PushSolution) { $text = (& pac code push --solutionName $script:PushSolution 2>&1 | ForEach-Object { $_.ToString() }) -join "`n" }
  else { $text = (& pac code push 2>&1 | ForEach-Object { $_.ToString() }) -join "`n" }
  $ErrorActionPreference = $prev
  Write-Host $text
  return $text
}

$configBefore = Read-Config
$out = Push-App
if ($configBefore -and -not (Test-Path $cfgPath)) { [System.IO.File]::WriteAllText($cfgPath, $configBefore, $utf8NoBom); Warn 'pac removed power.config.json - restored it' }

# Same app name already exists (power.config.json was recreated): bind to the existing app and update it in place.
if ($out -match 'ApplicationDisplayNameIsInUse' -and $out -match "Existing App: '([0-9a-fA-F-]{36})'") {
  $existing = $Matches[1]
  Warn "An app named '$DisplayName' already exists ($existing). Updating that app instead of creating a new one..."
  $raw = Read-Config
  if ($raw -match '"appId"\s*:') { $raw = [regex]::Replace($raw, '"appId"\s*:\s*(null|"[^"]*")', '"appId": "' + $existing + '"') }
  else { $raw = ([regex]'^\s*\{').Replace($raw, '{' + "`n  `"appId`": `"$existing`",", 1) }
  [System.IO.File]::WriteAllText($cfgPath, $raw, $utf8NoBom)   # no BOM, no re-serialisation
  Write-Host "    power.config.json now:`n$raw" -ForegroundColor DarkGray
  $out = Push-App
  if (-not (Test-Path $cfgPath)) { [System.IO.File]::WriteAllText($cfgPath, $raw, $utf8NoBom) }
}

# Last resort: binding to the old app did not work - publish under a new, dated name so you still get a working deployment.
if ($out -notmatch '(?i)pushed successfully' -and $out -match 'ApplicationDisplayNameIsInUse' -and (Test-Path $cfgPath)) {
  $newName = "$DisplayName " + (Get-Date -Format 'yyMMdd-HHmm')
  Warn "Could not update the existing app. Publishing as a NEW app named '$newName' (delete the old one later in make.powerapps.com)."
  $raw = Read-Config
  $raw = [regex]::Replace($raw, '"appId"\s*:\s*"[^"]*"', '"appId": null')
  $raw = [regex]::Replace($raw, '"appDisplayName"\s*:\s*"[^"]*"', '"appDisplayName": "' + $newName + '"')
  [System.IO.File]::WriteAllText($cfgPath, $raw, $utf8NoBom)
  $out = Push-App
  if (-not (Test-Path $cfgPath)) { [System.IO.File]::WriteAllText($cfgPath, $raw, $utf8NoBom) }
}

if ($out -notmatch '(?i)pushed successfully') {
  Restore-ConfigIfMissing
  throw 'Publish failed (see the pac message above). Copy everything shown above and send it for diagnosis.'
}
Save-ConfigBackup

# ---------- 7. play URL + desktop shortcut ----------
$playUrl = $null
if ($out -match '(https://apps\.powerapps\.com/play/[^\s''"<>]+)') { $playUrl = $Matches[1].TrimEnd('.', ',', ')') }
if (-not $playUrl) {
  $appId = $null
  try { $appId = ((Read-Config) | ConvertFrom-Json).appId } catch { }
  if (-not $appId) {
    $rawCfg = Read-Config
    if ($rawCfg -and $rawCfg -match '"appId"\s*:\s*"([0-9a-fA-F-]{36})"') { $appId = $Matches[1] }
  }
  if ($appId) { $playUrl = "https://apps.powerapps.com/play/e/$EnvironmentId/a/$appId" }
}

function Find-Edge {
  $candidates = @()
  if (${env:ProgramFiles(x86)}) { $candidates += (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe') }
  if ($env:ProgramFiles)        { $candidates += (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe') }
  if ($env:LOCALAPPDATA)        { $candidates += (Join-Path $env:LOCALAPPDATA 'Microsoft\Edge\Application\msedge.exe') }
  foreach ($key in @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe', 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe')) {
    try { $p = (Get-ItemProperty -Path $key -ErrorAction Stop).'(default)'; if ($p) { $candidates += $p } } catch { }
  }
  foreach ($c in $candidates) { if ($c -and (Test-Path $c)) { return $c } }
  return $null
}

function New-DesktopShortcut($url, $name) {
  $desktop = [Environment]::GetFolderPath('Desktop')
  if (-not $desktop -or -not (Test-Path $desktop)) { Warn 'Desktop folder not found - shortcut skipped.'; return }
  $safe = ($name -replace '[\\/:*?"<>|]', ' ').Trim()
  $edge = Find-Edge
  if ($edge) {
    try {
      $lnk = Join-Path $desktop "$safe.lnk"
      $shell = New-Object -ComObject WScript.Shell
      $sc = $shell.CreateShortcut($lnk)
      $sc.TargetPath = $edge
      $sc.Arguments = '--app="' + $url + '"'
      $sc.WorkingDirectory = Split-Path -Parent $edge
      $sc.IconLocation = "$edge,0"
      $sc.Description = "$name (Power Apps)"
      $sc.Save()
      Ok "Desktop shortcut created: $lnk (opens in its own Edge app window)"
      return
    } catch { Warn "Could not create the Edge shortcut ($($_.Exception.Message)) - creating a plain link instead." }
  }
  $urlFile = Join-Path $desktop "$safe.url"
  [System.IO.File]::WriteAllText($urlFile, "[InternetShortcut]`r`nURL=$url`r`n", (New-Object System.Text.ASCIIEncoding))
  Ok "Desktop shortcut created: $urlFile (opens in your default browser)"
}

Write-Host "`nDone. App published." -ForegroundColor Green
if ($playUrl) {
  Write-Host "Open it: $playUrl" -ForegroundColor Green
  if (-not $NoDesktopShortcut) {
    Step 'Creating desktop shortcut'
    try { New-DesktopShortcut $playUrl $DisplayName } catch { Warn "Shortcut not created: $($_.Exception.Message)" }
  }
} else {
  Warn 'Could not work out the play URL - no desktop shortcut was created.'
}
Write-Host "Or from https://make.powerapps.com/environments/$EnvironmentId/apps  (look for '$DisplayName')." -ForegroundColor Green
Write-Host 'First launch: approve the connector consent prompts, then allow the camera and the microphone when the browser asks.' -ForegroundColor Gray
Write-Host 'Storage: the FIRST administrator (System Administrator / System Customizer) who opens the app is asked ONCE for the' -ForegroundColor Gray
Write-Host '         SharePoint site. It is stored as the environment variable vr_CameraRecorderSiteUrl and used for ALL users.' -ForegroundColor Gray
Write-Host '         Other users are never asked. Users need Contribute (add) rights on the library.' -ForegroundColor Gray
if ($script:PushSolution) { Write-Host "Solution: the app is in '$($script:PushSolution)'. After the Admin setup, add the three environment variables" -ForegroundColor Gray }
else { Write-Host 'Solution: to move the app to another tenant, add it to a solution (Solutions > Add existing > App > Code app) and add' -ForegroundColor Gray }
Write-Host '          vr_CameraRecorderSiteUrl, vr_CameraRecorderLibrary, vr_CameraRecorderRetentionLabel (Add existing > More >' -ForegroundColor Gray
Write-Host '          Environment variable). Export, import: the import dialog asks for the site, or the admin enters it in the app.' -ForegroundColor Gray
if ($script:SpSummary) {
  if ($script:SpSummary.Complete) { Write-Host "SharePoint: bound with its actions ($($script:SpSummary.Ops -join ', '))." -ForegroundColor Gray }
  elseif ($script:SpSummary.InConfig) { Write-Host 'SharePoint: attached without generated actions - the app uses its built-in action definitions. Check Diagnostics in the app.' -ForegroundColor Yellow }
  else { Write-Host 'SharePoint: NOT attached to the app - recordings will stay on the device. Run this script again.' -ForegroundColor Yellow }
} else { Write-Host 'SharePoint: skipped - the app runs in Local mode (recordings stay on the device).' -ForegroundColor Yellow }
Write-Host 'Compliance: the app can only ADD files - it has no delete, edit or rename. Real enforcement belongs in SharePoint:' -ForegroundColor Gray
Write-Host '            give users add-only rights on the library and apply a Purview retention policy or label to it.' -ForegroundColor Gray
Write-Host 'Phones and tablets: fully supported - record with the front or back camera in the Power Apps mobile app or a browser.' -ForegroundColor Gray
Write-Host 'Share the app with colleagues in make.powerapps.com - each person signs in with their OWN connections on first launch.' -ForegroundColor Gray
Write-Host 'IMPORTANT: when sharing, do NOT give users a shared connection and never use a service account. Each user must consent' -ForegroundColor Yellow
Write-Host '           with their own account, so that SharePoint records the real author and applies that person''s permissions.' -ForegroundColor Yellow
if (Test-Path (Join-Path $root 'src\brand\logo.svg')) {
  $logoText = [System.IO.File]::ReadAllText((Join-Path $root 'src\brand\logo.svg'))
  if ($logoText -match 'PLACEHOLDER') { Write-Host 'Branding: the app still shows the PLACEHOLDER logo. Put your official logo in src\brand or re-run with -LogoPath <file>.' -ForegroundColor Yellow }
}
Write-Host 'Updating an existing app: if you still see the old version, hard refresh (Ctrl+F5) or close and reopen the app.' -ForegroundColor Gray
Write-Host 'Keep power.config.json and the .deploy-state folder - they link this folder to the published app for future updates.' -ForegroundColor Gray
