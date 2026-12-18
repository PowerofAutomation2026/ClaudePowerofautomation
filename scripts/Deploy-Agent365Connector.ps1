<#
.SYNOPSIS
  Zero-touch deploy of the "Agent 365 Admin" custom connector (credit-free) into a Power Platform solution.

.DESCRIPTION
  Manage Microsoft 365 Copilot agents (Agent Builder / shared / custom / Microsoft) from Power Automate and Power Apps:
  list, get details and usage, block, unblock, reassign owner, download the package, find a user.

  Uses Microsoft Graph's Copilot admin catalog only (graph.microsoft.com/beta/copilot/admin/catalog/packages).
  It does NOT consume Copilot Credits, Copilot Studio messages or Work IQ. Sending prompts to an agent is
  deliberately not included: every API that does that (Work IQ A2A/REST) is billed in Copilot Credits.

  What the script does:
    1. Installs missing prerequisites (Azure CLI, Power Platform CLI) with winget / dotnet.
    2. Signs in to Azure CLI (Entra) and pac (Power Platform).
    3. Creates or reuses the Entra app registration "Agent 365 Admin Connector" with delegated Graph permissions
       CopilotPackages.ReadWrite.All, CopilotPackages.Read.All, User.ReadBasic.All, offline_access, and grants admin consent.
    4. Creates or reuses the unmanaged solution "Agent365Admin" in the target environment.
    5. Creates the custom connector in that solution, or updates it in place on re-runs.
    6. Puts the client secret on the clipboard and opens the connector page. pac cannot store OAuth client secrets,
       so you paste it once: Edit > Security > Client secret > Update connector.

.PARAMETER EnvironmentId     Target environment GUID (needs Dataverse). Prompted if omitted.
.PARAMETER AppDisplayName    Entra app registration name.
.PARAMETER RotateSecret      Create a new client secret even if the connector already exists.
.PARAMETER SkipPrereqInstall Don't install Azure CLI / pac automatically.

.NOTES
  Run as a Global Administrator, or as someone who can create app registrations and grant admin consent
  (Privileged Role Administrator / Cloud Application Administrator + consent rights).
  People who USE the connector need an admin role that can manage agents (AI Administrator or Global Administrator).
#>
[CmdletBinding()]
param(
  [string]$EnvironmentId,
  [string]$AppDisplayName = 'Agent 365 Admin Connector',
  [switch]$RotateSecret,
  [switch]$SkipPrereqInstall
)

$ErrorActionPreference = 'Stop'
$root         = Split-Path -Parent $PSScriptRoot
$connectorDir = Join-Path (Join-Path $root 'connectors') 'Agent365Admin'
$solutionName = 'Agent365Admin'
$connectorTitle = 'Agent 365 Admin'
$utf8NoBom    = New-Object System.Text.UTF8Encoding($false)

# Microsoft Graph and the delegated permission ids the connector needs
$GraphAppId = '00000003-0000-0000-c000-000000000000'
$GraphScopes = [ordered]@{
  'CopilotPackages.ReadWrite.All' = 'e9c5fd18-ac15-43dd-9f5c-6f9611dd5604'
  'CopilotPackages.Read.All'      = 'a2dcfcb9-cbe8-4d42-812d-952e55cf7f3f'
  'User.ReadBasic.All'            = 'b340eb25-3456-403f-be2f-af7a0d370277'
  'offline_access'                = '7427e0e9-2fba-42fe-b0c0-848c9e6a8182'
}
$RedirectUri = 'https://global.consent.azure-apim.net/redirect'

