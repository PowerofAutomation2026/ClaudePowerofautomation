<#
.SYNOPSIS
  Deploys the whole Microsoft Product Explorer: site, SharePoint lists, content, app package and page.
.DESCRIPTION
  Safe to run again. Existing rows and pages are kept; nothing is ever deleted.
  Uses SharePoint only: no Power Apps, no premium connectors.
  Run it as a SharePoint Administrator. The first run also creates one Entra app registration that lets
  PnP.PowerShell sign in as you, and asks you to accept its permission. That needs a Global Administrator or
  a (Cloud) Application Administrator; skip it by passing -ClientId of an app you already have.
  Every run writes a log file to the logs folder next to this script.
.EXAMPLE
  ./Deploy-ProductExplorer.ps1 -Tenant contoso
.EXAMPLE
  ./Deploy-ProductExplorer.ps1 -Tenant contoso -SiteUrl https://contoso.sharepoint.com/sites/intranet
.EXAMPLE
  ./Deploy-ProductExplorer.ps1 -Tenant contoso -UpdateContent
#>
[CmdletBinding()]
param(
  # The "contoso" part of contoso.sharepoint.com
  [string]$Tenant,
  # Site to use. It is created if it does not exist.
  [string]$SiteUrl,
  # Existing Entra app (client) id for PnP.PowerShell. Leave empty to create one on the first run.
  [string]$ClientId,
  # Entra tenant id (GUID) or domain. Found automatically when left empty.
  [string]$EntraTenant,
  # Overwrite rows that came from content.json with the shipped text. Rows you added are left alone.
  [switch]$UpdateContent,
  # Give everyone in the organization (not guests) read access to the site.
  [switch]$ShareWithEveryone,
  # Create the request list empty, without the sample requests.
  [switch]$NoSampleRequests,
  # Rebuild the app package from source first (needs Node.js 22).
  [switch]$Build
)

$ErrorActionPreference = 'Stop'
$SiteTitle  = 'Microsoft Product Explorer'
$PageName   = 'Product-Explorer'
$WebPartId  = '70aded77-8136-4569-9d61-a60ad8f77ad5'
$AppName    = 'Product Explorer Deployment (PnP PowerShell)'
$MinModule  = [version]'3.1.0'
$Package    = Join-Path $PSScriptRoot 'package/microsoft-product-explorer.sppkg'
$Content    = Join-Path $PSScriptRoot 'provisioning/content.json'
$StateDir   = Join-Path $PSScriptRoot '.deploy-state'
$Step       = 'Starting'
$LogFile    = $null
# Errors that go away by waiting. Anything else stops the script at once instead of being tried again.
$Transient  = '\b(429|503|504)\b|throttl|timed out|timeout|temporarily|try again|connection was (closed|reset)|forcibly closed'

function Write-Step([string]$Text) { $script:Step = $Text; Write-Host "`n==> $Text" -ForegroundColor Cyan }
function Write-Ok([string]$Text)   { Write-Host "    $Text" -ForegroundColor Green }
function Write-Note([string]$Text) { Write-Host "    $Text" -ForegroundColor Yellow }

# --- Log file and error report -----------------------------------------------------------------------------------
# The log holds what you see on screen. Sign-in happens in the browser, so no password or token gets into it.
function Start-Log([string]$Suffix) {
  $name = "deploy-$(Get-Date -Format 'yyyyMMdd-HHmmss')$Suffix.log"
  foreach ($dir in (Join-Path $PSScriptRoot 'logs'), (Join-Path ([IO.Path]::GetTempPath()) 'ProductExplorer-logs')) {
    try {
      New-Item $dir -ItemType Directory -Force | Out-Null
      Start-Transcript -Path (Join-Path $dir $name) | Out-Null
      $script:LogFile = Join-Path $dir $name
      return
    } catch { Write-Warning "No log file in ${dir}: $($_.Exception.Message)" }
  }
}
function Stop-Log { if ($LogFile) { try { Stop-Transcript | Out-Null } catch { } } }

