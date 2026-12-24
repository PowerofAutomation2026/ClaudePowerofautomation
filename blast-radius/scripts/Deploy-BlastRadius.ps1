<#
.SYNOPSIS
  Zero-touch deploy of Blast Radius and its simulated Cisco network to Azure.

.DESCRIPTION
  Run it with no parameters. It installs the Azure CLI if missing, signs you in, creates everything, uploads the code,
  tests the running system and opens it. Safe to run again: it updates the same deployment and keeps the same access key.

  Creates in one resource group:
    - App Service plan (B1, billed while it exists) with two web apps: Blast Radius and the Cisco simulator
    - Azure OpenAI with a small chat model, used without any stored key. Skipped if your subscription does not allow it;
      questions are then answered by built-in rules.

.PARAMETER ResourceGroup    Resource group to create or update.
.PARAMETER Location         Azure region.
.PARAMETER SubscriptionId   Subscription to use. Default: the Azure CLI's current one.
.PARAMETER Sku              App Service plan size (B1, F1, S1, P0v3...).
.PARAMETER NoAi             Do not create Azure OpenAI.
.PARAMETER PowerPlatformEnvironmentId  Also publish the Copilot Studio connector to this environment (uses pac).
.PARAMETER DeviceCode       Sign in with a code, for computers without a browser.
.PARAMETER NoBrowser        Do not open the app at the end.
.PARAMETER Local            Run everything on this computer instead. Needs only Node.js 22+, no Azure.
.PARAMETER Remove           Delete everything this script created.

.EXAMPLE
  ./scripts/Deploy-BlastRadius.ps1
.EXAMPLE
  ./scripts/Deploy-BlastRadius.ps1 -Local
.EXAMPLE
  ./scripts/Deploy-BlastRadius.ps1 -Remove
