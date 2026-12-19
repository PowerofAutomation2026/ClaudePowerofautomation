<#
.SYNOPSIS
  Zero-touch deploy of the "Agent 365 Admin" and "Agent 365 Chat" (both credit-free) and "Agent 365 Ask"
  (uses Copilot Credits) custom connectors into one Power Platform solution.

.DESCRIPTION
  Agent 365 Admin - manage Microsoft 365 Copilot agents (Agent Builder / shared / custom / Microsoft) from
  Power Automate and Power Apps: list, get details and usage, block, unblock, reassign owner, download the package,
  find a user. Uses Microsoft Graph's Copilot admin catalog only (graph.microsoft.com/beta/copilot/admin/catalog/packages).
  It does NOT consume Copilot Credits, Copilot Studio messages or Work IQ.

  Agent 365 Chat - NO CREDITS. Ask Microsoft 365 Copilot with an Agent Builder agent's instructions and knowledge
  files, through the Microsoft 365 Copilot Chat API in Microsoft Graph (included with a Microsoft 365 Copilot licence).
  It cannot call an agent by ID; it reproduces the agent from its instructions. Use -SkipChatConnector to leave it out.

  Agent 365 Ask - send a prompt to an Agent Builder agent (or to Microsoft 365 Copilot) and get the answer back.
  Uses the Work IQ A2A API (workiq.svc.cloud.microsoft). Every Ask action IS billed in Copilot Credits: the tenant needs a
  usage-based billing plan and each calling user must be assigned to it. Use -SkipAskConnector for a credit-free install.

  What the script does:
    1. Installs missing prerequisites (Azure CLI, Power Platform CLI) with winget / dotnet.
    2. Signs in to Azure CLI (Entra) and pac (Power Platform).
    3. Creates or reuses the Entra app registration "Agent 365 Admin Connector" with delegated Graph permissions
       CopilotPackages.ReadWrite.All, CopilotPackages.Read.All, User.ReadBasic.All, offline_access, plus (unless
       -SkipAskConnector) the Work IQ service principal and the delegated Work IQ permission WorkIQAgent.Ask,
       and grants admin consent.
    4. Creates or reuses the unmanaged solution "Agent365Admin" in the target environment.
    5. Creates both custom connectors in that solution, or updates them in place on re-runs.
    6. Puts the client secret on the clipboard and opens the connector page. pac cannot store OAuth client secrets,
       so you paste it once per connector: Edit > Security > Client secret > Update connector (same secret for both).

.PARAMETER EnvironmentId     Target environment GUID (needs Dataverse). Prompted if omitted.
.PARAMETER AppDisplayName    Entra app registration name.
.PARAMETER ConnectorId       Existing 'Agent 365 Admin' connector ID to update (overrides the saved one).
.PARAMETER AskConnectorId    Existing 'Agent 365 Ask' connector ID to update (overrides the saved one).
.PARAMETER ChatConnectorId   Existing 'Agent 365 Chat' connector ID to update (overrides the saved one).
.PARAMETER SkipChatConnector Leave out 'Agent 365 Chat' and its Graph permissions (Sites/Mail/People/transcripts/chats/channel messages/connector items).
.PARAMETER RotateSecret      Create a new client secret even if the connectors already exist.
.PARAMETER SkipAskConnector  Credit-free install: deploy only "Agent 365 Admin"; no Work IQ permission, no Ask connector.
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
  [string]$ConnectorId,
  [string]$AskConnectorId,
  [string]$ChatConnectorId,
  [switch]$SkipChatConnector,
  [switch]$RotateSecret,
  [switch]$SkipAskConnector,
  [switch]$SkipPrereqInstall
)

$ErrorActionPreference = 'Stop'
$root         = Split-Path -Parent $PSScriptRoot
$connectorDir = Join-Path (Join-Path $root 'connectors') 'Agent365Admin'
$solutionName = 'Agent365Admin'
$connectorTitle = 'Agent 365 Admin'
$askConnectorDir   = Join-Path (Join-Path $root 'connectors') 'Agent365Ask'
$askConnectorTitle = 'Agent 365 Ask'
$chatConnectorDir   = Join-Path (Join-Path $root 'connectors') 'Agent365Chat'
$chatConnectorTitle = 'Agent 365 Chat'
$utf8NoBom    = New-Object System.Text.UTF8Encoding($false)