function Get-Hint([string]$Text) {
  $hints = @(
    @{ Match = 'AADSTS65001|AADSTS65004|AADSTS90094|admin approval|consent'
       Do = "The Entra app '$AppName' has not been approved yet. Ask a Global Administrator or (Cloud) Application Administrator to open Entra admin center > App registrations > All applications > $AppName > API permissions and choose 'Grant admin consent'. Then run again." }
    @{ Match = 'AADSTS700016|AADSTS7000215|was not found in the directory'
       Do = "Entra does not know the app (client) id yet. A new app can take a few minutes: wait and run again. If it keeps failing, the remembered id is wrong: delete the .clientid file in '$StateDir' or pass -ClientId." }
    @{ Match = 'AADSTS90002|AADSTS900023|AADSTS50020|tenant .* not found|No such host|name or service not known'
       Do = 'The tenant was not found, or you signed in with an account from another tenant. Check -Tenant (the "contoso" in contoso.sharepoint.com) and -EntraTenant (the tenant id from Entra admin center > Overview).' }
    @{ Match = 'AADSTS50158|AADSTS53003|AADSTS50076|AADSTS50079'
       Do = 'Sign-in was blocked by a security rule of your organization (multi-factor or conditional access). Run from a device and network that your organization allows.' }
    @{ Match = 'application with name .* already exists'
       Do = "An app registration called '$AppName' exists already (an earlier run created it), but its id was not saved. Copy the 'Application (client) ID' from Entra admin center > App registrations > All applications > $AppName and run again with -ClientId <that id>." }
    @{ Match = 'no app catalog'
       Do = 'Create the app catalog as described above, wait a few minutes and run again.' }
    @{ Match = 'app catalog|ManageApps|AppCatalog|sppkg'
       Do = 'You need to be a site administrator (owner) of the app catalog site. Being SharePoint Administrator is not enough for that site: add yourself under SharePoint admin center > Active sites > the Apps site > Membership.' }
    @{ Match = 'unauthorized|access (is )?denied|\b(401|403)\b|do not have permission|Forbidden'
       Do = 'Your account is not allowed to do this. Sign in as a SharePoint Administrator. For an existing site passed with -SiteUrl you must also be an owner of that site.' }
    @{ Match = 'site .*(already exists|is in use)|SiteStatus"?:3|recycle bin'
       Do = 'The site address is taken, maybe by a deleted site. Restore or permanently delete it under SharePoint admin center > Deleted sites, or pass another -SiteUrl.' }
    @{ Match = 'Could not load (file or assembly|type)|already loaded|Method not found|is not recognized as a name of a cmdlet'
       Do = 'Another version of PnP.PowerShell (or a module that shares its libraries) is loaded in this window. Close all PowerShell windows and start again with Deploy.cmd.' }
    @{ Match = 'PSGallery|Install-Module|No match was found|Unable to resolve package source'
       Do = 'PnP.PowerShell could not be downloaded. Check the internet connection or proxy, or install it yourself: Install-Module PnP.PowerShell -Scope CurrentUser' }
    @{ Match = 'requires a minimum PowerShell version|PowerShellVersion'
       Do = 'Update PowerShell 7: winget upgrade Microsoft.PowerShell (or https://aka.ms/powershell), then run again.' }
    @{ Match = 'cancel'
       Do = 'The sign-in window was closed or cancelled. Run again and finish the sign-in in the browser.' }
  )
  foreach ($hint in $hints) { if ($Text -match $hint.Match) { return $hint.Do } }
}

function Show-Failure($ErrorRecord) {
  $messages = @()
  for ($e = $ErrorRecord.Exception; $e; $e = $e.InnerException) { if ($messages -notcontains $e.Message) { $messages += $e.Message } }
  Write-Host "`nFAILED at step: $Step" -ForegroundColor Red
  Write-Host "Error: $($messages[0])" -ForegroundColor Red
  foreach ($inner in ($messages | Select-Object -Skip 1)) { Write-Host "  caused by: $inner" -ForegroundColor Red }
  Write-Host "  type: $($ErrorRecord.Exception.GetType().FullName)"
  Write-Host "  where: $("$($ErrorRecord.InvocationInfo.PositionMessage)".Trim())"
  $hint = Get-Hint ($messages -join "`n")
  if ($hint) { Write-Host "`nWhat to do: $hint" -ForegroundColor Yellow }
  Write-Host "`nNothing was deleted. It is safe to run this script again: it continues where it stopped."
  if ($LogFile) { Write-Host "Log file: $LogFile" }
}

# Every error ends up here, whatever step it comes from.
trap {
  Show-Failure $_
  Stop-Log
  exit 1
}

function Invoke-WithRetry([scriptblock]$Action, [string]$Waiting, [int]$Tries = 20, [int]$DelaySeconds = 15, [string]$RetryIf = $Transient) {
  for ($i = 1; $i -le $Tries; $i++) {
    try { return & $Action }
    catch {
      if ($i -eq $Tries -or "$($_.Exception.Message) $($_.Exception.InnerException.Message)" -notmatch $RetryIf) { throw }
      Write-Note "$Waiting (try $i of $Tries): $($_.Exception.Message)"
      Start-Sleep -Seconds $DelaySeconds
    }
  }
}

