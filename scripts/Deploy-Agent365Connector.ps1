<#
.SYNOPSIS
  Zero-touch deploy of the "Agent 365 Admin" and "Agent 365 Chat" custom connectors (both credit-free) plus two ready-made
  test flows into one Power Platform solution. Run it with no arguments: the only question is the environment ID.
  "Agent 365 Ask" (uses Copilot Credits) is left out unless you add -IncludeAskConnector.

.DESCRIPTION
  Agent 365 Admin - manage Microsoft 365 Copilot agents (Agent Builder / shared / custom / Microsoft) from
  Power Automate and Power Apps: list, get details and usage, block, unblock, reassign owner, download the package,
  find a user. Uses Microsoft Graph's Copilot admin catalog only (graph.microsoft.com/beta/copilot/admin/catalog/packages).
  It does NOT consume Copilot Credits, Copilot Studio messages or Work IQ.

  Agent 365 Chat - NO CREDITS. Everything Microsoft Graph offers at no extra cost with a Microsoft 365 Copilot licence:
  ask Copilot or an Agent Builder agent by name, ready-made skills (summarize, translate, classify, extract, draft a
  reply...), the Copilot Retrieval and Search APIs, meeting recaps (AI insights) and Copilot usage reports.
  It asks Microsoft 365 Copilot through the Microsoft 365 Copilot Chat API in Microsoft Graph.
  'Ask agent by name or ID' reads the agent's definition and reproduces it: from your SharePoint "Agent Library" list
  (needs only the Copilot licence; see -AgentLibrarySiteUrl) or from the Copilot admin catalog (needs Agent 365).
  Use -SkipChatConnector to leave it out.

  Agent 365 Ask - send a prompt to an Agent Builder agent (or to Microsoft 365 Copilot) and get the answer back.
  Uses the Work IQ A2A API (workiq.svc.cloud.microsoft). Every Ask action IS billed in Copilot Credits: the tenant needs a
  usage-based billing plan and each calling user must be assigned to it. NOT deployed by default: add -IncludeAskConnector.

  What the script does:
    1. Installs missing prerequisites (Azure CLI, Power Platform CLI) with winget / dotnet.
    2. Signs in to Azure CLI (Entra) and pac (Power Platform).
    3. Creates or reuses the Entra app registration "Agent 365 Admin Connector" with delegated Graph permissions
       CopilotPackages.ReadWrite.All, CopilotPackages.Read.All, User.ReadBasic.All, offline_access, plus (only with
       -IncludeAskConnector) the Work IQ service principal and the delegated Work IQ permission WorkIQAgent.Ask,
       and grants admin consent.
    4. Creates or reuses the unmanaged solution "Agent365Admin" in the target environment.
    5. Creates the custom connectors in that solution, or updates them in place on re-runs (a connector that is still
       there after the solution was deleted is put back into the new solution). A new connector's ID is only reported
       and saved once the connector is really in the environment; one that fails is reported as NOT deployed, the
       others are still deployed, and the script ends with exit code 1.
    6. Reads each connector's own redirect URL (https://global.consent.azure-apim.net/redirect/<connector id>) and adds
       it to the Entra app's redirect URIs. Without it, creating a connection fails with AADSTS50011.
    7. Puts the client secret on the clipboard and opens the connector page. pac cannot store OAuth client secrets,
       so you paste it once per connector: Edit > Security > Client secret > Update connector (same secret for both).
    8. Imports three sample cloud flows into the same solution, wired to the 'Agent 365 Chat' connector through the connection
       reference "Agent 365 Chat":  "Agent 365 - Test Ask Copilot"  and  "Agent 365 - Test Ask agent by name or ID".
       They arrive turned off. You pick a connection for the connection reference once, turn a flow on and press Test.
       Best effort: if the import fails, the connectors are still deployed and the manual build steps are in
       connectors\Agent365Chat\README.md. Re-runs leave existing sample flows alone (see -ReinstallSampleFlows).

.PARAMETER EnvironmentId     Target environment ID: a GUID, or Default-<GUID> (needs Dataverse). Asked for if omitted - the only question.
.PARAMETER AppDisplayName    Entra app registration name.
.PARAMETER ConnectorId       Existing 'Agent 365 Admin' connector ID to update (overrides the saved one).
.PARAMETER AskConnectorId    Existing 'Agent 365 Ask' connector ID to update (overrides the saved one).
.PARAMETER ChatConnectorId   Existing 'Agent 365 Chat' connector ID to update (overrides the saved one).
.PARAMETER SkipChatConnector Leave out 'Agent 365 Chat' and its Graph permissions (Sites/Files/Mail/People/transcripts/chats/channel messages/connector items/meeting insights/usage reports).
.PARAMETER RedirectUri       Extra redirect URI(s) to add to the Entra app (comma-separated). Use it when the script could not
                             read a connector's redirect URL: copy it from the connector's Edit > 2. Security > Redirect URL.