# Microsoft Graph and the delegated permission ids the connector needs
$GraphAppId = '00000003-0000-0000-c000-000000000000'
$GraphScopes = [ordered]@{
  'CopilotPackages.ReadWrite.All' = 'e9c5fd18-ac15-43dd-9f5c-6f9611dd5604'
  'CopilotPackages.Read.All'      = 'a2dcfcb9-cbe8-4d42-812d-952e55cf7f3f'
  'User.ReadBasic.All'            = 'b340eb25-3456-403f-be2f-af7a0d370277'
  'offline_access'                = '7427e0e9-2fba-42fe-b0c0-848c9e6a8182'
}
# Agent 365 Chat: the Microsoft 365 Copilot Chat API needs ALL of these delegated permissions
$ChatScopes = [ordered]@{
  'Sites.Read.All'                   = '205e70e5-aba6-4c52-a976-6d2d46c48043'
  'Mail.Read'                        = '570282fd-fa5c-430d-a7fd-fc8dc98a9dca'
  'People.Read.All'                  = 'b89f9189-71a5-4e70-b041-9887f0bc7e4a'
  'OnlineMeetingTranscript.Read.All' = '30b87d18-ebb1-45db-97f8-82ccb1f0190c'
  'Chat.Read'                        = 'f501c180-9344-439a-bca0-6cbf209fd270'
  'ChannelMessage.Read.All'          = '767156cb-16ae-4d10-8f8b-41b657c8c8c8'
  'ExternalItem.Read.All'            = '922f9392-b1b7-483c-a4be-0089be7704fb'
}
if (-not $SkipChatConnector) { foreach ($k in $ChatScopes.Keys) { $GraphScopes[$k] = $ChatScopes[$k] } }
# Work IQ (send a prompt to an agent). Billed in Copilot Credits.
$WorkIqAppId    = 'fdcc1f02-fc51-4226-8753-f668596af7f7'
$WorkIqAskScope = '0b1715fd-f4bf-4c63-b16d-5be31f9847c2'   # WorkIQAgent.Ask (delegated)
$WorkIqSettleSeconds = 10                                   # wait after creating the Work IQ service principal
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
if (-not $SkipAskConnector -and -not (Test-Path (Join-Path $askConnectorDir 'apiDefinition.swagger.json'))) {
  throw "Connector files not found in $askConnectorDir (use -SkipAskConnector to deploy only '$connectorTitle')"
}

if (-not $SkipChatConnector -and -not (Test-Path (Join-Path $chatConnectorDir 'apiDefinition.swagger.json'))) {
  throw "Connector files not found in $chatConnectorDir (use -SkipChatConnector to leave it out)"
}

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