# --- PowerShell 7 ------------------------------------------------------------------------------------------------
# This file also has to parse in Windows PowerShell 5.1, so that it can relaunch itself in PowerShell 7.
if ($PSVersionTable.PSVersion -lt [version]'7.4') {
  Start-Log '-setup'
  Write-Step 'PowerShell 7.4 or later is needed'
  function Find-Pwsh {
    $found = @(Get-Command pwsh -CommandType Application -ErrorAction SilentlyContinue | ForEach-Object { $_.Source })
    # ProgramW6432 is the real Program Files when this is a 32-bit window.
    foreach ($base in $env:ProgramW6432, $env:ProgramFiles) { if ($base) { $found += Join-Path $base 'PowerShell\7\pwsh.exe' } }
    foreach ($exe in $found) {
      if (-not (Test-Path -LiteralPath $exe)) { continue }
      $version = & $exe -NoLogo -NoProfile -Command '$PSVersionTable.PSVersion.ToString()'
      if ("$version" -match '^\d+\.\d+' -and [version]$Matches[0] -ge [version]'7.4') { return $exe }
    }
  }
  $pwsh = Find-Pwsh
  if (-not $pwsh) {
    $manual = 'Install PowerShell 7 from https://aka.ms/powershell and run this script again.'
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { throw $manual }
    Write-Note 'Installing PowerShell 7 with winget. Windows may ask for permission.'
    winget install --id Microsoft.PowerShell --source winget --accept-package-agreements --accept-source-agreements
    $wingetCode = $LASTEXITCODE
    $pwsh = Find-Pwsh
    if (-not $pwsh) { throw "winget did not install PowerShell 7 (exit code $wingetCode). $manual" }
  }
  Write-Ok "Continuing in $pwsh"
  $forward = @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $PSCommandPath)
  foreach ($key in $PSBoundParameters.Keys) {
    $value = $PSBoundParameters[$key]
    if ($value -is [System.Management.Automation.SwitchParameter]) { if ($value) { $forward += "-$key" } }
    elseif ("$value" -ne '') { $forward += @("-$key", "$value") }
  }
  # Windows PowerShell puts its own module folders in this variable; PowerShell 7 must not load modules from there.
  $env:PSModulePath = $null
  Stop-Log
  & $pwsh @forward
  exit $LASTEXITCODE
}
Start-Log ''

# --- Input -------------------------------------------------------------------------------------------------------
$Step = 'Checking the input'
if (-not $Tenant -and $SiteUrl -match '^https://([a-z0-9-]+)\.sharepoint\.com') { $Tenant = $Matches[1] }
if (-not $Tenant) { $Tenant = Read-Host 'Your tenant name (the "contoso" part of contoso.sharepoint.com)' }
$Tenant = $Tenant.Trim().ToLowerInvariant() -replace '^https://', '' -replace '\.(sharepoint|onmicrosoft)\.com.*$', '' -replace '-admin$', ''
if ($Tenant -notmatch '^[a-z0-9-]+$') { throw "'$Tenant' is not a valid tenant name. Use the part before .sharepoint.com, for example contoso." }
$root = "https://$Tenant.sharepoint.com"
$defaultSiteUrl = "$root/sites/microsoft-product-explorer"
if (-not $SiteUrl) { $SiteUrl = $defaultSiteUrl }
$SiteUrl = $SiteUrl.Trim().TrimEnd('/')
if ($SiteUrl -ne $root -and -not $SiteUrl.StartsWith("$root/", [StringComparison]::OrdinalIgnoreCase)) { throw "The site must be in $root." }
$webPath = [uri]::UnescapeDataString(([uri]$SiteUrl).AbsolutePath).TrimEnd('/')
$EntraTenant = "$EntraTenant".Trim().Trim('{}')
$ClientId = "$ClientId".Trim().Trim('{}')
if ($ClientId -and $ClientId -notmatch '^[0-9a-fA-F-]{36}$') { throw "-ClientId must be the 'Application (client) ID' of an Entra app: a value like 11111111-2222-3333-4444-555555555555." }

# Small marker files remember work that a run started, so that the next run can finish it.
$stateKey = ("$Tenant$webPath" -replace '[^a-z0-9]+', '-').Trim('-')
function Get-MarkPath([string]$Name) { Join-Path $StateDir "$stateKey.$Name" }
function Test-Mark([string]$Name)    { Test-Path -LiteralPath (Get-MarkPath $Name) }
function Set-Mark([string]$Name) {
  try { New-Item $StateDir -ItemType Directory -Force | Out-Null; Set-Content -LiteralPath (Get-MarkPath $Name) -Value (Get-Date -Format s) }
  catch { Write-Note "Could not write to $StateDir ($($_.Exception.Message))." }
}
function Clear-Mark([string]$Name)   { Remove-Item -LiteralPath (Get-MarkPath $Name) -ErrorAction SilentlyContinue }

# --- App package -------------------------------------------------------------------------------------------------
if ($Build) {
  Write-Step 'Building the app package'
  Push-Location $PSScriptRoot
  try {
    npm ci --no-audit --no-fund; if ($LASTEXITCODE) { throw 'npm ci failed.' }
    npm run package;             if ($LASTEXITCODE) { throw 'The build failed.' }
  } finally { Pop-Location }
}
foreach ($file in $Package, $Content) {
  if (-not (Test-Path -LiteralPath $file)) { throw "Missing file: $file. Extract the whole ZIP file first and run the script from the extracted folder." }
}
$seed = Get-Content -LiteralPath $Content -Raw -Encoding utf8 | ConvertFrom-Json