.PARAMETER AgentLibrarySiteUrl  SharePoint site (e.g. https://contoso.sharepoint.com/sites/AI) in which to create the
                             "Agent Library" list that 'Agent 365 Chat' reads agents from when the tenant has no Agent 365 licence.
                             If the list cannot be created for you, the exact manual steps are printed; the deploy never fails on it.
.PARAMETER AgentLibraryListName Name of that list (default: Agent Library).
.PARAMETER RotateSecret      Create a new client secret even if the connectors already exist.
.PARAMETER IncludeAskConnector  Also deploy "Agent 365 Ask" (Work IQ; every call is billed in Copilot Credits) and its Work IQ permission.
.PARAMETER SkipAskConnector  No longer needed: leaving out "Agent 365 Ask" is the default. Still accepted so old commands keep working.
.PARAMETER SkipSampleFlows   Do not import the sample flows.
.PARAMETER ReinstallSampleFlows  Import the sample flows again even if they are already there (overwrites your changes to them;
                             you may have to turn them on again).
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
  [string[]]$RedirectUri,
  [string]$AgentLibrarySiteUrl,
  [string]$AgentLibraryListName = 'Agent Library',
  [switch]$RotateSecret,
  [switch]$IncludeAskConnector,
  [switch]$SkipAskConnector,
  [switch]$SkipSampleFlows,
  [switch]$ReinstallSampleFlows,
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
# 'Agent 365 Ask' uses Copilot Credits, so it is opt-in. -SkipAskConnector is the old switch for what is now the default.
if ($IncludeAskConnector -and $SkipAskConnector) { throw 'Use either -IncludeAskConnector or -SkipAskConnector, not both.' }
$skipAsk = -not $IncludeAskConnector
# Sample flows (imported into the solution after the connectors exist). Fixed IDs, so a re-run finds the same flows.
$sampleFlowDir = Join-Path $chatConnectorDir 'sample-flows'
$sampleFlows = @(
  @{ Id = '651493fa-3ab2-4b8c-b65c-2a593a02dfb5'; Name = 'Agent 365 - Test Ask Copilot';              File = 'TestAskCopilot.json'
     Description = 'Asks Microsoft 365 Copilot a question through the Agent 365 Chat connector (no Copilot Credits) and shows the answer.' },
  @{ Id = '2f83e680-2440-4c0c-a4eb-3f78a965b650'; Name = 'Agent 365 - Test Ask agent by name or ID'; File = 'TestAskAgentByNameOrId.json'
     Description = 'Asks one of your agents, by name or ID, through the Agent 365 Chat connector (no Copilot Credits) and shows the answer.' },
  @{ Id = '8c1d5b0e-6f3a-4e27-9b54-d0a7c3e91f46'; Name = 'Agent 365 - Summarize new emails (no credits)'; File = 'SummarizeNewEmails.json'; Outlook = $true
     Description = 'Summarizes every new email in your Inbox with Microsoft 365 Copilot, following the agent instructions you paste in, and emails you the summary. No Copilot Credits.' }
)
$sampleConnRefName = 'agent365chat'   # connection reference logical name: <publisher prefix>_agent365chat
$sampleOutlookRefName = 'agent365outlook'   # second connection reference (Office 365 Outlook), used by the email summary flow
$outlookRefTitle = 'Agent 365 - Office 365 Outlook'
$EnvIdRx = '^(Default-)?[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'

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
  # The other credit-free actions of Agent 365 Chat (all included with a Microsoft 365 Copilot licence):
  'Files.Read.All'                   = 'df85f4d6-205c-4ac5-a5ea-6bf408dba283'   # Copilot Retrieval API + Copilot Search API (with Sites.Read.All)
  'Sites.ReadWrite.All'              = '89fe6a52-be36-487e-b7d8-d061c450a026'   # add / update / remove rows of the Agent Library list
  'OnlineMeetingAiInsight.Read.All'  = '166741d6-eeb8-46fe-91f4-817d2af7bc88'   # meeting recap (Copilot AI insights)
  'OnlineMeetings.Read'              = '9be106e1-f4e3-4df5-bdff-e4bc531cbe43'   # find the meeting from its join link
  'Reports.Read.All'                 = '02e97553-ed7b-43d0-ab3c-f8bace0d040c'   # Copilot usage reports (the user also needs a reports/admin role)
  'User.Read'                        = 'e1fe6dd8-ba31-4d61-89e7-88639da4683d'   # 'Get my profile'
}
if (-not $SkipChatConnector) { foreach ($k in $ChatScopes.Keys) { $GraphScopes[$k] = $ChatScopes[$k] } }
# Work IQ (send a prompt to an agent). Billed in Copilot Credits.
$WorkIqAppId    = 'fdcc1f02-fc51-4226-8753-f668596af7f7'
$WorkIqAskScope = '0b1715fd-f4bf-4c63-b16d-5be31f9847c2'   # WorkIQAgent.Ask (delegated)
$WorkIqSettleSeconds = 10                                   # wait after creating the Work IQ service principal
$GlobalRedirectUri = 'https://global.consent.azure-apim.net/redirect'
# Connectors get their own redirect URL: $GlobalRedirectUri/<connectorinternalid without 'shared_'>. It is read after the deploy.
$ConsentHostRx = '^https://[a-z0-9-]+\.consent\.azure-apim\.(net|us|cn)/redirect(/[^\s?#]+)?$'
$RedirectLookupTries = 10; $RedirectLookupWaitSeconds = 6   # a new connector's internal id can take a moment to appear
$CreateVerifyTries = 6; $CreateVerifyWaitSeconds = 5        # a new connector must show up in `pac connector list` before its ID is trusted
$extraRedirectUris = @()
foreach ($u in @($RedirectUri)) { if ($u) { $extraRedirectUris += @(($u -split '[,;\s]+') | Where-Object { $_ }) } }
foreach ($u in $extraRedirectUris) { if ($u -notmatch '^https://[^\s/]+/\S*$') { throw "-RedirectUri '$u' is not an https URL." } }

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
function Rest-Get {
  # GET through `az rest` with the az sign-in (token for $Resource). Returns the parsed JSON, or $null on any failure.
  # Query values go through --url-parameters so no '&', '(' or ')' reaches az.cmd on Windows.
  param([string]$Url, [string]$Resource, [string[]]$Query)
  $a = @('rest','--method','get','--url',$Url,'--resource',$Resource)
  if ($Query) { $a += @('--url-parameters') + $Query }
  $o = Try-Native az ($a + @('-o','json'))
  if ($LASTEXITCODE -ne 0 -or -not $o -or -not $o.Trim()) { return $null }
  try { return ($o | ConvertFrom-Json) } catch { return $null }
}
function Rest-Send {
  # POST / PATCH a JSON body through `az rest` (the body goes through a temp file, so no quoting reaches az.cmd on Windows).
  # Never throws. Returns @{ Ok = <bool>; Out = <stdout and stderr as text> }.
  param([string]$Method, [string]$Url, [string]$Resource, [string]$BodyJson)
  $f = Join-Path ([IO.Path]::GetTempPath()) ("a365b-" + [guid]::NewGuid().ToString('N') + '.json')
  [System.IO.File]::WriteAllText($f, $BodyJson, $utf8NoBom)
  $eap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try {
    $out = (& az @('rest','--method',$Method,'--url',$Url,'--resource',$Resource,'--headers','Content-Type=application/json','--body',"@$f",'-o','json') 2>&1 | ForEach-Object { "$_" } | Out-String)
    return @{ Ok = ($LASTEXITCODE -eq 0); Out = "$out" }
  } catch { return @{ Ok = $false; Out = "$($_.Exception.Message)" } }
  finally { $ErrorActionPreference = $eap; Remove-Item $f -Force -ErrorAction SilentlyContinue }
}
function Write-Json($path, $obj) { [System.IO.File]::WriteAllText($path, ($obj | ConvertTo-Json -Depth 50), $utf8NoBom) }

if (-not (Test-Path (Join-Path $connectorDir 'apiDefinition.swagger.json'))) { throw "Connector files not found in $connectorDir" }