$workIqReady = $false
if (-not $SkipAskConnector) {
  # The tenant needs the Work IQ service principal before an app can ask for its permission.
  $null = Try-Native az @('ad','sp','show','--id',$WorkIqAppId,'-o','json')
  if ($LASTEXITCODE -eq 0) { $workIqReady = $true; Ok 'Work IQ service principal present' }
  else {
    $null = Try-Native az @('ad','sp','create','--id',$WorkIqAppId)
    if ($LASTEXITCODE -eq 0) { $workIqReady = $true; Ok 'Created Work IQ service principal'; Start-Sleep -Seconds $WorkIqSettleSeconds }
    else {
      # "already exists" is reported as a failure, so check once more before giving up
      $null = Try-Native az @('ad','sp','show','--id',$WorkIqAppId,'-o','json')
      if ($LASTEXITCODE -eq 0) { $workIqReady = $true; Ok 'Work IQ service principal present' }
    }
  }
  if ($workIqReady) {
    Run az @('ad','app','permission','add','--id',$ClientId,'--api',$WorkIqAppId,'--api-permissions',"$WorkIqAskScope=Scope") | Out-Null
    Ok 'Delegated Work IQ permission: WorkIQAgent.Ask'
  } else {
    Warn "Could not create the Work IQ service principal (needs a Global Administrator). Run: az ad sp create --id $WorkIqAppId"
    Warn "then re-run this script. '$askConnectorTitle' is still deployed but cannot sign in until that is done."
  }
}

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
if ($solList -match "(?i)\b$solutionName\b") {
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

# ---------- 6. connectors ----------
$GuidRx = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'

function Find-ConnectorIds {
  # Every GUID on a line of `pac connector list` that mentions the title (case-insensitive).
  param([string]$List, [string]$Title)
  $ids = @()
  foreach ($line in ($List -split "`r?`n")) {
    if ($line.IndexOf($Title, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
      foreach ($m in [regex]::Matches($line, $GuidRx)) { $ids += $m.Value }
    }
  }
  return ,@($ids | Select-Object -Unique)
}

function Deploy-Connector {
  # Updates the existing connector in place, or creates it in the solution. Returns @{ Id; IsNew }.
  # Never creates a second copy: if this environment was deployed to before and the connector can't be found, it stops.
  param([string]$Dir, [string]$Title, [string]$SavedId, [string]$List, [bool]$DeployedBefore)
  Step "Custom connector '$Title'"
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("a365c-" + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  $propsText = [System.IO.File]::ReadAllText((Join-Path $Dir 'apiProperties.json')).Replace('__CLIENT_ID__',$ClientId).Replace('__TENANT_ID__',$TenantId)
  $propsFile = Join-Path $tmp 'apiProperties.json'
  [System.IO.File]::WriteAllText($propsFile, $propsText, $utf8NoBom)
  $defFile  = Join-Path $Dir 'apiDefinition.swagger.json'
  $iconFile = Join-Path $Dir 'icon.png'
  $common = @('--api-definition-file',$defFile,'--api-properties-file',$propsFile,'--solution-unique-name',$solutionName,'--environment',$EnvironmentId)
  if (Test-Path $iconFile) { $common += @('--icon-file',$iconFile) }
  $scriptFile = Join-Path $Dir 'script.csx'
  if (Test-Path $scriptFile) { $common += @('--script-file',$scriptFile) }

  try {
    # 1. The ID passed in or saved by the last run: update it directly.
    if ($SavedId) {
      $null = Try-Native pac (@('connector','update','--connector-id',$SavedId) + $common)
      if ($LASTEXITCODE -eq 0) { Ok "Updated connector $SavedId"; return @{ Id = $SavedId; IsNew = $false } }
      Warn "Could not update saved connector $SavedId (deleted?). Looking it up by name."
    }

    # 2. By name in `pac connector list`.
    $found = Find-ConnectorIds $List $Title
    if ($found.Count -gt 1) { Warn ("Several connectors named '$Title': " + ($found -join ', ') + ". Updating the first; delete the others.") }
    if ($found.Count -ge 1) {
      $id = $found[0]
      Run pac (@('connector','update','--connector-id',$id) + $common) | Out-Null
      Ok "Updated connector $id"
      return @{ Id = $id; IsNew = $false }
    }
    if ($List.IndexOf($Title, [StringComparison]::OrdinalIgnoreCase) -ge 0 -or ($DeployedBefore -and -not $List.Trim())) {
      Warn "'$Title' may already exist but its ID could not be read. Skipped so no duplicate is created."
      Warn "Re-run with -$(if ($Title -like '*Ask*') {'AskConnectorId'} elseif ($Title -like '*Chat*') {'ChatConnectorId'} else {'ConnectorId'}) <id> (the ID is in the connector's URL in the maker portal)."
      return @{ Id = $null; IsNew = $false }
    }

    # 3. Create it, then read the new ID: the GUID that wasn't in the list before.
    $out = Run pac (@('connector','create') + $common)
    $id = $null
    if ($out -match $GuidRx) { $id = $Matches[0] }
    if (-not $id) {
      $before = @([regex]::Matches($List, $GuidRx) | ForEach-Object { $_.Value })
      $after  = Find-ConnectorIds (Try-Native pac @('connector','list','--environment',$EnvironmentId)) $Title
      $id = $after | Where-Object { $before -notcontains $_ } | Select-Object -First 1
      if (-not $id -and $after.Count -ge 1) { $id = $after[0] }
    }
    Ok "Created connector $id"
    return @{ Id = $id; IsNew = $true }
  } finally { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }
}

$list = [string](Try-Native pac @('connector','list','--environment',$EnvironmentId))
$savedId = $null; $savedAskId = $null; $savedChatId = $null
if ($state) {
  if ($state.PSObject.Properties['connectorId'])    { $savedId    = $state.connectorId }
  if ($state.PSObject.Properties['askConnectorId']) { $savedAskId = $state.askConnectorId }
  if ($state.PSObject.Properties['chatConnectorId']) { $savedChatId = $state.chatConnectorId }
}
if ($ConnectorId)    { $savedId    = $ConnectorId.Trim() }
if ($AskConnectorId) { $savedAskId = $AskConnectorId.Trim() }
if ($ChatConnectorId) { $savedChatId = $ChatConnectorId.Trim() }

$r = Deploy-Connector -Dir $connectorDir -Title $connectorTitle -SavedId $savedId -List $list -DeployedBefore ([bool]$state)
$connectorId = $(if ($r.Id) { $r.Id } else { $savedId }); $isNew = $r.IsNew

$askConnectorId = $savedAskId
if (-not $SkipAskConnector) {
  $r = Deploy-Connector -Dir $askConnectorDir -Title $askConnectorTitle -SavedId $savedAskId -List $list -DeployedBefore ([bool]$state)
  $askConnectorId = $(if ($r.Id) { $r.Id } else { $savedAskId })
  if ($r.IsNew) { $isNew = $true }
}

$chatConnectorId = $savedChatId
if (-not $SkipChatConnector) {
  $r = Deploy-Connector -Dir $chatConnectorDir -Title $chatConnectorTitle -SavedId $savedChatId -List $list -DeployedBefore ([bool]$state)
  $chatConnectorId = $(if ($r.Id) { $r.Id } else { $savedChatId })
  if ($r.IsNew) { $isNew = $true }
}

# ---------- 7. client secret (the one paste) ----------
$secret = $null
if ($isNew -or $RotateSecret -or -not ($state -and $state.secretSet)) {
  Step 'Client secret'
  # stdout only: az prints a "protect these credentials" warning on stderr that must not end up in the secret
  $secret = (Try-Native az @('ad','app','credential','reset','--id',$ClientId,'--append','--display-name','power-platform-connector','--years','2','--query','password','-o','tsv')).Trim()
  if ($LASTEXITCODE -ne 0 -or -not $secret) { throw "Could not create a client secret. Run: az ad app credential reset --id $ClientId --append" }
  Ok 'New client secret created (valid 2 years)'
}

Write-Json $statePath ([ordered]@{ connectorId = $connectorId; askConnectorId = $askConnectorId; chatConnectorId = $chatConnectorId; clientId = $ClientId; tenantId = $TenantId; solution = $solutionName; secretSet = $true; deployedUtc = (Get-Date).ToUniversalTime().ToString('o') })

$portal = "https://make.powerautomate.com/environments/$EnvironmentId/connections/custom"
$both = (-not $SkipAskConnector)
$deployed = @($connectorTitle)
if (-not $SkipChatConnector) { $deployed += $chatConnectorTitle }
if ($both) { $deployed += $askConnectorTitle }
Write-Host ''
Write-Host '==================================================================' -ForegroundColor Green
Write-Host (" " + ($deployed -join ' + ') + " deployed to solution '$solutionName'") -ForegroundColor Green
Write-Host '==================================================================' -ForegroundColor Green
Write-Host "  Environment     : $EnvironmentId"
Write-Host "  Agent 365 Admin : $connectorId"
if (-not $SkipChatConnector) { Write-Host "  Agent 365 Chat  : $chatConnectorId" }
if ($both) { Write-Host "  Agent 365 Ask   : $askConnectorId" }
Write-Host "  Entra app       : $ClientId  (tenant $TenantId)"
if ($secret) {
  try { Set-Clipboard -Value $secret; $clip = 'It is on your clipboard.' } catch { $clip = "Secret: $secret" }
  Write-Host ''
  Write-Host " ONE MANUAL STEP PER CONNECTOR (pac cannot store OAuth secrets):" -ForegroundColor Yellow
  Write-Host "   $clip"
  Write-Host '   In the page that opens, paste the SAME secret into each connector:'
  $n = 1
  foreach ($t in $deployed) { Write-Host "     $n. '$t' > Edit > 2. Security > Client secret > paste > Update connector."; $n++ }
  Write-Host "   Then 5. Test > New connection on each. '$connectorTitle' needs an AI Administrator / Global Administrator."
  if (-not $SkipChatConnector) { Write-Host "   '$chatConnectorTitle' is signed in to by a user WITH a Microsoft 365 Copilot licence." }
  try { Start-Process $portal } catch { Write-Host "   Open: $portal" }
} else {
  Write-Host '  Client secret unchanged (use -RotateSecret to issue a new one).'
  Write-Host '  If connections fail with invalid_client after this update, re-run with -RotateSecret and paste the new secret.' -ForegroundColor Yellow
}
Write-Host ''
Write-Host "  '$connectorTitle' uses no Copilot Credits: every operation is a Microsoft Graph admin call."
if (-not $SkipChatConnector) {
  Write-Host "  '$chatConnectorTitle' uses no Copilot Credits: the Microsoft 365 Copilot Chat API is included with a Microsoft 365 Copilot licence."
  Write-Host "  Use 'Ask agent by name or ID (no credits)': it reads the agent's own instructions and knowledge and answers with them."
}
if ($both) {
  Write-Host ''
  Write-Host " WARNING: '$askConnectorTitle' actions CONSUME COPILOT CREDITS (Work IQ)." -ForegroundColor Yellow
  Write-Host '   Before it works, an admin must (this script cannot do it for you):' -ForegroundColor Yellow
  Write-Host '     - set up a usage-based (pay-as-you-go) billing plan for Copilot Credits with an Azure subscription, and' -ForegroundColor Yellow
  Write-Host '     - assign every user who signs in to the connector to that billing plan.' -ForegroundColor Yellow
  Write-Host "   Without it, Ask actions fail with 403 'not a member of a usage-based billing plan'." -ForegroundColor Yellow
  Write-Host '   For a credit-free install, re-run with -SkipAskConnector and delete the Ask connector from the solution.' -ForegroundColor Yellow
  if (-not $workIqReady) { Write-Host "   Also still to do: az ad sp create --id $WorkIqAppId, then re-run this script." -ForegroundColor Yellow }
}