# --- PnP.PowerShell and sign-in ----------------------------------------------------------------------------------
Write-Step 'Preparing PnP.PowerShell'
$loaded = Get-Module PnP.PowerShell
if ($loaded -and $loaded.Version -lt $MinModule) {
  throw "PnP.PowerShell $($loaded.Version) is already loaded in this window, but version $MinModule or later is needed."
}
if (-not (Get-Module PnP.PowerShell -ListAvailable | Where-Object { $_.Version -ge $MinModule })) {
  Write-Note 'Downloading PnP.PowerShell from the PowerShell Gallery (for your account only). This takes a minute.'
  Install-Module PnP.PowerShell -Repository PSGallery -MinimumVersion $MinModule -Scope CurrentUser -Force -AllowClobber
}
Import-Module PnP.PowerShell -MinimumVersion $MinModule
Write-Ok "Version $((Get-Module PnP.PowerShell).Version)"

if (-not $EntraTenant) {
  # SharePoint tells anyone which Entra tenant it belongs to. That also works when the tenant was renamed.
  try { Invoke-WebRequest "$root/_vti_bin/client.svc/" -Headers @{ Authorization = 'Bearer' } -UseBasicParsing -TimeoutSec 20 | Out-Null }
  catch { if ("$($_.Exception.Response.Headers.WwwAuthenticate)" -match 'realm="([0-9a-fA-F-]{36})"') { $EntraTenant = $Matches[1] } }
  if (-not $EntraTenant) { $EntraTenant = "$Tenant.onmicrosoft.com" }
}
Write-Ok "Entra tenant $EntraTenant"

$stateFile = Join-Path $StateDir "$Tenant.clientid"
function Save-ClientId {
  try { New-Item $StateDir -ItemType Directory -Force | Out-Null; Set-Content -LiteralPath $stateFile -Value $ClientId }
  catch { Write-Note "Could not remember the client id in $StateDir. Next time pass: -ClientId $ClientId" }
}
if ($ClientId) { Save-ClientId }
elseif (Test-Path -LiteralPath $stateFile) { $ClientId = "$(Get-Content -LiteralPath $stateFile -Raw)".Trim() }
$isNewApp = $false
if (-not $ClientId) {
  Write-Step "First run: creating the Entra app '$AppName'"
  Write-Note 'It can only act as the signed-in person (delegated access) and has no secret.'
  Write-Note 'A browser opens twice: first to sign in, then (after about 30 seconds) to accept the permission.'
  Write-Note 'Use an account that may approve apps: Global Administrator or (Cloud) Application Administrator.'
  try {
    # It returns a line of text and then an object with the property 'AzureAppId/ClientId'.
    $registered = @(Register-PnPEntraIDAppForInteractiveLogin -ApplicationName $AppName -Tenant $EntraTenant -SharePointDelegatePermissions 'AllSites.FullControl')
    $idProperty = $registered | ForEach-Object { $_.PSObject.Properties } | Where-Object { $_.Name -match 'ClientId' } | Select-Object -First 1
    if ($idProperty) { $ClientId = "$($idProperty.Value)" }
  } catch {
    # The app is created before the permission is asked for, so it can exist even though this step failed.
    Write-Note "If a line 'App $AppName with id ... created.' is shown above, the app exists now."
    Write-Note 'Run again with -ClientId <that id>. You are then asked to accept the permission while signing in.'
    throw
  }
  if (-not $ClientId) { throw 'The app was not registered: the sign-in was cancelled or returned nothing. Run again, or pass -ClientId if you already have an app.' }
  Save-ClientId
  $isNewApp = $true
  Write-Ok "Client id $ClientId (remembered for next time)"
}

# One sign-in is enough: the second connection reuses the sign-in of the first one.
function Connect-To([string]$Url, $Reuse) {
  $options = @{ Url = $Url; ClientId = $ClientId; Tenant = $EntraTenant; Interactive = $true; ReturnConnection = $true }
  $connection = $null
  if ($Reuse) {
    try { $connection = Connect-PnPOnline @options -Connection $Reuse } catch { Write-Note 'Signing in again for the site.' }
  }
  if (-not $connection) { $connection = Connect-PnPOnline @options }
  if (-not $connection) { throw "Connect-PnPOnline returned no connection for $Url." }
  return $connection
}

Write-Step 'Signing in'
Write-Note 'A browser opens. Sign in as a SharePoint Administrator.'
# A new Entra app and its consent can take a minute to become usable. Each try opens the browser again.
$connectTries = if ($isNewApp) { 4 } else { 2 }
$admin = Invoke-WithRetry { Connect-To "https://$Tenant-admin.sharepoint.com" } 'Entra is not ready yet' $connectTries 30 "AADSTS(65001|700016|500011|50196)|$Transient"
Write-Ok "Connected to $Tenant"

# Asked first, so that a missing app catalog shows up before anything is created.
$Step = 'Checking the tenant app catalog'
if (-not (Get-PnPTenantAppCatalogUrl -Connection $admin)) {
  Write-Note 'This tenant has no app catalog yet. SharePoint creates it when you open the Apps page once:'
  Write-Note "  https://$Tenant-admin.sharepoint.com/_layouts/15/online/ManageApps.aspx  (SharePoint admin center > More features > Apps > Open)"
  throw 'This tenant has no app catalog yet.'
}