#>
[CmdletBinding()]
param(
  [string]$ResourceGroup = 'rg-blast-radius',
  [string]$Location = 'eastus2',
  [string]$SubscriptionId,
  [string]$Sku = 'B1',
  [switch]$NoAi,
  [string]$PowerPlatformEnvironmentId,
  [switch]$DeviceCode,
  [switch]$NoBrowser,
  [switch]$Local,
  [switch]$Remove
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$utf8 = New-Object System.Text.UTF8Encoding($false)

function Step($m) { Write-Host "`n==> $m" -ForegroundColor Cyan }
function Ok($m)   { Write-Host "    $m" -ForegroundColor Green }
function Info($m) { Write-Host "    $m" }
function Warn($m) { Write-Host "    $m" -ForegroundColor Yellow }
function Have($c) { [bool](Get-Command $c -ErrorAction SilentlyContinue) }
function Update-Path {
  if ($env:OS -eq 'Windows_NT') { $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User') }
}
function Install-Tool($cmd, $wingetId, $name, $url) {
  if (Have $cmd) { return }
  if (-not (Have 'winget')) { throw "$name is required. Install it from $url and run this again." }
  Warn "Installing $name..."
  & winget install -e --id $wingetId --accept-source-agreements --accept-package-agreements | Out-Host
  Update-Path
  if (-not (Have $cmd)) { throw "$name was installed but is not on the path yet. Open a NEW PowerShell window and run this again." }
}

# Runs a command line tool. Returns Ok, Out (stdout) and Err (stderr) and never throws by itself.
function Invoke-Tool {
  param([string]$Exe, [string[]]$Arguments)
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try {
    $all = @(& $Exe @Arguments 2>&1)
    $code = $LASTEXITCODE
  } finally { $ErrorActionPreference = $prev }
  $err = @($all | Where-Object { $_ -is [System.Management.Automation.ErrorRecord] } | ForEach-Object { $_.Exception.Message }) -join "`n"
  $out = @($all | Where-Object { $_ -isnot [System.Management.Automation.ErrorRecord] }) -join "`n"
  return [pscustomobject]@{ Ok = ($code -eq 0); Out = $out; Err = $err }
}
function Invoke-Az {
  param([string[]]$Arguments, [switch]$AllowFail)
  $r = Invoke-Tool 'az' ($Arguments + @('--only-show-errors', '--output', 'json'))
  if (-not $r.Ok -and -not $AllowFail) { throw "az $($Arguments[0..2] -join ' ') failed:`n$($r.Err)$($r.Out)" }
  return $r
}
function Invoke-AzJson { param([string[]]$Arguments) $r = Invoke-Az $Arguments; if ($r.Out) { return ($r.Out | ConvertFrom-Json) } }

function New-Key {
  $b = New-Object byte[] 24
  $g = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $g.GetBytes($b) } finally { $g.Dispose() }
  return -join ($b | ForEach-Object { $_.ToString('x2') })
}

# Compress-Archive on Windows PowerShell writes backslashes, which break on Linux. Build the zip by hand.
function New-Package($target) {
  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [System.IO.Compression.ZipFile]::Open($target, 'Create')
  try {
    $files = @(Get-Item (Join-Path $root 'package.json')) + @(Get-ChildItem -Recurse -File (Join-Path $root 'app')) + @(Get-ChildItem -Recurse -File (Join-Path $root 'simulator'))
    foreach ($f in $files) {
      $entry = $f.FullName.Substring($root.Length).TrimStart('\', '/').Replace('\', '/')
      [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $f.FullName, $entry)
    }
  } finally { $zip.Dispose() }
}

function Wait-Healthy($url, $service, $minutes) {
  $until = (Get-Date).AddMinutes($minutes)
  while ((Get-Date) -lt $until) {
    try { $h = Invoke-RestMethod "$url/healthz" -TimeoutSec 20; if ($h.service -eq $service) { return $true } } catch { }
    Start-Sleep -Seconds 5
  }
  return $false
}

# ---------- local lab ----------
if ($Local) {
  Step 'Starting the lab on this computer'
  Install-Tool 'node' 'OpenJS.NodeJS.LTS' 'Node.js' 'https://nodejs.org'
  $v = [int]((& node --version) -replace '^v(\d+).*', '$1')
  if ($v -lt 22) { throw "Node.js 22 or newer is required; this computer has version $v." }
  & node (Join-Path $root 'start-lab.mjs')
  exit $LASTEXITCODE
}

# ---------- 1. sign in ----------
Step 'Checking the Azure CLI and sign-in'
Install-Tool 'az' 'Microsoft.AzureCLI' 'The Azure CLI' 'https://aka.ms/installazurecli'
$acct = Invoke-Az @('account','show') -AllowFail
if (-not $acct.Ok) {
  Info 'Opening the Azure sign-in...'
  if ($DeviceCode) { & az login --use-device-code --output none } else { & az login --output none }
  if ($LASTEXITCODE -ne 0) { throw 'Azure sign-in did not finish.' }
}
if ($SubscriptionId) { [void](Invoke-Az @('account','set','--subscription',$SubscriptionId)) }
$acct = Invoke-AzJson @('account','show')
Ok "Subscription: $($acct.name) ($($acct.id))"

$rgFound = Invoke-Az @('group','show','--name',$ResourceGroup) -AllowFail
$rg = $null
if ($rgFound.Ok) { $rg = $rgFound.Out | ConvertFrom-Json }
elseif ($rgFound.Err -notmatch 'ResourceGroupNotFound|could not be found') { throw "Could not check resource group ${ResourceGroup}:`n$($rgFound.Err)" }
$ours = $rg -and $rg.tags -and $rg.tags.app -eq 'blast-radius'

# ---------- remove ----------
if ($Remove) {
  Step "Removing $ResourceGroup"
  if (-not $rg) { Ok 'Nothing to remove.'; exit 0 }
  if (-not $ours) { throw "$ResourceGroup was not created by this script, so it will not be deleted. Delete the blast-radius-* resources in it by hand." }
  $items = @(Invoke-AzJson @('resource','list','--resource-group',$ResourceGroup))
  Info "This permanently deletes $($items.Count) resources:"
  $items | ForEach-Object { Info "  - $($_.name)" }
  if ((Read-Host "    Type the resource group name to confirm") -ne $ResourceGroup) { Warn 'Names did not match. Nothing was deleted.'; exit 1 }
  $aiNames = @($items | Where-Object { $_.type -eq 'Microsoft.CognitiveServices/accounts' -and $_.name -like 'blast-radius-ai-*' })
  [void](Invoke-Az @('group','delete','--name',$ResourceGroup,'--yes'))
  foreach ($a in $aiNames) {
    # Deleted Azure OpenAI resources stay reserved for 48 hours and would block a new deployment.
    $p = Invoke-Az @('cognitiveservices','account','purge','--name',$a.name,'--resource-group',$ResourceGroup,'--location',$a.location) -AllowFail
    if (-not $p.Ok) { Warn "Could not purge $($a.name). A new deployment to the same group name may fail for 48 hours." }
  }
  Ok 'Removed.'
  exit 0
}

# ---------- 2. resource group ----------
Step 'Preparing Azure'
$providers = @('Microsoft.Web'); if (-not $NoAi) { $providers += 'Microsoft.CognitiveServices' }
foreach ($p in $providers) {
  if ((Invoke-AzJson @('provider','show','--namespace',$p)).registrationState -ne 'Registered') { Info "Registering $p (first time only)..."; [void](Invoke-Az @('provider','register','--namespace',$p,'--wait')) }
}
if (-not $rg) { $rg = Invoke-AzJson @('group','create','--name',$ResourceGroup,'--location',$Location,'--tags','app=blast-radius'); Ok "Created $ResourceGroup in $Location" }
else { $Location = $rg.location; Ok "Using $ResourceGroup in $Location" }

# Keep existing keys on a re-run, so links and Copilot Studio connections keep working.
$appKey = $null; $simKey = $null
foreach ($s in @(Invoke-AzJson @('webapp','list','--resource-group',$ResourceGroup))) {
  if ($s -and $s.name -like 'blast-radius-*' -and $s.name -notlike 'blast-radius-sim-*') {
    foreach ($x in @(Invoke-AzJson @('webapp','config','appsettings','list','--resource-group',$ResourceGroup,'--name',$s.name))) {
      if ($x.name -eq 'APP_KEY') { $appKey = $x.value }
      if ($x.name -eq 'SIM_API_KEY') { $simKey = $x.value }
    }
  }
}
if (-not $appKey) { $appKey = New-Key }
if (-not $simKey) { $simKey = New-Key }

# ---------- 3. pick a model this region offers ----------
$model = $null
if (-not $NoAi) {
  $r = Invoke-Az @('cognitiveservices','model','list','--location',$Location) -AllowFail
  if ($r.Ok) {
    $offered = @($r.Out | ConvertFrom-Json) | ForEach-Object { $_ } | Where-Object { $_.model.format -eq 'OpenAI' -and $_.model.lifecycleStatus -notmatch 'Deprecat|Retir' -and @($_.model.skus | Where-Object { $_.name -eq 'GlobalStandard' }).Count }
    foreach ($want in @('gpt-5.4-mini','gpt-5-mini','gpt-5.4-nano','gpt-5-nano')) {
      $hit = $offered | Where-Object { $_.model.name -eq $want } | Sort-Object { $_.model.version } -Descending | Select-Object -First 1
      if ($hit) { $model = $hit.model; break }
    }
  }
  if ($model) { Ok "AI model: $($model.name) $($model.version)" } else { Warn "No suitable Azure OpenAI model is offered in $Location. Continuing without it." }
}

# ---------- 4. create resources ----------
Step 'Creating resources (about 3 minutes)'
$paramFile = [System.IO.Path]::GetTempFileName()
function Deploy-Infra($withAi) {
  $p = @{ sku = @{ value = $Sku }; appKey = @{ value = $appKey }; simulatorKey = @{ value = $simKey }; deployAi = @{ value = [bool]$withAi } }
  if ($withAi) { $p.aiModel = @{ value = $model.name }; $p.aiModelVersion = @{ value = $model.version } }
  $doc = @{ '$schema' = 'https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#'; contentVersion = '1.0.0.0'; parameters = $p }
  [System.IO.File]::WriteAllText($paramFile, ($doc | ConvertTo-Json -Depth 6), $utf8)
  return Invoke-Az @('deployment','group','create','--resource-group',$ResourceGroup,'--name','blast-radius','--no-prompt','true','--template-file',(Join-Path (Join-Path $root 'infra') 'main.bicep'),'--parameters',"@$paramFile") -AllowFail
}
try {
  $useAi = [bool]$model
  $dep = Deploy-Infra $useAi
  if (-not $dep.Ok -and $useAi) {
    Warn 'That failed with Azure OpenAI included. Azure said:'
    Write-Host $dep.Err -ForegroundColor DarkGray
    Warn 'Trying again without it...'
    $useAi = $false
    $dep = Deploy-Infra $false
  }
} finally { Remove-Item $paramFile -Force -ErrorAction SilentlyContinue }   # it holds the keys
if (-not $dep.Ok) { throw "Azure could not create the resources:`n$($dep.Err)`nIf this is about quota, try another region (-Location westus3) or plan size (-Sku S1)." }
$o = ($dep.Out | ConvertFrom-Json).properties.outputs
$appUrl = $o.appUrl.value; $simUrl = $o.simulatorUrl.value
Ok "Created $($o.appName.value) and $($o.simulatorName.value)"

# ---------- 5. upload code ----------
Step 'Uploading the code'
$tmp = Join-Path ([System.IO.Path]::GetTempPath()) ('blast-radius-' + [guid]::NewGuid().ToString('N'))
[void](New-Item -ItemType Directory -Path $tmp)
try {
  $zip = Join-Path $tmp 'package.zip'
  New-Package $zip
  foreach ($name in @($o.simulatorName.value, $o.appName.value)) {
    for ($try = 1; ; $try++) {
      $r = Invoke-Az @('webapp','deploy','--resource-group',$ResourceGroup,'--name',$name,'--src-path',$zip,'--type','zip','--track-status','false') -AllowFail
      if ($r.Ok) { Ok "$name uploaded"; break }
      if ($try -ge 4) { throw "Upload to $name failed:`n$($r.Err)" }
      Warn 'The web app is not ready for uploads yet. Trying again in 20 seconds...'; Start-Sleep -Seconds 20
    }
  }
} finally { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }

# ---------- 6. test the running system ----------
Step 'Testing the running system'
if (-not (Wait-Healthy $simUrl 'cisco-simulator' 6)) { throw "The simulator did not start. See the log: az webapp log tail -g $ResourceGroup -n $($o.simulatorName.value)" }
Ok 'Cisco simulator is running'
if (-not (Wait-Healthy $appUrl 'blast-radius' 6)) { throw "Blast Radius did not start. See the log: az webapp log tail -g $ResourceGroup -n $($o.appName.value)" }
Ok 'Blast Radius is running'
$headers = @{ 'x-api-key' = $appKey }
function Post($path, $body) { Invoke-RestMethod "$appUrl$path" -Method Post -Headers $headers -ContentType 'application/json' -Body ($body | ConvertTo-Json -Depth 8 -Compress) -TimeoutSec 100 }
$state = Invoke-RestMethod "$appUrl/api/state" -Headers $headers -TimeoutSec 100
$devices = @($state.nodes | Where-Object { $_.id -like 'dev:*' })
if (-not $devices.Count) { throw 'Blast Radius is running but sees no network devices.' }
Ok "Read $($devices.Count) network devices and $(@($state.assets).Count) automations"
$weak = @($state.weak)[0]
$hit = Post '/api/impact' @{ nodes = @($weak.id) }
if ($hit.summary.down -lt 1) { throw "Test failed: $($weak.label) should stop at least one automation." }
Ok "If $($weak.label) fails, $($hit.summary.down) automations stop"
$tools = Post '/mcp' @{ jsonrpc = '2.0'; id = 1; method = 'tools/list'; params = @{} }
if (@($tools.result.tools).Count -lt 1) { throw 'Test failed: the Copilot Studio endpoint returned no tools.' }
Ok "Copilot Studio endpoint offers $(@($tools.result.tools).Count) tools"
if ($useAi) {
  Info 'Waiting for Azure OpenAI access (can take a few minutes the first time)...'
  $aiOk = $false
  for ($i = 0; $i -lt 12 -and -not $aiOk; $i++) {
    try { $aiOk = (Post '/api/ask' @{ question = 'Is anything down right now?' }).engine -eq 'ai' } catch { }
    if (-not $aiOk) { Start-Sleep -Seconds 25 }
  }
  if ($aiOk) { Ok 'Azure OpenAI answers questions' } else { Warn 'Azure OpenAI is not answering yet. Built-in rules answer until it does; new permissions can take up to 30 minutes.' }
}

# ---------- 7. Copilot Studio connector (optional) ----------
$connectorDone = $false
if ($PowerPlatformEnvironmentId) {
  Step 'Publishing the Copilot Studio connector'
  $work = Join-Path ([System.IO.Path]::GetTempPath()) ('blast-radius-' + [guid]::NewGuid().ToString('N'))
  [void](New-Item -ItemType Directory -Path $work)
  try {
    Install-Tool 'pac' 'Microsoft.PowerAppsCLI' 'The Power Platform CLI' 'https://aka.ms/PowerAppsCLI'
    if (-not (Invoke-Tool 'pac' @('auth','who')).Ok) { & pac auth create | Out-Host }
    $def = Join-Path $work 'apiDefinition.swagger.json'
    $text = [System.IO.File]::ReadAllText((Join-Path (Join-Path $root 'connector') 'apiDefinition.swagger.json')).Replace('__APP_HOST__', ([uri]$appUrl).Host)
    [System.IO.File]::WriteAllText($def, $text, $utf8)
    $common = @('--api-definition-file',$def,'--api-properties-file',(Join-Path (Join-Path $root 'connector') 'apiProperties.json'),'--environment',$PowerPlatformEnvironmentId)
    $list = Invoke-Tool 'pac' @('connector','list','--environment',$PowerPlatformEnvironmentId)
    $line = ($list.Out -split "`n") | Where-Object { $_ -match 'Blast Radius' } | Select-Object -First 1
    if ($line -match '([0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12})') { $r = Invoke-Tool 'pac' (@('connector','update','--connector-id',$Matches[1]) + $common) }
    else { $r = Invoke-Tool 'pac' (@('connector','create') + $common) }
    if ($r.Ok -and "$($r.Out)$($r.Err)" -notmatch '(?m)^\s*Error') { $connectorDone = $true; Ok 'Connector "Blast Radius" published' } else { Warn "pac could not publish the connector. Use the manual steps below instead.`n$($r.Out)$($r.Err)" }
  } catch { Warn "Connector skipped: $($_.Exception.Message)" }
  finally { Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue }
}

# ---------- done ----------
$link = "$appUrl/#key=$appKey"
Write-Host "`nDone. Blast Radius is live." -ForegroundColor Green
Write-Host "`n  Open:        $link"
Write-Host '               Anyone with this link has access. Treat it like a password.' -ForegroundColor DarkGray
Write-Host "`n  To use it from Copilot Studio: open your agent > Tools > Add a tool."
if ($connectorDone) { Write-Host '    Search for "Blast Radius", create the connection with the access key, then Add to agent.' }
else {
  Write-Host '    New tool > Model Context Protocol, then fill in:'
  Write-Host "    Server URL:     $appUrl/mcp"
  Write-Host '    Authentication: API key, type Header, header name x-api-key'
}
Write-Host "    Access key:     $appKey"
Write-Host "`n  Remove it all: ./scripts/Deploy-BlastRadius.ps1 -Remove$(if ($ResourceGroup -ne 'rg-blast-radius') { " -ResourceGroup $ResourceGroup" })`n"
if (-not $NoBrowser) { try { Start-Process $link } catch { } }