# ---------- 0. the one question: which environment ----------
function Read-EnvironmentId {
  # Asks until the answer is an environment ID. With -AllowEmpty, an empty answer is returned as '' (= show me the list).
  param([string]$Prompt, [switch]$AllowEmpty)
  for ($i = 1; $i -le 5; $i++) {
    $v = Read-Host $Prompt
    if ($null -eq $v) { $v = '' }
    $v = "$v".Trim().Trim('"').Trim("'").Trim()
    if ($v -match '/environments/((Default-)?[0-9a-fA-F-]{36})') { $v = $Matches[1] }   # a pasted maker-portal address works too
    if ($v -match $EnvIdRx) { return $v }
    if (-not $v -and $AllowEmpty) { return '' }
    if ($v) { Write-Host "    '$v' is not an environment ID. It looks like 1a2b3c4d-1111-2222-3333-1234567890ab (or Default-1a2b3c4d-...)." -ForegroundColor Yellow }
    else    { Write-Host '    Nothing entered.' -ForegroundColor Yellow }
  }
  throw 'No valid environment ID was entered. Run the script again when you have it.'
}
if ($EnvironmentId) {
  $EnvironmentId = $EnvironmentId.Trim()
  if ($EnvironmentId -notmatch $EnvIdRx) { throw "'$EnvironmentId' is not a valid environment ID (a GUID, or Default-<GUID>)." }
} else {
  Write-Host ''
  Write-Host ' Agent 365 connectors - zero-touch deploy' -ForegroundColor Cyan
  Write-Host ' The only thing to enter is the ID of the Power Platform environment to deploy to.'
  Write-Host ' Where to find it: https://make.powerautomate.com > pick the environment (top right) > gear icon > Session details'
  Write-Host ' > Environment ID. It is also in the address bar: make.powerautomate.com/environments/<ENVIRONMENT ID>/...'
  Write-Host ' (Do not have it? Just press Enter: you sign in first and then choose from the list of your environments.)'
  Write-Host ''
  $EnvironmentId = Read-EnvironmentId -Prompt 'Environment ID' -AllowEmpty
  if ($EnvironmentId) {
    Write-Host ''
    Write-Host ' Thank you. Nothing else to type: sign in when a browser window opens (use a Global Administrator).' -ForegroundColor Green
  }
}
if (-not $skipAsk -and -not (Test-Path (Join-Path $askConnectorDir 'apiDefinition.swagger.json'))) {
  throw "Connector files not found in $askConnectorDir (leave out -IncludeAskConnector to deploy without it)"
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
if ($who -notmatch 'Tenant|User') { Run pac @('auth','create','--tenant',$TenantId) | Out-Null }
elseif ($who -match '(?i)Tenant Id:\s*([0-9a-f-]{36})' -and $Matches[1] -ne $TenantId) {
  # The app registration (az) and the connectors (pac) must be in the same tenant, or every connection fails to sign in.
  Warn "The pac profile is for tenant $($Matches[1]), not $TenantId. Signing pac in to $TenantId..."
  Run pac @('auth','create','--tenant',$TenantId) | Out-Null
}
else { Ok 'Existing pac profile found' }

# ---------- 3. environment ----------
Step 'Choosing target environment'
if (-not $EnvironmentId) {
  Write-Host (Try-Native pac @('env','list'))
  $EnvironmentId = Read-EnvironmentId -Prompt 'Environment ID (copy it from the list above)'
}
Run pac @('env','select','--environment',$EnvironmentId) | Out-Null
Ok "Target: $EnvironmentId"
$stateDir  = Join-Path (Join-Path $root '.deploy-state') $EnvironmentId
New-Item -ItemType Directory -Force -Path $stateDir | Out-Null
$statePath = Join-Path $stateDir 'agent365-connector.json'
$state = $null
if (Test-Path $statePath) { try { $state = [System.IO.File]::ReadAllText($statePath) | ConvertFrom-Json } catch { } }

# ---------- 4. Entra app registration ----------
Step "Entra app registration '$AppDisplayName'"
# --display-name is a "starts with" search, so keep only the exact name
$apps = Az-Json @('ad','app','list','--display-name',$AppDisplayName)   # into a variable first: PS 5.1 emits a JSON array as ONE object
$app = $null
foreach ($a in @($apps)) { if ($a -and -not $app -and $a.displayName -eq $AppDisplayName) { $app = $a } }
if (-not $app) {
  $app = Az-Json @('ad','app','create','--display-name',$AppDisplayName,'--sign-in-audience','AzureADMyOrg','--web-redirect-uris',$GlobalRedirectUri)
  if (-not $app -or -not $app.appId) { throw "Could not create the app registration '$AppDisplayName'." }
  Ok "Created app $($app.appId)"
} else {
  Ok "Reusing app $($app.appId)"
}
$ClientId = $app.appId
$appRedirectUris = @()
if ($app.PSObject.Properties['web'] -and $app.web -and $app.web.PSObject.Properties['redirectUris']) { $appRedirectUris = @($app.web.redirectUris | Where-Object { $_ }) }

function Add-AppRedirectUris {
  # Adds redirect URIs to the Entra app and returns the ones that were missing.
  # `az ad app update --web-redirect-uris` REPLACES the list, so the existing URIs are always sent too.
  param([string[]]$Uris)
  $new = @($Uris | Where-Object { $_ -and ($script:appRedirectUris -notcontains $_) } | Select-Object -Unique)
  if ($new.Count -eq 0) { return ,@() }
  $all = @($script:appRedirectUris) + $new
  Run az (@('ad','app','update','--id',$ClientId,'--web-redirect-uris') + $all) | Out-Null
  $script:appRedirectUris = $all
  return ,$new
}
$added = Add-AppRedirectUris (@($GlobalRedirectUri) + $extraRedirectUris)
if ($added.Count -gt 0) { Ok ("Added redirect URI(s): " + ($added -join ', ')) }

$perm = ($GraphScopes.Values | ForEach-Object { "$_=Scope" })
Run az (@('ad','app','permission','add','--id',$ClientId,'--api',$GraphAppId,'--api-permissions') + $perm) | Out-Null
Ok ("Delegated Graph permissions: " + ($GraphScopes.Keys -join ', '))

$workIqReady = $false
if (-not $skipAsk) {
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
$script:solutionCreated = $false
Step "Solution '$solutionName'"
$solList = Try-Native pac @('solution','list','--environment',$EnvironmentId)
if ($solList -match "(?i)\b$solutionName\b") {
  Ok 'Solution exists - reusing'
} else {
  $script:solutionCreated = $true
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
$PowerAppsApis     = 'https://api.powerapps.com/providers/Microsoft.PowerApps/apis'
$PowerAppsResource = 'https://service.powerapps.com/'

function Get-ConnectorList {
  # `pac connector list` as text ('' when it cannot be read). One retry: the first call after sign-in sometimes fails.
  for ($i = 1; $i -le 2; $i++) {
    $t = [string](Try-Native pac @('connector','list','--environment',$EnvironmentId))
    if ($LASTEXITCODE -eq 0 -and $t.Trim()) { return $t }
    if ($i -lt 2) { Start-Sleep -Seconds 3 }
  }
  # pac could not list them: read the same table from Dataverse, in the same "<id>  <name>  <display name>" shape.
  if ($orgUrl) {
    $rows = Rest-Get "$orgUrl/api/data/v9.2/connectors" $orgUrl @('$select=connectorid,name,displayname', '$filter=statecode eq 0')
    if ($rows -and $rows.PSObject.Properties['value']) {
      $lines = @(@($rows.value) | Where-Object { $_ -and $_.connectorid } | ForEach-Object { "$($_.connectorid)  $($_.name)  $($_.displayname)" })
      if ($lines.Count -eq 0) { return 'No connectors found in the environment.' }
      return ($lines -join "`n")
    }
  }
  return ''
}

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

function Get-RuntimeApis {
  # The environment's custom connectors as Power Platform runs them (Power Apps API). $null when it cannot be read.
  $all = Rest-Get $PowerAppsApis $PowerAppsResource @('api-version=2016-11-01', "`$filter=environment eq '$EnvironmentId' and IsCustomApi eq 'True'")
  if (-not $all -or -not $all.PSObject.Properties['value']) { return $null }
  return ,@(@($all.value) | Where-Object { $_ -and $_.PSObject.Properties['properties'] -and $_.properties })
}

function Find-RuntimeApis {
  # The runtime connectors with exactly this display name.
  param($Apis, [string]$Title)
  return ,@(@($Apis) | Where-Object { $_ -and "$($_.properties.displayName)" -eq $Title })
}

function Get-OrgUrl {
  # The environment's Dataverse URL: 'Org URL:' from `pac org who`, else this environment's row in `pac env list`.
  $t = Try-Native pac @('org','who','--environment',$EnvironmentId)
  if ($t -match '(?im)^\s*Org URL:\s*(https://[^\s/]+)') { return $Matches[1] }
  foreach ($line in ((Try-Native pac @('env','list')) -split "`r?`n")) {
    if ($line.IndexOf($EnvironmentId, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $line -match '(https://[^\s/]+)') { return $Matches[1] }
  }
  return $null
}

function Get-ConnectorRow {
  # The connector's Dataverse row. Returns @{ Read = <could Dataverse be read>; Row = <the row or $null> }.
  param([string]$Id)
  if (-not $orgUrl -or -not $Id) { return @{ Read = $false; Row = $null } }
  $rows = Rest-Get "$orgUrl/api/data/v9.2/connectors" $orgUrl @('$select=name,displayname,connectorinternalid,statecode', "`$filter=connectorid eq $Id")
  if (-not $rows) { return @{ Read = $false; Row = $null } }
  return @{ Read = $true; Row = (@($rows.value) | Where-Object { $_ } | Select-Object -First 1) }
}

function Sync-ScriptOperations {
  # `pac connector update` sends the definition, the properties and the custom code, but NOT the list of operations the
  # custom code runs for (scriptOperations): only `pac connector create` stores it. When the list in apiProperties.json
  # differs from the connector's Dataverse row, the row's 'scriptoperations' column is set through the Dataverse Web API
  # (together with the definition, so Power Platform re-provisions the connector with both).
  # Never throws: when it cannot be done, the one manual step is printed.
  param([string]$Id, [string]$Dir, [string]$Title)
  $want = @()
  try { $pj = [System.IO.File]::ReadAllText((Join-Path $Dir 'apiProperties.json')) | ConvertFrom-Json
        if ($pj.properties.PSObject.Properties['scriptOperations']) { $want = @($pj.properties.scriptOperations | Where-Object { $_ }) } } catch { }
  if ($want.Count -eq 0 -or -not (Test-Path (Join-Path $Dir 'script.csx'))) { return }
  $manual = "'$Title': the custom code is not switched on for every operation yet. One manual step: $Title > Edit > 4. Code > Operations > tick " + ($want -join ', ') + " > Update connector."
  function Read-Ops {
    if (-not $orgUrl) { return $null }
    $rows = Rest-Get "$orgUrl/api/data/v9.2/connectors" $orgUrl @('$select=scriptoperations', "`$filter=connectorid eq $Id")
    if (-not $rows -or -not $rows.PSObject.Properties['value']) { return $null }
    $row = @($rows.value) | Where-Object { $_ } | Select-Object -First 1
    if (-not $row) { return $null }
    $txt = $(if ($row.PSObject.Properties['scriptoperations']) { "$($row.scriptoperations)" } else { '' })
    return ,@([regex]::Matches($txt, '[A-Za-z0-9_\-]+') | ForEach-Object { $_.Value })
  }
  function Same($a, $b) { return ((@($a | Sort-Object) -join '|') -eq (@($b | Sort-Object) -join '|')) }
  $have = Read-Ops
  if ($null -eq $have) { Warn $manual; Warn '  (Skip it if the connector already lists them there. The script could not read the connector from Dataverse to check.)'; return }
  if (Same $have $want) { return }
  $body = @{ scriptoperations = (ConvertTo-Json -InputObject @($want) -Compress); openapidefinition = [System.IO.File]::ReadAllText((Join-Path $Dir 'apiDefinition.swagger.json')) } | ConvertTo-Json -Compress
  $r = Rest-Send 'patch' "$orgUrl/api/data/v9.2/connectors($Id)" $orgUrl $body
  $now = $(if ($r.Ok) { Read-Ops } else { $null })
  if ($r.Ok -and $null -ne $now -and (Same $now $want)) { Ok ("Custom code now runs for: " + ($want -join ', ')) }
  else { Warn $manual }
}

function Deploy-Connector {
  # Updates the existing connector in place, or creates it in the solution.
  # Returns @{ Id; Status } with Status 'updated' | 'created' | 'skipped' (exists, ID unknown) | 'failed'.
  # Never creates a second copy, and never reports an ID that is not a connector in this environment.
  param([string]$Dir, [string]$Title, [string]$SavedId, [bool]$SavedIdFromState, [string]$IdSwitch, [string]$List, [bool]$DeployedBefore)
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
  $listReadable = [regex]::IsMatch($List, $GuidRx) -or $List -match '(?i)No connectors found'

  function Add-ToSolution([string]$Id) {
    # `connector update --solution-unique-name` should already do this; a freshly re-created solution gets an explicit add too.
    if ($script:solutionCreated) { $null = Try-Native pac @('solution','add-solution-component','--solutionUniqueName',$solutionName,'--component',$Id,'--componentType','372','--environment',$EnvironmentId) }
  }

  try {
    # 1. The ID passed in or saved by the last run: update it directly - unless it is plainly gone.
    if ($SavedId) {
      if ($SavedIdFromState -and $listReadable -and $List.IndexOf($SavedId, [StringComparison]::OrdinalIgnoreCase) -lt 0) {
        Warn "The ID saved by an earlier run ($SavedId) is not a connector in this environment (any more). Ignoring it."
      } else {
        $null = Try-Native pac (@('connector','update','--connector-id',$SavedId) + $common)
        if ($LASTEXITCODE -eq 0) { Add-ToSolution $SavedId; Ok "Updated connector $SavedId"; Sync-ScriptOperations $SavedId $Dir $Title; return @{ Id = $SavedId; Status = 'updated' } }
        Warn "Could not update connector $SavedId (deleted?). Looking it up by name."
      }
    }

    # 2. By name in `pac connector list`.
    $found = Find-ConnectorIds $List $Title
    if ($found.Count -gt 1) { Warn ("Several connectors named '$Title': " + ($found -join ', ') + ". Updating the first; delete the others.") }
    if ($found.Count -ge 1) {
      $id = $found[0]
      Run pac (@('connector','update','--connector-id',$id) + $common) | Out-Null
      Add-ToSolution $id
      Ok "Updated connector $id"
      Sync-ScriptOperations $id $Dir $Title
      return @{ Id = $id; Status = 'updated' }
    }
    if ($List.IndexOf($Title, [StringComparison]::OrdinalIgnoreCase) -ge 0 -or ($DeployedBefore -and -not $listReadable)) {
      Warn "'$Title' may already exist but its ID could not be read. Skipped so no duplicate is created."
      Warn "Re-run with -$IdSwitch <id> (the ID is in the connector's URL in the maker portal)."
      return @{ Id = $null; Status = 'skipped' }
    }

    # 3. Not in Dataverse. If Power Platform already runs a connector with this name (made outside a solution), do not add a second one.
    $live = Find-RuntimeApis $script:runtimeApis $Title
    if ($live.Count -ge 1) {
      Warn "A connector named '$Title' already exists in this environment, outside a solution ($(@($live | ForEach-Object { $_.name }) -join ', '))."
      Warn "Skipped so no duplicate is created. Delete it in the maker portal (Custom connectors) and re-run, or re-run with -$IdSwitch <id>."
      return @{ Id = $null; Status = 'skipped' }
    }

    # 4. Create it. The new ID is only accepted once the connector is really there.
    $out = Run pac (@('connector','create') + $common)
    $cands  = @([regex]::Matches($out, $GuidRx) | ForEach-Object { $_.Value } |
      Where-Object { $EnvironmentId -notlike "*$_" -and $_ -ne $TenantId -and $_ -ne $ClientId } | Select-Object -Unique)
    $before = @([regex]::Matches($List, $GuidRx) | ForEach-Object { $_.Value })
    $id = $null; $after = ''
    for ($i = 1; $i -le $CreateVerifyTries -and -not $id; $i++) {
      $after = Get-ConnectorList
      $id = $cands | Where-Object { $after.IndexOf($_, [StringComparison]::OrdinalIgnoreCase) -ge 0 } | Select-Object -First 1   # pac's "created with ID", confirmed
      if (-not $id) { $id = (Find-ConnectorIds $after $Title) | Where-Object { $before -notcontains $_ } | Select-Object -First 1 }   # or the new row with this name
      if (-not $id -and $i -lt $CreateVerifyTries) { Start-Sleep -Seconds $CreateVerifyWaitSeconds }
    }
    if (-not $id -and -not [regex]::IsMatch($after, $GuidRx)) {
      # `pac connector list` cannot be read at all: ask Dataverse for the row instead.
      foreach ($c in $cands) { if (-not $id) { $row = Get-ConnectorRow $c; if ($row.Row) { $id = $c } } }
    }
    if (-not $id) {
      Write-Host "    pac connector create said:" -ForegroundColor Yellow
      Write-Host (($out.Trim() -split "`r?`n" | ForEach-Object { "      $_" }) -join "`n")
      foreach ($c in $cands) {
        $row = Get-ConnectorRow $c
        Write-Host ("      Dataverse row $c : " + $(if (-not $row.Read) { 'could not be read' } elseif ($row.Row) { "exists (statecode $($row.Row.statecode), internal id '$($row.Row.connectorinternalid)')" } else { 'does not exist' }))
      }
      Write-Host "    '$Title' was NOT created: pac reported success, but no such connector is in the environment." -ForegroundColor Red
      return @{ Id = $null; Status = 'failed'; Why = 'pac connector create reported success, but the connector is not in the environment (Power Platform rejected it afterwards).' }
    }
    Ok "Created connector $id"
    return @{ Id = $id; Status = 'created' }
  } catch {
    Write-Host "    '$Title' was NOT deployed (the error is in the lines above)." -ForegroundColor Red
    return @{ Id = $null; Status = 'failed'; Why = ("$($_.Exception.Message)" -replace "^'pac connector (\w+) .*' failed", "'pac connector `$1' failed") + ' - its output is just above the red line.' }
  } finally { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }
}

$orgUrl = Get-OrgUrl
$list = Get-ConnectorList
$script:runtimeApis = Get-RuntimeApis
$savedId = $null; $savedAskId = $null; $savedChatId = $null
if ($state) {
  if ($state.PSObject.Properties['connectorId'])    { $savedId    = $state.connectorId }
  if ($state.PSObject.Properties['askConnectorId']) { $savedAskId = $state.askConnectorId }
  if ($state.PSObject.Properties['chatConnectorId']) { $savedChatId = $state.chatConnectorId }
}
foreach ($pair in @(@('ConnectorId',$ConnectorId), @('AskConnectorId',$AskConnectorId), @('ChatConnectorId',$ChatConnectorId))) {
  if ($pair[1] -and $pair[1].Trim() -notmatch "^$GuidRx$") { throw "-$($pair[0]) '$($pair[1])' is not a connector ID (a GUID)." }
}

# One entry per connector to deploy, in order: Admin, Chat, Ask.
$connectors = @(@{ Key = 'admin'; Dir = $connectorDir; Title = $connectorTitle; Saved = $savedId; Explicit = $ConnectorId; Switch = 'ConnectorId' })
if (-not $SkipChatConnector) { $connectors += @{ Key = 'chat'; Dir = $chatConnectorDir; Title = $chatConnectorTitle; Saved = $savedChatId; Explicit = $ChatConnectorId; Switch = 'ChatConnectorId' } }
if (-not $skipAsk)  { $connectors += @{ Key = 'ask';  Dir = $askConnectorDir;  Title = $askConnectorTitle;  Saved = $savedAskId;  Explicit = $AskConnectorId;  Switch = 'AskConnectorId' } }
foreach ($c in $connectors) {
  $fromState = -not $c.Explicit
  $tryId = $(if ($c.Explicit) { $c.Explicit.Trim() } else { $c.Saved })
  $r = Deploy-Connector -Dir $c.Dir -Title $c.Title -SavedId $tryId -SavedIdFromState $fromState -IdSwitch $c.Switch -List $list -DeployedBefore ([bool]$state)
  $c.Id = $r.Id; $c.Status = $r.Status; $c.Why = $(if ($r.ContainsKey('Why')) { $r.Why } else { $null })
}
$connectorId = $connectors[0].Id
$chatConnectorId = $savedChatId; $askConnectorId = $savedAskId   # a connector left out of this run keeps its saved ID
foreach ($c in $connectors) { if ($c.Key -eq 'chat') { $chatConnectorId = $c.Id } elseif ($c.Key -eq 'ask') { $askConnectorId = $c.Id } }
$isNew = @($connectors | Where-Object { $_.Status -eq 'created' }).Count -gt 0
$failed = @($connectors | Where-Object { $_.Status -eq 'failed' })
$live = @($connectors | Where-Object { $_.Status -eq 'updated' -or $_.Status -eq 'created' })

# ---------- 7. each connector's own redirect URL -> Entra app ----------
# Power Platform signs connections in through a per-connector redirect URL,
#   https://global.consent.azure-apim.net/redirect/<connectorinternalid without 'shared_'>
# whatever redirectUrl the properties file asked for. If it is not on the app registration, sign-in fails with AADSTS50011.
function Get-ConnectorRuntime {
  # Reads one connector as Power Platform runs it.
  # Returns @{ Uris = <its redirect URL(s)>; Missing = <$true when it is certainly not provisioned> }.
  param([string]$Id, [string]$Title, $Apis)
  $uris = @(); $internal = $null; $rowRead = $false
  # 1. Dataverse: connectors row -> connectorinternalid (shared_<name>-5f<hex>)
  if ($Id) {
    for ($i = 1; $i -le $RedirectLookupTries -and -not $internal; $i++) {
      $row = Get-ConnectorRow $Id
      if (-not $row.Read) { break }   # no access / no answer: retrying will not help
      $rowRead = $true
      if ($row.Row -and $row.Row.connectorinternalid) { $internal = [string]$row.Row.connectorinternalid }
      elseif ($i -lt $RedirectLookupTries) { Start-Sleep -Seconds $RedirectLookupWaitSeconds }
    }
  }
  # 2. Power Apps API: the connector as the runtime sees it, with the exact redirectUrl
  $hits = @()
  if ($internal) {
    $uris += "$GlobalRedirectUri/" + ($internal -replace '^shared_','')
    $api = Rest-Get "$PowerAppsApis/$internal" $PowerAppsResource @('api-version=2016-11-01', "`$filter=environment eq '$EnvironmentId'")
    if ($api) { $hits = @($api) }
  } else {
    # by display name; several with this name (an older copy is still there): register every one's URL, extra URIs are harmless
    $hits = Find-RuntimeApis $Apis $Title
  }
  foreach ($h in $hits) {
    $u = $null
    try { $u = [string]$h.properties.connectionParameters.token.oAuthSettings.redirectUrl } catch { }
    if ($u -and $u -match $ConsentHostRx) { $uris += $u }
    elseif (-not $internal -and $h.PSObject.Properties['name'] -and "$($h.name)" -like 'shared_*') { $uris += "$GlobalRedirectUri/" + ("$($h.name)" -replace '^shared_','') }
  }
  $missing = (-not $internal) -and $rowRead -and ($null -ne $Apis) -and ($hits.Count -eq 0)
  return @{ Uris = @($uris | Where-Object { $_ -and $_ -ne $GlobalRedirectUri } | Select-Object -Unique); Missing = $missing }
}

Step 'Redirect URLs on the Entra app'
$runtimeApisNow = Get-RuntimeApis
$redirectTodo = @(); $found = @(); $notProvisioned = @()
foreach ($c in $connectors) {
  if ($c.Status -eq 'failed') { continue }
  $rt = Get-ConnectorRuntime -Id $c.Id -Title $c.Title -Apis $runtimeApisNow
  if ($rt.Uris.Count -gt 0) { $found += @{ Title = $c.Title; Uris = $rt.Uris } }
  elseif ($rt.Missing -and $c.Id) {
    Warn "'$($c.Title)': Dataverse has the connector ($($c.Id)) but Power Platform has not provisioned it (see the end of this output)."
    $notProvisioned += $c
  }
  else { Warn "'$($c.Title)': could not read its redirect URL (see the end of this output)."; $redirectTodo += $c.Title }
}
if ($found.Count -gt 0) {
  try {
    $added = Add-AppRedirectUris @($found | ForEach-Object { $_.Uris })   # one update for all connectors
    foreach ($f in $found) {
      $isAdded = @($f.Uris | Where-Object { $added -contains $_ }).Count -gt 0
      Ok ("'$($f.Title)': " + $(if ($isAdded) { 'added ' } else { 'already registered: ' }) + ($f.Uris -join ', '))
    }
  } catch {
    Warn "Could not add the redirect URLs to the app: $($_.Exception.Message)"
    foreach ($f in $found) { Warn "  '$($f.Title)': $($f.Uris -join ', ')"; $redirectTodo += $f.Title }
  }
}

# ---------- 7b. Agent Library list (optional; never fails the deploy) ----------
# 'Agent 365 Chat' can read an agent's instructions and knowledge links from a SharePoint list instead of the Copilot admin
# catalog (which needs an Agent 365 licence). Columns: Title, AgentId, Instructions, KnowledgeUrls, WebSearch, Description.
$GraphUrl = 'https://graph.microsoft.com'
$libraryManual = $null   # set when the list has to be made by hand; printed at the end
$libraryDone = $false
if ($AgentLibrarySiteUrl) {
  Step "Agent Library list '$AgentLibraryListName'"
  $su = $null
  if (-not [Uri]::TryCreate($AgentLibrarySiteUrl.Trim(), [UriKind]::Absolute, [ref]$su) -or $su.Scheme -ne 'https') {
    Warn "-AgentLibrarySiteUrl '$AgentLibrarySiteUrl' is not a site address like https://contoso.sharepoint.com/sites/AI. The list step was skipped; everything else was deployed."
    $AgentLibrarySiteUrl = $null
  }
}
if ($AgentLibrarySiteUrl) {
  try {
    $sitePath = [Uri]::UnescapeDataString($su.AbsolutePath).Trim('/')
    $AgentLibrarySiteUrl = "https://$($su.Host)" + $(if ($sitePath) { "/$sitePath" } else { '' })
    $siteRef = "$GraphUrl/v1.0/sites/$($su.Host)" + $(if ($sitePath) { ':/' + (($sitePath -split '/' | ForEach-Object { [Uri]::EscapeDataString($_) }) -join '/') } else { '' })
    $site = Rest-Get $siteRef $GraphUrl @('$select=id')
    if (-not $site -or -not $site.PSObject.Properties['id']) { throw 'the site could not be opened with the Azure CLI sign-in (it has no SharePoint permission, or the address is wrong)' }
    $lists = Rest-Get "$GraphUrl/v1.0/sites/$($site.id)/lists" $GraphUrl @('$select=id,displayName', '$top=200')
    $existing = $null
    if ($lists -and $lists.PSObject.Properties['value']) { $existing = @($lists.value) | Where-Object { $_ -and "$($_.displayName)" -eq $AgentLibraryListName } | Select-Object -First 1 }
    if ($existing) { Ok "The list already exists on $AgentLibrarySiteUrl - left as it is."; $libraryDone = $true }
    else {
      $listBody = [ordered]@{
        displayName = $AgentLibraryListName
        list    = @{ template = 'genericList' }
        columns = @(
          @{ name = 'AgentId';       text = @{ } },
          @{ name = 'Instructions';  text = @{ allowMultipleLines = $true; textType = 'plain'; linesForEditing = 12 } },
          @{ name = 'KnowledgeUrls'; text = @{ allowMultipleLines = $true; textType = 'plain'; linesForEditing = 6 } },
          @{ name = 'WebSearch';     boolean = @{ } },
          @{ name = 'Description';   text = @{ } }
        )
      } | ConvertTo-Json -Depth 6 -Compress
      $r = Rest-Send 'post' "$GraphUrl/v1.0/sites/$($site.id)/lists" $GraphUrl $listBody
      if (-not $r.Ok) { throw ('the list could not be created with the Azure CLI sign-in' + $(if ($r.Out -match '(?i)403|forbidden|access ?denied|insufficient|unauthorized') { ' (it has no permission to change SharePoint)' } else { '' })) }
      Ok "Created the list on $AgentLibrarySiteUrl (columns: Title, AgentId, Instructions, KnowledgeUrls, WebSearch, Description)."
      $libraryDone = $true
    }
  } catch {
    Warn "Not created automatically: $($_.Exception.Message)"
    Warn 'That is normal. Create it by hand - the steps are at the end of this output. Everything else was deployed.'
    $libraryManual = $AgentLibrarySiteUrl
  }
}

# ---------- 7c. sample flows (best effort; never fails the deploy) ----------
# Three cloud flows + two connection references ('Agent 365 Chat', and Office 365 Outlook for the email summary flow), packed as an unmanaged solution with the SAME unique name
# and imported. Importing an unmanaged solution only adds or updates the components in the file; it never removes components
# the solution already has, so the connectors stay in it. The connector itself is not in the file: the connection reference
# points at the connector that is already in the environment (by its internal name and its Dataverse ID).
function Xml-Esc([string]$t) { return [System.Security.SecurityElement]::Escape($t) }
function Install-SampleFlows {
  # Returns @{ Status = 'installed' | 'present' | 'failed'; Why; ConnRef; Connector; Imported = names of the flows imported now }
  param([string]$ChatId, [string]$PreviousConnector, [string]$SummaryTo)
  $internal = $null; $logical = $null
  for ($i = 1; $i -le $RedirectLookupTries -and -not $internal; $i++) {
    $row = Get-ConnectorRow $ChatId
    if (-not $row.Read) { break }
    if ($row.Row -and $row.Row.connectorinternalid) { $internal = [string]$row.Row.connectorinternalid; $logical = [string]$row.Row.name }
    elseif ($i -lt $RedirectLookupTries) { Start-Sleep -Seconds $RedirectLookupWaitSeconds }
  }
  if (-not $internal) { return @{ Status = 'failed'; Why = "the internal name of '$chatConnectorTitle' could not be read from Dataverse" } }
  foreach ($f in $sampleFlows) { if (-not (Test-Path (Join-Path $sampleFlowDir $f.File))) { return @{ Status = 'failed'; Why = "the flow template $($f.File) is missing from $sampleFlowDir" } } }

  # The solution as it is in the environment: its publisher (the import must name the same one) and version.
  $pubName = 'PowerOfAutomation'; $pubPrefix = 'poa'; $pubOption = $null; $version = '1.0'; $friendly = 'Agent 365 Admin'
  $sol = Rest-Get "$orgUrl/api/data/v9.2/solutions" $orgUrl @('$select=friendlyname,version', "`$filter=uniquename eq '$solutionName'", '$expand=publisherid($select=uniquename,customizationprefix,customizationoptionvalueprefix)')
  if ($sol -and $sol.PSObject.Properties['value']) {
    $sr = @($sol.value) | Where-Object { $_ } | Select-Object -First 1
    if ($sr) {
      if ("$($sr.version)" -match '^\d+(\.\d+){1,3}$') { $version = "$($sr.version)" }
      if ($sr.friendlyname) { $friendly = "$($sr.friendlyname)" }
      $pb = $(if ($sr.PSObject.Properties['publisherid']) { $sr.publisherid } else { $null })
      if ($pb -and "$($pb.uniquename)" -match '^[A-Za-z_][A-Za-z0-9_]*$' -and "$($pb.customizationprefix)" -match '^[A-Za-z][A-Za-z0-9]{1,7}$') {
        $pubName = "$($pb.uniquename)"; $pubPrefix = "$($pb.customizationprefix)"
        if ("$($pb.customizationoptionvalueprefix)" -match '^\d{5}$') { $pubOption = "$($pb.customizationoptionvalueprefix)" }
      }
    }
  }
  $connRef = "${pubPrefix}_$sampleConnRefName"

  # Already there? Then leave them alone: the user may have turned them on or changed them.
  $ids = @($sampleFlows | ForEach-Object { $_.Id })
  $wf = Rest-Get "$orgUrl/api/data/v9.2/workflows" $orgUrl @('$select=workflowid,name,statecode', ('$filter=' + (($ids | ForEach-Object { "workflowid eq $_" }) -join ' or ')))
  $readable = [bool]($wf -and $wf.PSObject.Properties['value'])
  $have = @(); if ($readable) { $have = @(@($wf.value) | Where-Object { $_ -and $_.workflowid } | ForEach-Object { "$($_.workflowid)".ToLowerInvariant() }) }
  $present = $(if ($readable) { $have.Count -eq $ids.Count } else { [bool]$PreviousConnector })
  $sameConnector = (-not $PreviousConnector -or $PreviousConnector -eq $internal)
  if ($present -and -not $ReinstallSampleFlows -and $sameConnector) {
    return @{ Status = 'present'; ConnRef = $connRef; Connector = $internal }
  }
  # Flows that are already there are left alone (the user may have changed them or turned them on): only the missing ones are
  # imported - unless everything is asked for again, or the connector they point at was replaced.
  $batch = @($sampleFlows)
  if ($readable -and -not $ReinstallSampleFlows -and $sameConnector -and $have.Count -gt 0) { $batch = @($sampleFlows | Where-Object { $have -notcontains $_.Id }) }
  $outlookRef = "${pubPrefix}_$sampleOutlookRefName"
  $needOutlook = [bool](@($batch | Where-Object { $_.Outlook }).Count)

  $work = Join-Path ([IO.Path]::GetTempPath()) ("a365s-" + [guid]::NewGuid().ToString('N'))
  try {
    $solDir = Join-Path $work $solutionName
    New-Item -ItemType Directory -Force -Path $solDir | Out-Null
    Push-Location $solDir
    try { Run pac @('solution','init','--publisher-name',$pubName,'--publisher-prefix',$pubPrefix) | Out-Null } finally { Pop-Location }
    $src = Join-Path $solDir 'src'
    $other = Join-Path $src 'Other'

    # Solution.xml: same solution, same publisher, the flows as root components (a connection reference is not one).
    $solXmlPath = Join-Path $other 'Solution.xml'
    $x = [System.IO.File]::ReadAllText($solXmlPath)
    $x = [regex]::Replace($x, '(<LocalizedName description=")[^"]*(" languagecode="1033")', ('${1}' + (Xml-Esc $friendly).Replace('$','$$') + '${2}'), 1)
    $x = [regex]::Replace($x, '<Version>[^<]*</Version>', "<Version>$version</Version>", 1)
    if ($pubOption) { $x = [regex]::Replace($x, '<CustomizationOptionValuePrefix>[^<]*</CustomizationOptionValuePrefix>', "<CustomizationOptionValuePrefix>$pubOption</CustomizationOptionValuePrefix>", 1) }
    $roots = ($batch | ForEach-Object { "      <RootComponent type=`"29`" id=`"{$($_.Id)}`" behavior=`"0`" />" }) -join "`r`n"
    if ($x -notmatch '<RootComponents\s*/>') { throw 'unexpected Solution.xml from pac solution init' }
    $x = [regex]::Replace($x, '<RootComponents\s*/>', "<RootComponents>`r`n$roots`r`n    </RootComponents>", 1)
    [System.IO.File]::WriteAllText($solXmlPath, $x, $utf8NoBom)

    # Customizations.xml: the connection reference for the custom connector (internal name + Dataverse ID of the connector).
    $custPath = Join-Path $other 'Customizations.xml'
    $c = [System.IO.File]::ReadAllText($custPath)
    $cr = @(
      '  <connectionreferences>',
      "    <connectionreference connectionreferencelogicalname=`"$connRef`">",
      "      <connectionreferencedisplayname>$(Xml-Esc $chatConnectorTitle)</connectionreferencedisplayname>",
      "      <connectorid>/providers/Microsoft.PowerApps/apis/$(Xml-Esc $internal)</connectorid>",
      '      <customconnectorid>',
      "        <connectorid>$($ChatId.ToLowerInvariant())</connectorid>",
      '      </customconnectorid>',
      "      <description>Connection the sample flows use for the $(Xml-Esc $chatConnectorTitle) custom connector</description>",
      '      <iscustomizable>1</iscustomizable>',
      '      <statecode>0</statecode>',
      '      <statuscode>1</statuscode>',
      '    </connectionreference>'
    )
    # A Microsoft connector (Office 365 Outlook) needs no customconnectorid: its API name is the same in every environment.
    if ($needOutlook) {
      $cr += @(
        "    <connectionreference connectionreferencelogicalname=`"$outlookRef`">",
        "      <connectionreferencedisplayname>$(Xml-Esc $outlookRefTitle)</connectionreferencedisplayname>",
        '      <connectorid>/providers/Microsoft.PowerApps/apis/shared_office365</connectorid>',
        '      <description>Office 365 Outlook connection of the email summary sample flow: reads new emails and sends the summary</description>',
        '      <iscustomizable>1</iscustomizable>',
        '      <statecode>0</statecode>',
        '      <statuscode>1</statuscode>',
        '    </connectionreference>'
      )
    }
    $cr = ($cr + '  </connectionreferences>') -join "`r`n"
    if ($c -notmatch '(?m)^\s*<Languages>') { throw 'unexpected Customizations.xml from pac solution init' }
    $c = ([regex]'(?m)^(\s*)<Languages>').Replace($c, ($cr.Replace('$','$$') + "`r`n" + '${1}<Languages>'), 1)
    [System.IO.File]::WriteAllText($custPath, $c, $utf8NoBom)

    # Workflows\<name>-<ID>.json (the flow) and .json.data.xml (its Dataverse row; imported turned off: StateCode 0).
    $wfDir = Join-Path $src 'Workflows'
    New-Item -ItemType Directory -Force -Path $wfDir | Out-Null
    foreach ($f in $batch) {
      $json = [System.IO.File]::ReadAllText((Join-Path $sampleFlowDir $f.File))
      if ($logical) { $json = $json.Replace('__CHAT_LOGICAL_NAME__', $logical) }
      else { $json = [regex]::Replace($json, ',\s*"logicalName":\s*"__CHAT_LOGICAL_NAME__"', '') }
      $json = $json.Replace('__CHAT_API_NAME__', $internal).Replace('__OUTLOOK_CONNECTION_REFERENCE__', $outlookRef).Replace('__CONNECTION_REFERENCE__', $connRef).Replace('__SUMMARY_TO__', $SummaryTo)
      $fileName = (($f.Name -replace '[^A-Za-z0-9]', '') + '-' + $f.Id.ToUpperInvariant() + '.json')
      [System.IO.File]::WriteAllText((Join-Path $wfDir $fileName), $json, $utf8NoBom)
      $dx = @(
        '<?xml version="1.0" encoding="utf-8"?>',
        "<Workflow WorkflowId=`"{$($f.Id)}`" Name=`"$(Xml-Esc $f.Name)`" Description=`"$(Xml-Esc $f.Description)`" xmlns:xsi=`"http://www.w3.org/2001/XMLSchema-instance`">",
        "  <JsonFileName>/Workflows/$fileName</JsonFileName>",
        '  <Type>1</Type>', '  <Subprocess>0</Subprocess>', '  <Category>5</Category>', '  <Mode>0</Mode>', '  <Scope>4</Scope>', '  <OnDemand>0</OnDemand>',
        '  <TriggerOnCreate>0</TriggerOnCreate>', '  <TriggerOnDelete>0</TriggerOnDelete>', '  <AsyncAutodelete>0</AsyncAutodelete>',
        '  <SyncWorkflowLogOnFailure>0</SyncWorkflowLogOnFailure>', '  <StateCode>0</StateCode>', '  <StatusCode>1</StatusCode>', '  <RunAs>1</RunAs>',
        '  <IsTransacted>1</IsTransacted>', '  <IntroducedVersion>1.0</IntroducedVersion>', '  <IsCustomizable>1</IsCustomizable>',
        '  <IsCustomProcessingStepAllowedForOtherPublishers>1</IsCustomProcessingStepAllowedForOtherPublishers>', '  <PrimaryEntity>none</PrimaryEntity>',
        '  <LocalizedNames>', "    <LocalizedName languagecode=`"1033`" description=`"$(Xml-Esc $f.Name)`" />", '  </LocalizedNames>',
        '  <Descriptions>', "    <Description languagecode=`"1033`" description=`"$(Xml-Esc $f.Description)`" />", '  </Descriptions>',
        '</Workflow>'
      ) -join "`r`n"
      [System.IO.File]::WriteAllText((Join-Path $wfDir "$fileName.data.xml"), $dx, $utf8NoBom)
    }

    $zip = Join-Path $work "$solutionName-samples.zip"
    Run pac @('solution','pack','--folder',$src,'--zipfile',$zip,'--packagetype','Unmanaged') | Out-Null
    Run pac @('solution','import','--path',$zip,'--environment',$EnvironmentId) | Out-Null
    return @{ Status = 'installed'; ConnRef = $connRef; Connector = $internal; Imported = @($batch | ForEach-Object { $_.Name }) }
  } catch {
    return @{ Status = 'failed'; Why = (("$($_.Exception.Message)" -replace "^'pac solution (\w+) .*' failed", "'pac solution `$1' failed") + ' (what pac said is just above)'); ConnRef = $connRef; Connector = $internal }
  } finally { Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue }
}

$samples = $null
$prevSampleConnector = $(if ($state -and $state.PSObject.Properties['sampleFlowsConnector']) { [string]$state.sampleFlowsConnector } else { $null })
$chatLive = @($live | Where-Object { $_.Key -eq 'chat' -and $_.Id }) | Select-Object -First 1
if (-not $SkipSampleFlows -and $chatLive) {
  Step 'Sample flows'
  # The summaries go to the person running this script (the flow shows the address in its step 'Send summary to').
  $summaryTo = $(if ($acct -and $acct.user -and "$($acct.user.name)" -match '^[A-Za-z0-9._%+''-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$') { "$($acct.user.name)" } else { '' })
  try { $samples = Install-SampleFlows -ChatId $chatLive.Id -PreviousConnector $prevSampleConnector -SummaryTo $summaryTo }
  catch { $samples = @{ Status = 'failed'; Why = "$($_.Exception.Message)" } }
  if ($samples.Status -eq 'installed') {
    Ok ("Imported into solution '$solutionName' (turned off): " + (@($samples.Imported | ForEach-Object { "'$_'" }) -join ', '))
    $prevSampleConnector = $samples.Connector
  } elseif ($samples.Status -eq 'present') {
    Ok 'The sample flows are already in the solution - left as they are (-ReinstallSampleFlows imports them again).'
    $prevSampleConnector = $samples.Connector
  } else {
    Warn "The sample flows could not be imported: $($samples.Why)"
    Warn 'The connectors are deployed all the same. Build the test flow by hand in 2 minutes: the steps are at the end of this output.'
  }
}

# ---------- 8. client secret (the one paste) ----------
$secret = $null
if ($live.Count -gt 0 -and ($isNew -or $RotateSecret -or -not ($state -and $state.secretSet))) {
  Step 'Client secret'
  # stdout only: az prints a "protect these credentials" warning on stderr that must not end up in the secret
  $secret = (Try-Native az @('ad','app','credential','reset','--id',$ClientId,'--append','--display-name','power-platform-connector','--years','2','--query','password','-o','tsv')).Trim()
  if ($LASTEXITCODE -ne 0 -or -not $secret) { throw "Could not create a client secret. Run: az ad app credential reset --id $ClientId --append" }
  Ok 'New client secret created (valid 2 years)'
}

Write-Json $statePath ([ordered]@{ connectorId = $connectorId; askConnectorId = $askConnectorId; chatConnectorId = $chatConnectorId; redirectUris = @($appRedirectUris); clientId = $ClientId; tenantId = $TenantId; solution = $solutionName; sampleFlowsConnector = $prevSampleConnector; secretSet = [bool]($secret -or ($state -and $state.secretSet)); deployedUtc = (Get-Date).ToUniversalTime().ToString('o') })

$portal = "https://make.powerautomate.com/environments/$EnvironmentId/connections/custom"
$deployed = @($live | ForEach-Object { $_.Title })
$banner = $(if ($failed.Count -eq 0 -and $deployed.Count -gt 0) { 'Green' } else { 'Yellow' })
Write-Host ''
Write-Host '==================================================================' -ForegroundColor $banner
if ($deployed.Count -gt 0) { Write-Host (" " + ($deployed -join ' + ') + " deployed to solution '$solutionName'") -ForegroundColor $banner }
if ($failed.Count -gt 0)   { Write-Host (" NOT deployed: " + (@($failed | ForEach-Object { $_.Title }) -join ', ') + " (details below)") -ForegroundColor Red }
Write-Host '==================================================================' -ForegroundColor $banner
Write-Host "  Environment     : $EnvironmentId"
foreach ($c in $connectors) {
  $what = $(if ($c.Status -eq 'created') { "$($c.Id)  (new)" } elseif ($c.Status -eq 'updated') { "$($c.Id)  (updated)" } elseif ($c.Status -eq 'skipped') { 'skipped (see above)' } else { 'NOT DEPLOYED' })
  Write-Host ("  {0,-16}: {1}" -f $c.Title, $what)
}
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
  if ($deployed -contains $chatConnectorTitle) { Write-Host "   '$chatConnectorTitle' is signed in to by a user WITH a Microsoft 365 Copilot licence." }
  try { Start-Process $portal } catch { Write-Host "   Open: $portal" }
} elseif ($live.Count -gt 0) {
  Write-Host '  Client secret unchanged (use -RotateSecret to issue a new one).'
  Write-Host '  If connections fail with invalid_client after this update, re-run with -RotateSecret and paste the new secret.' -ForegroundColor Yellow
}
if (-not $IncludeAskConnector -and $savedAskId) {
  Write-Host "  '$askConnectorTitle' (from an earlier run) was left as it is. Add -IncludeAskConnector to update it."
}
$solutionsUrl = "https://make.powerautomate.com/environments/$EnvironmentId/solutions"
if ($samples -and $samples.Status -ne 'failed') {
  Write-Host ''
  Write-Host $(if ($samples.Status -eq 'installed') { ' TEST IT - the sample flows are in the solution (new ones are turned off):' } else { ' TEST IT - the sample flows are in the solution (skip the steps you already did):' }) -ForegroundColor Yellow
  foreach ($f in $sampleFlows) { Write-Host "     - $($f.Name)" }
  Write-Host '   (the client secret has to be pasted into the connectors first)' 
  Write-Host "   a. Open $solutionsUrl  >  Agent 365 Admin"
  Write-Host "   b. Left side: Connection references  >  '$chatConnectorTitle'  >  Edit  >  Connection: + New connection  >  Create  >"
  Write-Host '      sign in (a user with a Microsoft 365 Copilot licence)  >  back on the Edit panel pick that connection (Refresh if needed)  >  Save.'
  Write-Host "   c. Left side: Cloud flows  >  '$($sampleFlows[0].Name)'  >  Turn on  (top bar)."
  Write-Host '   d. Edit  >  Test  >  Manually  >  Test  >  type a Question  >  Run flow  >  Done. The answer is in the output of the last step, "Answer".'
  Write-Host "   e. Same for '$($sampleFlows[1].Name)': Agent = the agent's name, Question, SiteUrl = your Agent library site."
  Write-Host ''
  Write-Host " SUMMARIZE EMAILS WITH YOUR AGENT'S INSTRUCTIONS (no credits) - flow '$($sampleFlows[2].Name)':" -ForegroundColor Yellow
  Write-Host "   f. Connection references  >  '$outlookRefTitle'  >  Edit  >  + New connection  >  Create  >  sign in  >  pick it  >  Save."
  Write-Host "   g. Cloud flows  >  '$($sampleFlows[2].Name)'  >  Edit  >  step 'Agent instructions': replace the text with your agent's"
  Write-Host '      instructions (Copilot > your agent > Edit > Configure > Instructions > copy).'
  Write-Host ("   h. Step 'Send summary to': " + $(if ($summaryTo) { "$summaryTo (change it if the summaries should go elsewhere)." } else { 'type your own email address.' }) + '  >  Save  >  Turn on.')
  Write-Host "   i. Send yourself an email. Within a minute or two you get 'Summary: <its subject>'."
} elseif ($samples) {
  Write-Host ''
  Write-Host ' TEST FLOW - build it by hand (the sample flows could not be imported):' -ForegroundColor Yellow
  Write-Host "   Reason: $($samples.Why)"
  Write-Host '   1. https://make.powerautomate.com  >  + Create  >  Instant cloud flow  >  name: Agent 365 - Test Ask Copilot  >'
  Write-Host '      Manually trigger a flow  >  Create.'
  Write-Host '   2. Click the trigger  >  + Add an input  >  Text  >  name it Question.'
  Write-Host "   3. + New step  >  Custom  >  $chatConnectorTitle  >  Ask Copilot  >  Prompt = Question (from Dynamic content)."
  Write-Host '   4. + New step  >  Compose  >  Inputs = Answer (from Dynamic content).   5. Save  >  Test  >  Manually  >  Run flow.'
  Write-Host '   Full steps for every sample flow (also the email summary flow): connectors\Agent365Chat\README.md, "Sample flows".'
  Write-Host '   Or run this script again later: it retries the import.'
}
if ($notProvisioned.Count -gt 0) {
  Write-Host ''
  Write-Host (" CHECK: " + (@($notProvisioned | ForEach-Object { $_.Title }) -join ', ') + " - saved in Dataverse, but not (yet) visible to Power Platform") -ForegroundColor Yellow
  Write-Host "   Open $portal and look for it. If it is listed, copy its Redirect URL as described below (if shown) and you are done."
  Write-Host '   If it is NOT listed after a few minutes, Power Platform rejected it. Re-run this script once; if it happens again, send this whole output.'
  $redirectTodo += @($notProvisioned | ForEach-Object { $_.Title })
}
if ($failed.Count -gt 0) {
  Write-Host ''
  Write-Host ' NOT DEPLOYED:' -ForegroundColor Red
  foreach ($c in $failed) { Write-Host "   '$($c.Title)': $($c.Why)" -ForegroundColor Red }
  Write-Host '   Nothing was saved for these connectors and no duplicate was created.'
  Write-Host '   Fix the cause (or send this whole output for help) and run the same command again: it only does what is still missing.'
}
if ($redirectTodo.Count -gt 0) {
  $switches = "-EnvironmentId $EnvironmentId"
  if (-not $skipAsk)      { $switches += ' -IncludeAskConnector' }
  if ($SkipChatConnector) { $switches += ' -SkipChatConnector' }
  Write-Host ''
  Write-Host " REDIRECT URL STILL TO ADD for: $($redirectTodo -join ', ')" -ForegroundColor Yellow
  Write-Host '   Until then, New connection fails with AADSTS50011 (redirect URI does not match). For each connector listed:' -ForegroundColor Yellow
  if ($extraRedirectUris.Count -gt 0) { Write-Host '   (Ignore this for a connector whose Redirect URL you just passed with -RedirectUri: it has been added.)' }
  Write-Host "     1. $portal > the connector > Edit > 2. Security > copy 'Redirect URL' (bottom of the page)."
  Write-Host '        It looks like https://global.consent.azure-apim.net/redirect/<connector name>-5f<letters and digits>.'
  Write-Host '        (It is also the redirect URI quoted in the AADSTS50011 error message.)'
  Write-Host '     2. Add it to the Entra app with ONE of these (several URLs: separate them with commas / spaces):'
  Write-Host "          .\DeployAgent365Connector.cmd $switches -RedirectUri <Redirect URL>"
  Write-Host "          az ad app update --id $ClientId --web-redirect-uris $(@($appRedirectUris) -join ' ') <Redirect URL>"
  Write-Host "          Entra admin center > App registrations > $AppDisplayName > Authentication > Web > Add URI"
}
if ($libraryManual) {
  Write-Host ''
  Write-Host " AGENT LIBRARY LIST - create it by hand (about 3 minutes):" -ForegroundColor Yellow
  Write-Host "   1. Open $libraryManual  >  + New  >  List  >  Blank list  >  Name: $AgentLibraryListName  >  Create."
  Write-Host '   2. + Add column, five times, with EXACTLY these names:'
  Write-Host '        AgentId        - Text'
  Write-Host "        Instructions   - Multiple lines of text   (More options: 'Use enhanced rich text' = Off)"
  Write-Host "        KnowledgeUrls  - Multiple lines of text   (More options: 'Use enhanced rich text' = Off)"
  Write-Host '        WebSearch      - Yes/No'
  Write-Host '        Description    - Text'
  Write-Host "      (The 'Title' column is already there: it holds the agent's name.)"
  Write-Host "   Or in one go: + New > List > From CSV > $(Join-Path $chatConnectorDir 'AgentLibrary-template.csv') > name it $AgentLibraryListName."
}
if ($libraryDone -or $libraryManual) {
  Write-Host ''
  Write-Host "  Agent library: add one row per agent (Title = the agent's name, Instructions = copied from Agent Builder > Configure)."
  Write-Host "  In the flow action 'Ask agent by name or ID without credits' set  Agent library site URL = $AgentLibrarySiteUrl"
  Write-Host "  and  Agent library list name = $AgentLibraryListName. See connectors\Agent365Chat\README.md."
}
Write-Host ''
Write-Host "  '$connectorTitle' uses no Copilot Credits: every operation is a Microsoft Graph admin call."
if ($deployed -contains $chatConnectorTitle) {
  Write-Host "  '$chatConnectorTitle' uses no Copilot Credits: the Microsoft 365 Copilot Chat API is included with a Microsoft 365 Copilot licence."
  Write-Host "  Use 'Ask agent by name or ID without credits': it reads the agent's own instructions and knowledge and answers with them."
  Write-Host "  Also in '$chatConnectorTitle' (all credit-free): Ask Copilot, Summarize text / a file, Draft an email reply, Translate, Classify,"
  Write-Host '  Extract fields as JSON, Meeting recap, Retrieve work content, Search OneDrive files, Copilot usage reports. See its README.'
  if ($live.Count -gt 0 -and -not $secret) {
    Write-Host "  New Graph permissions were added and consented for these actions. An existing '$chatConnectorTitle' connection picks them up" -ForegroundColor Yellow
    Write-Host "  within about an hour; to use the new actions straight away (or if one answers 403), create a NEW connection (5. Test > New connection)." -ForegroundColor Yellow
  }
  Write-Host "  '$chatConnectorTitle' has custom code: wait about 5 minutes after this deploy before you save or test it in the maker portal." -ForegroundColor Yellow
  if (-not $libraryDone -and -not $libraryManual) { Write-Host "  No Agent 365 licence? Agents are then read from a SharePoint 'Agent Library' list: re-run with -AgentLibrarySiteUrl <site URL>, or see the README." }
}
if ($deployed -contains $askConnectorTitle) {
  Write-Host ''
  Write-Host " WARNING: '$askConnectorTitle' actions CONSUME COPILOT CREDITS (Work IQ)." -ForegroundColor Yellow
  Write-Host '   Before it works, an admin must (this script cannot do it for you):' -ForegroundColor Yellow
  Write-Host '     - set up a usage-based (pay-as-you-go) billing plan for Copilot Credits with an Azure subscription, and' -ForegroundColor Yellow
  Write-Host '     - assign every user who signs in to the connector to that billing plan.' -ForegroundColor Yellow
  Write-Host "   Without it, Ask actions fail with 403 'not a member of a usage-based billing plan'." -ForegroundColor Yellow
  Write-Host '   For a credit-free install, re-run without -IncludeAskConnector and delete the Ask connector from the solution.' -ForegroundColor Yellow
  if (-not $workIqReady) { Write-Host "   Also still to do: az ad sp create --id $WorkIqAppId, then re-run this script." -ForegroundColor Yellow }
}
if ($failed.Count -gt 0) { exit 1 }