# --- Site --------------------------------------------------------------------------------------------------------
Write-Step "Site: $SiteUrl"
$site = Get-PnPTenantSite -Connection $admin | Where-Object { "$($_.Url)".TrimEnd('/') -eq $SiteUrl } | Select-Object -First 1
$isNewSite = -not $site
if ($site) { Write-Ok 'Already exists' }
else {
  New-PnPSite -Type CommunicationSite -Title $SiteTitle -Url $SiteUrl -Connection $admin | Out-Null
  Set-Mark 'newsite'
  Write-Ok 'Created'
}
# A site that was just created is not reachable at once. An existing one should answer immediately.
$siteTries = if ($isNewSite) { 12 } else { 2 }
$conn = Connect-To $SiteUrl $admin
$web = Invoke-WithRetry { Get-PnPWeb -Includes WebTemplate -Connection $conn } 'Waiting for the site' $siteTries 10 "\b(401|403|404)\b|not found|does not exist|unauthorized|denied|$Transient"
if (-not $web) { throw "SharePoint returned nothing for $SiteUrl." }
$isCommunicationSite = "$($web.WebTemplate)" -eq 'SITEPAGEPUBLISHING'
# "Ours" means: this script made the site, in this run or in an earlier one that stopped halfway. Only then
# may the app page become the home page. A site you already had never qualifies.
$isOurSite = $isNewSite -or (Test-Mark 'newsite') -or
  ($SiteUrl -eq $defaultSiteUrl -and $isCommunicationSite -and "$($web.Title)" -eq $SiteTitle)

# --- Lists -------------------------------------------------------------------------------------------------------
$licenseProduct = 'Included in Microsoft 365', 'Some features need a premium license', 'Separate license'
$productFields = @(
  @{ Name = 'Category';    Label = 'Category';      Type = 'Text' }
  @{ Name = 'Tagline';     Label = 'Tagline';       Type = 'Text' }
  @{ Name = 'Description'; Label = 'Description';   Type = 'Note' }
  @{ Name = 'License';     Label = 'License';       Type = 'Choice'; Choices = $licenseProduct }
  @{ Name = 'Goals';       Label = 'Goals (one per line)'; Type = 'Note' }
  @{ Name = 'IconText';    Label = 'Icon text';     Type = 'Text' }
  @{ Name = 'IconUrl';     Label = 'Icon image';    Type = 'URL' }
  @{ Name = 'Color';       Label = 'Color (#rrggbb)'; Type = 'Text' }
  @{ Name = 'OpenUrl';     Label = 'Open link';     Type = 'URL' }
  @{ Name = 'LearnUrl';    Label = 'Help link';     Type = 'URL' }
  @{ Name = 'SortOrder';   Label = 'Sort order';    Type = 'Number' }
  @{ Name = 'Active';      Label = 'Show in app';   Type = 'Boolean' }
)
$featureFields = @(
  @{ Name = 'Product';     Label = 'Product';       Type = 'Lookup' }
  @{ Name = 'Description'; Label = 'Description';   Type = 'Note' }
  @{ Name = 'HowTo';       Label = 'How to try it'; Type = 'Note' }
  @{ Name = 'Status';      Label = 'Status';        Type = 'Choice'; Choices = 'Available', 'Preview', 'Coming soon', 'Retired' }
  @{ Name = 'License';     Label = 'License';       Type = 'Choice'; Choices = 'Included', 'Premium', 'Add-on' }
  @{ Name = 'Popular';     Label = 'Popular';       Type = 'Boolean' }
  @{ Name = 'ReleaseDate'; Label = 'Release date';  Type = 'DateTime' }
  @{ Name = 'LearnUrl';    Label = 'Help link';     Type = 'URL' }
  @{ Name = 'SortOrder';   Label = 'Sort order';    Type = 'Number' }
  @{ Name = 'Active';      Label = 'Show in app';   Type = 'Boolean' }
)

$thirdPartyFields = @(
  @{ Name = 'Vendor';      Label = 'Company';       Type = 'Text' }
  @{ Name = 'Category';    Label = 'Category';      Type = 'Text' }
  @{ Name = 'IconText';    Label = 'Icon text';     Type = 'Text' }
  @{ Name = 'Color';       Label = 'Color (#rrggbb)'; Type = 'Text' }
  @{ Name = 'SortOrder';   Label = 'Sort order';    Type = 'Number' }
  @{ Name = 'Active';      Label = 'Show in app';   Type = 'Boolean' }
)
$requestFields = @(
  @{ Name = 'Status';      Label = 'Status';        Type = 'Choice'; Choices = 'New', 'Under review', 'Planned', 'Done', 'Declined' }
  @{ Name = 'ProductName'; Label = 'Product';       Type = 'Text' }
  @{ Name = 'ProductType'; Label = 'Product source'; Type = 'Choice'; Choices = 'Microsoft', 'Third party', 'Other' }
  @{ Name = 'RequestType'; Label = 'Kind of request'; Type = 'Choice'; Choices = 'New feature', 'Improvement', 'Access or license', 'Training' }
  @{ Name = 'Description'; Label = 'Description';   Type = 'Note' }
  @{ Name = 'Impact';      Label = 'Who benefits';  Type = 'Choice'; Choices = 'Just me', 'My team', 'My department', 'The whole organization' }
  @{ Name = 'Response';    Label = 'Answer';        Type = 'Note' }
)