function Step($m) { Write-Host "`n==> $m" -ForegroundColor Cyan }
function Ok($m)   { Write-Host "    $m" -ForegroundColor Green }
function Warn($m) { Write-Host "    $m" -ForegroundColor Yellow }
function Have($c) { [bool](Get-Command $c -ErrorAction SilentlyContinue) }
function Refresh-Path { $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User') + ";$HOME\.dotnet\tools" }
function Run {
  # Windows PowerShell 5.1 turns native stderr into terminating errors under 'Stop'; judge by exit code instead.
  param([string]$Exe, [string[]]$Args_)
  $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { $out = & $Exe @Args_ 2>&1 | ForEach-Object { "$_" } | Out-String } finally { $ErrorActionPreference = $eap }
  if ($LASTEXITCODE -ne 0) { Write-Host $out; throw "'$Exe $($Args_ -join ' ')' failed (exit $LASTEXITCODE)" }
  return $out
}
function Try-Native {
  # Runs a native command, ignores failures, returns stdout only (stderr discarded) and sets $LASTEXITCODE.
  param([string]$Exe, [string[]]$Args_)
  $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { return (& $Exe @Args_ 2>$null | Out-String) } catch { return '' } finally { $ErrorActionPreference = $eap }
}
function Az-Json {
  # stdout only, so az warnings on stderr never break JSON parsing
  param([string[]]$Args_)
  $o = Try-Native az ($Args_ + @('-o','json'))
  if ($LASTEXITCODE -ne 0) { throw "'az $($Args_ -join ' ')' failed (exit $LASTEXITCODE). Re-run that command to see the error." }
  if ($o -and $o.Trim()) { return $o | ConvertFrom-Json }
}
function Write-Json($path, $obj) { [System.IO.File]::WriteAllText($path, ($obj | ConvertTo-Json -Depth 50), $utf8NoBom) }

if (-not (Test-Path (Join-Path $connectorDir 'apiDefinition.swagger.json'))) { throw "Connector files not found in $connectorDir" }

# ---------- 1. prerequisites ----------
Step 'Checking prerequisites'
if (-not (Have 'az')) {
  if ($SkipPrereqInstall -or -not (Have 'winget')) { throw 'Azure CLI is required: https://aka.ms/installazurecliwindows' }
  Warn 'Installing Azure CLI via winget...'
  winget install -e --id Microsoft.AzureCLI --accept-source-agreements --accept-package-agreements | Out-Null
  Refresh-Path
  if (-not (Have 'az')) { $p = "${env:ProgramFiles}\Microsoft SDKs\Azure\CLI2\wbin"; if (Test-Path $p) { $env:Path += ";$p" } }
}
if (-not (Have 'az')) { throw 'Azure CLI was installed but is not on PATH yet. Open a NEW PowerShell window and re-run.' }
Ok 'Azure CLI present'

if (-not (Have 'pac')) {
  if ($SkipPrereqInstall) { throw 'Power Platform CLI (pac) is required: https://aka.ms/PowerAppsCLI' }
  if (Have 'dotnet') { Warn 'Installing Power Platform CLI via dotnet tool...'; dotnet tool install --global Microsoft.PowerApps.CLI.Tool | Out-Null }
  elseif (Have 'winget') { Warn 'Installing Power Platform CLI via winget...'; winget install -e --id Microsoft.PowerAppsCLI --accept-source-agreements --accept-package-agreements | Out-Null }
  else { throw 'pac not found. Install: https://aka.ms/PowerAppsCLI' }
  Refresh-Path
}
if (-not (Have 'pac')) { throw 'pac was installed but is not on PATH yet. Open a NEW PowerShell window and re-run.' }
Ok 'Power Platform CLI present'

# ---------- 2. sign in ----------
Step 'Signing in to Entra (Azure CLI) - a browser opens; use a Global Administrator'
$acct = $null
$o = Try-Native az @('account','show','-o','json'); if ($LASTEXITCODE -eq 0 -and $o.Trim()) { $acct = $o | ConvertFrom-Json }
if (-not $acct) { Run az @('login','--allow-no-subscriptions') | Out-Null; $acct = Az-Json @('account','show') }
$TenantId = $acct.tenantId
Ok "Tenant: $TenantId ($($acct.user.name))"

Step 'Signing in to Power Platform (pac)'
$who = Try-Native pac @('auth','who')
if ($who -notmatch 'Tenant|User') { Run pac @('auth','create','--tenant',$TenantId) | Out-Null } else { Ok 'Existing pac profile found' }

# ---------- 3. environment ----------
Step 'Choosing target environment'
if (-not $EnvironmentId) {
  Write-Host (Try-Native pac @('env','list'))
  $EnvironmentId = Read-Host 'Enter the Environment ID (GUID) to deploy to'
}
$EnvironmentId = $EnvironmentId.Trim()
if ($EnvironmentId -notmatch '^[0-9a-fA-F-]{36}$') { throw "'$EnvironmentId' is not a valid environment GUID." }
Run pac @('env','select','--environment',$EnvironmentId) | Out-Null
Ok "Target: $EnvironmentId"
$stateDir  = Join-Path (Join-Path $root '.deploy-state') $EnvironmentId
New-Item -ItemType Directory -Force -Path $stateDir | Out-Null
$statePath = Join-Path $stateDir 'agent365-connector.json'
$state = $null
if (Test-Path $statePath) { try { $state = [System.IO.File]::ReadAllText($statePath) | ConvertFrom-Json } catch { } }

# ---------- 4. Entra app registration ----------
Step "Entra app registration '$AppDisplayName'"
$app = Az-Json @('ad','app','list','--display-name',$AppDisplayName,'--query','[0]')
if (-not $app) {
  $app = Az-Json @('ad','app','create','--display-name',$AppDisplayName,'--sign-in-audience','AzureADMyOrg','--web-redirect-uris',$RedirectUri)
  Ok "Created app $($app.appId)"
} else {
  Ok "Reusing app $($app.appId)"
  if (-not ($app.web.redirectUris -contains $RedirectUri)) {
    $uris = @($app.web.redirectUris) + $RedirectUri | Where-Object { $_ }
    Run az (@('ad','app','update','--id',$app.appId,'--web-redirect-uris') + $uris) | Out-Null
    Ok 'Added connector redirect URI'
  }
}
$ClientId = $app.appId

$perm = ($GraphScopes.Values | ForEach-Object { "$_=Scope" })
Run az (@('ad','app','permission','add','--id',$ClientId,'--api',$GraphAppId,'--api-permissions') + $perm) | Out-Null
Ok ("Delegated Graph permissions: " + ($GraphScopes.Keys -join ', '))

$null = Try-Native az @('ad','sp','show','--id',$ClientId,'-o','json')
if ($LASTEXITCODE -ne 0) { Run az @('ad','sp','create','--id',$ClientId) | Out-Null; Ok 'Created service principal' }

$consented = $false
for ($i = 1; $i -le 4 -and -not $consented; $i++) {
  $null = Try-Native az @('ad','app','permission','admin-consent','--id',$ClientId)
  if ($LASTEXITCODE -eq 0) { $consented = $true } else { Start-Sleep -Seconds (10 * $i) }   # new apps take a moment to replicate
}
if ($consented) { Ok 'Admin consent granted' }
else { Warn "Admin consent failed. Grant it in Entra: App registrations > $AppDisplayName > API permissions > Grant admin consent." }

# ---------- 5. solution ----------
Step "Solution '$solutionName'"
$solList = Try-Native pac @('solution','list','--environment',$EnvironmentId)
if ($solList -match "(?m)^\s*$solutionName\s") {
  Ok 'Solution exists - reusing'
} else {
  $work = Join-Path ([IO.Path]::GetTempPath()) ("a365-" + [guid]::NewGuid().ToString('N'))
  $solDir = Join-Path $work $solutionName
  New-Item -ItemType Directory -Force -Path $solDir | Out-Null
  Push-Location $solDir
  try { Run pac @('solution','init','--publisher-name','PowerOfAutomation','--publisher-prefix','poa') | Out-Null } finally { Pop-Location }
  $solXmlPath = Join-Path (Join-Path (Join-Path $solDir 'src') 'Other') 'Solution.xml'
  $solXml = [System.IO.File]::ReadAllText($solXmlPath)
  $solXml = [regex]::Replace($solXml, '(<LocalizedName description=")[^"]*(" languagecode="1033")', '${1}Agent 365 Admin${2}', 1)
  [System.IO.File]::WriteAllText($solXmlPath, $solXml, $utf8NoBom)
  $zip = Join-Path $work "$solutionName.zip"
  Run pac @('solution','pack','--folder',(Join-Path $solDir 'src'),'--zipfile',$zip,'--packagetype','Unmanaged') | Out-Null
  Run pac @('solution','import','--path',$zip,'--environment',$EnvironmentId) | Out-Null
  Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
  Ok 'Solution created'
}

# ---------- 6. connector ----------
Step "Custom connector '$connectorTitle'"
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("a365c-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
$propsText = [System.IO.File]::ReadAllText((Join-Path $connectorDir 'apiProperties.json')).Replace('__CLIENT_ID__',$ClientId).Replace('__TENANT_ID__',$TenantId)
$propsFile = Join-Path $tmp 'apiProperties.json'
[System.IO.File]::WriteAllText($propsFile, $propsText, $utf8NoBom)
$defFile  = Join-Path $connectorDir 'apiDefinition.swagger.json'
$iconFile = Join-Path $connectorDir 'icon.png'
$common = @('--api-definition-file',$defFile,'--api-properties-file',$propsFile,'--solution-unique-name',$solutionName,'--environment',$EnvironmentId)
if (Test-Path $iconFile) { $common += @('--icon-file',$iconFile) }

# Find an existing connector: saved id first, then by title in `pac connector list`
$connectorId = $null
$list = Try-Native pac @('connector','list','--environment',$EnvironmentId)
if ($state -and $state.connectorId -and $list -match [regex]::Escape($state.connectorId)) { $connectorId = $state.connectorId }
if (-not $connectorId) {
  foreach ($line in ($list -split "`r?`n")) {
    if ($line -match [regex]::Escape($connectorTitle) -and $line -match '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})') { $connectorId = $Matches[1]; break }
  }
}

$isNew = $false
if ($connectorId) {
  Run pac (@('connector','update','--connector-id',$connectorId) + $common) | Out-Null
  Ok "Updated connector $connectorId"
} else {
  $out = Run pac (@('connector','create') + $common)
  if ($out -match '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})') { $connectorId = $Matches[1] }
  $isNew = $true
  Ok "Created connector $connectorId"
}
Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue

# ---------- 7. client secret (the one paste) ----------
$secret = $null
if ($isNew -or $RotateSecret -or -not ($state -and $state.secretSet)) {
  Step 'Client secret'
  $secret = (Run az @('ad','app','credential','reset','--id',$ClientId,'--append','--display-name','power-platform-connector','--years','2','--query','password','-o','tsv')).Trim()
  Ok 'New client secret created (valid 2 years)'
}

Write-Json $statePath ([ordered]@{ connectorId = $connectorId; clientId = $ClientId; tenantId = $TenantId; solution = $solutionName; secretSet = $true; deployedUtc = (Get-Date).ToUniversalTime().ToString('o') })

$portal = "https://make.powerautomate.com/environments/$EnvironmentId/connections/custom"
Write-Host ''
Write-Host '==================================================================' -ForegroundColor Green
Write-Host " Agent 365 Admin connector deployed to solution '$solutionName'"   -ForegroundColor Green
Write-Host '==================================================================' -ForegroundColor Green
Write-Host "  Environment : $EnvironmentId"
Write-Host "  Connector   : $connectorId"
Write-Host "  Entra app   : $ClientId  (tenant $TenantId)"
if ($secret) {
  try { Set-Clipboard -Value $secret; $clip = 'It is on your clipboard.' } catch { $clip = "Secret: $secret" }
  Write-Host ''
  Write-Host ' ONE MANUAL STEP (pac cannot store OAuth secrets):' -ForegroundColor Yellow
  Write-Host "   $clip"
  Write-Host "   In the page that opens: '$connectorTitle' > Edit > 2. Security > Client secret > paste > Update connector."
  Write-Host '   Then 5. Test > New connection, and sign in with an AI Administrator / Global Administrator account.'
  try { Start-Process $portal } catch { Write-Host "   Open: $portal" }
} else {
  Write-Host '  Client secret unchanged (use -RotateSecret to issue a new one).'
  Write-Host '  If connections fail with invalid_client after this update, re-run with -RotateSecret and paste the new secret.' -ForegroundColor Yellow
}
Write-Host ''
Write-Host '  No Copilot Credits are used: every operation is a Microsoft Graph admin call.'