function Get-FieldXml($Field, $LookupListId) {
  $name  = $Field.Name
  $label = [System.Security.SecurityElement]::Escape($Field.Label)
  $base  = "ID='{$([guid]::NewGuid())}' Name='$name' StaticName='$name' DisplayName='$label'"
  switch ($Field.Type) {
    'Note'     { "<Field $base Type='Note' NumLines='4' RichText='FALSE' />" }
    'URL'      { "<Field $base Type='URL' Format='Hyperlink' />" }
    'Boolean'  {
      $default = if ($name -eq 'Active') { 1 } else { 0 }
      "<Field $base Type='Boolean'><Default>$default</Default></Field>"
    }
    'DateTime' { "<Field $base Type='DateTime' Format='DateOnly' />" }
    'Choice'   {
      $choices = -join ($Field.Choices | ForEach-Object { "<CHOICE>$([System.Security.SecurityElement]::Escape($_))</CHOICE>" })
      "<Field $base Type='Choice' Format='Dropdown'><Default>$([System.Security.SecurityElement]::Escape($Field.Choices[0]))</Default><CHOICES>$choices</CHOICES></Field>"
    }
    'Lookup'   { "<Field $base Type='Lookup' List='{$LookupListId}' ShowField='Title' Required='TRUE' />" }
    default    { "<Field $base Type='$($Field.Type)' />" }
  }
}

# The lists of the site, matched on their address. Asking for one list by name is not used, because
# PnP.PowerShell then raises an error when the list does not exist yet.
function Find-AppList([string]$UrlName) {
  $path = "$webPath/Lists/$UrlName"
  Get-PnPList -Connection $conn | Where-Object { "$($_.RootFolder.ServerRelativeUrl)".TrimEnd('/') -eq $path } | Select-Object -First 1
}

function Set-AppList([string]$Title, [string]$UrlName, $Fields, $LookupListId) {
  Write-Step "List: $Title"
  $list = Find-AppList $UrlName
  if ($list) { Write-Ok 'Already exists' }
  else {
    $created = New-PnPList -Title $Title -Url "Lists/$UrlName" -Template GenericList -EnableVersioning -OnQuickLaunch -Connection $conn
    $list = Find-AppList $UrlName
    if (-not $list) { $list = $created }
    if (-not $list) { throw "The list '$Title' was created but SharePoint does not show it yet. Run the script again." }
    Write-Ok 'Created'
  }
  $existing = @(Get-PnPField -List $list -Connection $conn | ForEach-Object { $_.InternalName })
  $added = @($Fields | Where-Object { $existing -notcontains $_.Name })
  foreach ($field in $added) {
    $new = Add-PnPFieldFromXml -List $list -FieldXml (Get-FieldXml $field $LookupListId) -Connection $conn
    if ($new.InternalName -and $new.InternalName -ne $field.Name) {
      throw "SharePoint named the column '$($field.Name)' of list '$Title' as '$($new.InternalName)', so the name is taken. Rename or remove that column in the list settings and run again."
    }
  }
  if ($added.Count) {
    $view = Get-PnPView -List $list -Connection $conn | Where-Object { $_.DefaultView } | Select-Object -First 1
    if ($view) {
      Set-PnPView -List $list -Identity $view.Id -Fields (@('LinkTitle') + @($Fields | ForEach-Object { $_.Name })) -Connection $conn | Out-Null
    } else { Write-Note 'The list has no default view; add the new columns to a view yourself.' }
    Write-Ok "Added $($added.Count) columns"
  }
  return $list
}

function ConvertTo-Values($Row, [hashtable]$Replace = @{}) {
  $values = @{}
  # JSON numbers arrive as 64-bit; list columns are safest with plain integers.
  foreach ($p in $Row.PSObject.Properties) { $values[$p.Name] = if ($p.Value -is [long]) { [int]$p.Value } else { $p.Value } }
  foreach ($key in 'OpenUrl', 'LearnUrl') { if ($values[$key]) { $values[$key] = "$($values[$key]), $($Row.Title)" } }
  foreach ($key in $Replace.Keys) { $values[$key] = $Replace[$key] }
  return $values
}

function Save-Row($List, [hashtable]$Known, [string]$Key, [hashtable]$Values, $Count) {
  if (-not $Known.ContainsKey($Key)) {
    $item = Add-PnPListItem -List $List -Values $Values -Connection $conn
    $Known[$Key] = $item.Id
    $Count.Added++
  } elseif ($UpdateContent) {
    Set-PnPListItem -List $List -Identity $Known[$Key] -Values $Values -Connection $conn | Out-Null
    $Count.Updated++
  } else { $Count.Kept++ }
}

$products = Set-AppList 'Microsoft Products' 'MicrosoftProducts' $productFields
$count = @{ Added = 0; Updated = 0; Kept = 0 }
$productIds = @{}
Get-PnPListItem -List $products -PageSize 500 -Connection $conn | ForEach-Object { $productIds[[string]$_['Title']] = $_.Id }
foreach ($row in $seed.products) { Save-Row $products $productIds $row.Title (ConvertTo-Values $row) $count }
Write-Ok "Products: $($count.Added) added, $($count.Updated) updated, $($count.Kept) kept"

$features = Set-AppList 'Microsoft Product Features' 'MicrosoftProductFeatures' $featureFields $products.Id
$count = @{ Added = 0; Updated = 0; Kept = 0 }
$featureIds = @{}
Get-PnPListItem -List $features -PageSize 500 -Connection $conn | ForEach-Object {
  $lookup = $_['Product']
  if ($lookup) { $featureIds["$($lookup.LookupId)|$($_['Title'])"] = $_.Id }
}
foreach ($row in $seed.features) {
  $productId = $productIds[$row.Product]
  if (-not $productId) { Write-Note "Skipped feature '$($row.Title)': there is no product called '$($row.Product)'."; continue }
  Save-Row $features $featureIds "$productId|$($row.Title)" (ConvertTo-Values $row @{ Product = $productId }) $count
}
Write-Ok "Features: $($count.Added) added, $($count.Updated) updated, $($count.Kept) kept"

$thirdParty = Set-AppList 'Third-Party Products' 'ThirdPartyProducts' $thirdPartyFields
$count = @{ Added = 0; Updated = 0; Kept = 0 }
$thirdPartyIds = @{}
Get-PnPListItem -List $thirdParty -PageSize 500 -Connection $conn | ForEach-Object { $thirdPartyIds[[string]$_['Title']] = $_.Id }
foreach ($row in $seed.thirdParty) { Save-Row $thirdParty $thirdPartyIds $row.Title (ConvertTo-Values $row) $count }
Write-Ok "Third-party products: $($count.Added) added, $($count.Updated) updated, $($count.Kept) kept"

# Samples and permissions are set up once, when the list is created, so deleted samples do not come back and
# your own permission changes stay. The markers let a run that stopped halfway finish both the next time.
if (-not (Find-AppList 'FeatureRequests')) { Set-Mark 'samples'; Set-Mark 'access' }
$requests = Set-AppList 'Feature Requests' 'FeatureRequests' $requestFields
if ($NoSampleRequests) { Clear-Mark 'samples' }
elseif (Test-Mark 'samples') {
  $known = @{}
  Get-PnPListItem -List $requests -PageSize 500 -Connection $conn | ForEach-Object { $known[[string]$_['Title']] = $_.Id }
  $new = @($seed.requests | Where-Object { -not $known.ContainsKey($_.Title) })
  foreach ($row in $new) { Add-PnPListItem -List $requests -Values (ConvertTo-Values $row) -Connection $conn | Out-Null }
  Clear-Mark 'samples'
  Write-Ok "Sample requests: $($new.Count) added"
}

# Site visitors can only read. On this one list they may also add rows, but not change or delete any.
$isUnique = [bool](Get-PnPProperty -ClientObject $requests -Property HasUniqueRoleAssignments -Connection $conn)
if (-not $isUnique -or (Test-Mark 'access')) {
  $Step = 'Permissions of the Feature Requests list'
  $visitors = $null
  try { $visitors = Get-PnPGroup -AssociatedVisitorGroup -Connection $conn }
  catch { if ("$($_.Exception.Message)" -notmatch 'null|not found|does not exist') { throw } }
  if ($visitors -and $visitors.Id) {
    $level = 'Submit Requests'
    $roles = @(Get-PnPRoleDefinition -Connection $conn)
    if (-not ($roles | Where-Object { $_.Name -eq $level })) {
      # Looked up by type, because the name is translated on non-English sites.
      $readRole = $roles | Where-Object { "$($_.RoleTypeKind)" -eq 'Reader' } | Select-Object -First 1
      if (-not $readRole) { throw "This site has no 'Read' permission level to copy." }
      Add-PnPRoleDefinition -RoleName $level -Clone $readRole.Name -Include AddListItems -Description 'Read, and add new items' -Connection $conn | Out-Null
    }
    if (-not $isUnique) {
      Set-Mark 'access'
      Set-PnPList -Identity $requests -BreakRoleInheritance -CopyRoleAssignments -Connection $conn | Out-Null
    }
    Set-PnPListPermission -Identity $requests -Group $visitors -AddRole $level -Connection $conn
    Write-Ok 'Site visitors can send requests'
  } else { Write-Note 'This site has no visitors group. Give people permission to add items to the Feature Requests list yourself.' }
  Clear-Mark 'access'
}

# --- App ---------------------------------------------------------------------------------------------------------
Write-Step 'Publishing the app to the tenant app catalog'
Write-Note 'If you are asked to temporarily allow scripts on the app catalog, answer Y. It is switched back afterwards.'
$app = Invoke-WithRetry {
  Add-PnPApp -Path $Package -Scope Tenant -Publish -SkipFeatureDeployment -Overwrite -Connection $admin
} 'Waiting for the app catalog' 4 20
# Some versions of Add-PnPApp return nothing instead of an error when the upload was refused.
$app = @($app) | Where-Object { $_ -and $_.PSObject.Properties['Deployed'] } | Select-Object -Last 1
if (-not $app) { throw 'The app catalog did not accept the package (microsoft-product-explorer.sppkg): access denied, or the question about scripts was answered with No.' }
if (-not $app.Deployed) { throw "The package is in the app catalog but SharePoint did not enable it. Open the Apps site, look at the error next to '$SiteTitle' in the list, and run again." }
Write-Ok "Published (version $($app.AppCatalogVersion))"

# --- Page --------------------------------------------------------------------------------------------------------
Write-Step "Page: $PageName"
function Get-AppPage {
  try { $found = Get-PnPPage -Identity "$PageName.aspx" -Connection $conn }
  catch { if ("$($_.Exception.Message)" -match 'does not exist|not found') { return } else { throw } }
  # The lookup matches on the start of the name, so make sure it is this page.
  $found | Where-Object { $_.Name -eq "$PageName.aspx" } | Select-Object -First 1
}
$page = Get-AppPage
$controls = if ($page) { @($page.Controls) } else { @() }
if ($controls | Where-Object { "$($_.WebPartId)".Trim('{}') -eq $WebPartId }) { Write-Ok 'Already has the app' }
elseif ($controls.Count) { Write-Note "A page called $PageName exists with other content. It was left alone; add the '$SiteTitle' web part to it yourself." }
else {
  # The page is made first and stays an empty draft until the web part is available. If the wait below runs
  # out, the next run finds the empty page and finishes it.
  if (-not $page) {
    Add-PnPPage -Name $PageName -Title $SiteTitle -LayoutType Article -HeaderLayoutType NoImage -Connection $conn | Out-Null
    $page = Invoke-WithRetry { $p = Get-AppPage; if (-not $p) { throw 'The new page is not found yet' }; $p } 'Waiting for the page' 6 5 'not found yet'
  }
  $component = Invoke-WithRetry {
    $found = Get-PnPPageComponent -Page "$PageName.aspx" -ListAvailable -Connection $conn |
      Where-Object { "$($_.Id)".Trim('{}') -eq $WebPartId } | Select-Object -First 1
    if (-not $found) { throw 'SharePoint is still activating the app' }
    $found
  } 'Waiting' 40 15 "still activating|$Transient"
  if (-not @($page.Sections).Count) {
    # Full width only exists on communication sites.
    $section = if ($isCommunicationSite) { 'OneColumnFullWidth' } else { 'OneColumn' }
    Add-PnPPageSection -Page "$PageName.aspx" -SectionTemplate $section -Order 1 -Connection $conn | Out-Null
  }
  Add-PnPPageWebPart -Page "$PageName.aspx" -Component $component -Section 1 -Column 1 -Connection $conn | Out-Null
  Set-PnPPage -Identity "$PageName.aspx" -CommentsEnabled:$false -Publish -Connection $conn | Out-Null
  Write-Ok 'Created and published'
  if ($isOurSite) {
    Set-PnPHomePage -RootFolderRelativeUrl "SitePages/$PageName.aspx" -Connection $conn
    Write-Ok 'Set as the home page of the new site'
  }
}
Clear-Mark 'newsite'

# --- Access ------------------------------------------------------------------------------------------------------
if ($ShareWithEveryone) {
  Write-Step 'Giving everyone in the organization read access'
  $tenantId = Get-PnPTenantId -Connection $admin
  $visitors = Get-PnPGroup -AssociatedVisitorGroup -Connection $conn
  Add-PnPGroupMember -Group $visitors -LoginName "c:0-.f|rolemanager|spo-grid-all-users/$tenantId" -Connection $conn
  Write-Ok 'Done (guests are not included)'
}

Write-Host "`nReady: $SiteUrl/SitePages/$PageName.aspx" -ForegroundColor Green
Write-Host "Edit products: $SiteUrl/Lists/MicrosoftProducts"
Write-Host "Edit features: $SiteUrl/Lists/MicrosoftProductFeatures"
Write-Host "Edit third-party products: $SiteUrl/Lists/ThirdPartyProducts"
Write-Host "Answer requests: $SiteUrl/Lists/FeatureRequests"
if (-not $ShareWithEveryone) { Write-Host 'Only people with access to this site can open it. Run again with -ShareWithEveryone to let the whole organization read it.' }
if ($LogFile) { Write-Host "Log file: $LogFile" }
Stop-Log
exit 0
