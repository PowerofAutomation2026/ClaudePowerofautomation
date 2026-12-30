<#
.SYNOPSIS
  Deploys the whole Microsoft Product Explorer: site, SharePoint lists, content, app package and page.
.DESCRIPTION
  Safe to run again. Existing rows and pages are kept; nothing is ever deleted.
  Uses SharePoint only: no Power Apps, no premium connectors.
  Run it as a SharePoint Administrator. The first run also creates one Entra app registration that lets
  PnP.PowerShell sign in as you (skip that by passing -ClientId of one you already have).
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
  # Entra tenant id or domain, only needed when it is not <tenant>.onmicrosoft.com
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
$Package    = Join-Path $PSScriptRoot 'package/microsoft-product-explorer.sppkg'
$Content    = Join-Path $PSScriptRoot 'provisioning/content.json'
$StateDir   = Join-Path $PSScriptRoot '.deploy-state'

function Write-Step([string]$Text) { Write-Host "`n==> $Text" -ForegroundColor Cyan }
function Write-Ok([string]$Text)   { Write-Host "    $Text" -ForegroundColor Green }
function Write-Note([string]$Text) { Write-Host "    $Text" -ForegroundColor Yellow }

function Invoke-WithRetry([scriptblock]$Action, [string]$Waiting, [int]$Tries = 20, [int]$DelaySeconds = 15) {
  for ($i = 1; $i -le $Tries; $i++) {
    try { return & $Action }
    catch {
      if ($i -eq $Tries) { throw }
      Write-Note "$Waiting (try $i of $Tries): $($_.Exception.Message)"
      Start-Sleep -Seconds $DelaySeconds
    }
  }
}

# --- PowerShell 7 ------------------------------------------------------------------------------------------------
# This file also has to parse in Windows PowerShell 5.1, so that it can relaunch itself in PowerShell 7.
if ($PSVersionTable.PSVersion -lt [version]'7.4') {
  Write-Step 'PowerShell 7.4 or later is needed'
  $pwsh = Join-Path $env:ProgramFiles 'PowerShell\7\pwsh.exe'
  $ready = (Test-Path $pwsh) -and ([version](Get-Item $pwsh).VersionInfo.FileVersion -ge [version]'7.4')
  if (-not $ready) {
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { throw 'Install PowerShell 7 from https://aka.ms/powershell and run this script again.' }
    winget install --id Microsoft.PowerShell --source winget --accept-package-agreements --accept-source-agreements
    if (-not (Test-Path $pwsh)) { throw 'PowerShell 7 was not found after the installation. Open a new window and run this script again.' }
  }
  $forward = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $PSCommandPath)
  foreach ($key in $PSBoundParameters.Keys) {
    $value = $PSBoundParameters[$key]
    if ($value -is [System.Management.Automation.SwitchParameter]) { if ($value) { $forward += "-$key" } }
    else { $forward += @("-$key", "$value") }
  }
  & $pwsh @forward
  exit $LASTEXITCODE
}

# --- Input -------------------------------------------------------------------------------------------------------
if (-not $Tenant -and $SiteUrl -match '^https://([a-z0-9-]+)\.sharepoint\.com') { $Tenant = $Matches[1] }
if (-not $Tenant) { $Tenant = Read-Host 'Your tenant name (the "contoso" part of contoso.sharepoint.com)' }
$Tenant = $Tenant.Trim().ToLowerInvariant() -replace '^https://', '' -replace '\.(sharepoint|onmicrosoft)\.com.*$', '' -replace '-admin$', ''
if ($Tenant -notmatch '^[a-z0-9-]+$') { throw "'$Tenant' is not a valid tenant name." }
$root = "https://$Tenant.sharepoint.com"
if (-not $SiteUrl) { $SiteUrl = "$root/sites/microsoft-product-explorer" }
$SiteUrl = $SiteUrl.TrimEnd('/')
if ($SiteUrl -ne $root -and -not $SiteUrl.StartsWith("$root/", [StringComparison]::OrdinalIgnoreCase)) { throw "The site must be in $root." }
if (-not $EntraTenant) { $EntraTenant = "$Tenant.onmicrosoft.com" }

# --- App package -------------------------------------------------------------------------------------------------
if ($Build) {
  Write-Step 'Building the app package'
  Push-Location $PSScriptRoot
  try {
    npm ci --no-audit --no-fund; if ($LASTEXITCODE) { throw 'npm ci failed.' }
    npm run package;             if ($LASTEXITCODE) { throw 'The build failed.' }
  } finally { Pop-Location }
}
foreach ($file in $Package, $Content) { if (-not (Test-Path $file)) { throw "Missing file: $file" } }
$seed = Get-Content $Content -Raw -Encoding utf8 | ConvertFrom-Json

# --- PnP.PowerShell and sign-in ----------------------------------------------------------------------------------
Write-Step 'Preparing PnP.PowerShell'
if (-not (Get-Module PnP.PowerShell -ListAvailable)) {
  Install-Module PnP.PowerShell -Scope CurrentUser -Force -AllowClobber
}
Import-Module PnP.PowerShell
Write-Ok "Version $((Get-Module PnP.PowerShell).Version)"

$stateFile = Join-Path $StateDir "$Tenant.clientid"
if (-not $ClientId -and (Test-Path $stateFile)) { $ClientId = (Get-Content $stateFile -Raw).Trim() }
if (-not $ClientId) {
  Write-Step "First run: creating the Entra app '$AppName'"
  Write-Note 'It can only act as the signed-in person (delegated access) and has no secret.'
  Write-Note 'A browser opens. Sign in as an administrator and accept the permissions.'
  $registered = Register-PnPEntraIDAppForInteractiveLogin -ApplicationName $AppName -Tenant $EntraTenant -SharePointDelegatePermissions 'AllSites.FullControl'
  $idProperty = @($registered) | ForEach-Object { $_.PSObject.Properties } | Where-Object { $_.Name -match 'ClientId' } | Select-Object -First 1
  if (-not $idProperty -or -not $idProperty.Value) { throw 'The app was not registered. Run again with -ClientId if you already have one.' }
  $ClientId = [string]$idProperty.Value
  New-Item $StateDir -ItemType Directory -Force | Out-Null
  Set-Content $stateFile $ClientId
  Write-Ok "Client id $ClientId (remembered for next time)"
}
function Connect-To([string]$Url) {
  Connect-PnPOnline -Url $Url -ClientId $ClientId -Tenant $EntraTenant -Interactive -ReturnConnection
}

Write-Step 'Signing in'
# A new Entra app can take a minute to become usable.
$admin = Invoke-WithRetry { Connect-To "https://$Tenant-admin.sharepoint.com" } 'Waiting for sign-in' 4 20
Write-Ok "Connected to $Tenant"

# --- Site --------------------------------------------------------------------------------------------------------
Write-Step "Site: $SiteUrl"
$isNewSite = $false
$site = Get-PnPTenantSite -Connection $admin | Where-Object { $_.Url.TrimEnd('/') -eq $SiteUrl }
if ($site) { Write-Ok 'Already exists' }
else {
  New-PnPSite -Type CommunicationSite -Title $SiteTitle -Url $SiteUrl -Connection $admin | Out-Null
  $isNewSite = $true
  Write-Ok 'Created'
}
$conn = Invoke-WithRetry { $c = Connect-To $SiteUrl; Get-PnPWeb -Connection $c | Out-Null; $c } 'Waiting for the site' 10 10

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

function Set-AppList([string]$Title, [string]$UrlName, $Fields, $LookupListId) {
  Write-Step "List: $Title"
  $list = Get-PnPList -Identity "Lists/$UrlName" -Connection $conn
  $script:ListIsNew = -not $list
  if ($list) { Write-Ok 'Already exists' }
  else {
    New-PnPList -Title $Title -Url "Lists/$UrlName" -Template GenericList -EnableVersioning -OnQuickLaunch -Connection $conn | Out-Null
    $list = Get-PnPList -Identity "Lists/$UrlName" -Connection $conn
    Write-Ok 'Created'
  }
  $existing = @(Get-PnPField -List $list -Connection $conn | ForEach-Object { $_.InternalName })
  $added = @($Fields | Where-Object { $existing -notcontains $_.Name })
  foreach ($field in $added) {
    Add-PnPFieldFromXml -List $list -FieldXml (Get-FieldXml $field $LookupListId) -Connection $conn | Out-Null
  }
  if ($added.Count) {
    $view = Get-PnPView -List $list -Connection $conn | Where-Object { $_.DefaultView } | Select-Object -First 1
    Set-PnPView -List $list -Identity $view.Id -Fields (@('LinkTitle') + @($Fields | ForEach-Object { $_.Name })) -Connection $conn | Out-Null
    Write-Ok "Added $($added.Count) columns"
  }
  return $list
}

function ConvertTo-Values($Row, [hashtable]$Replace = @{}) {
  $values = @{}
  foreach ($p in $Row.PSObject.Properties) { $values[$p.Name] = $p.Value }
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
  Save-Row $features $featureIds "$productId|$($row.Title)" (ConvertTo-Values $row @{ Product = $productId }) $count
}
Write-Ok "Features: $($count.Added) added, $($count.Updated) updated, $($count.Kept) kept"

$thirdParty = Set-AppList 'Third-Party Products' 'ThirdPartyProducts' $thirdPartyFields
$count = @{ Added = 0; Updated = 0; Kept = 0 }
$thirdPartyIds = @{}
Get-PnPListItem -List $thirdParty -PageSize 500 -Connection $conn | ForEach-Object { $thirdPartyIds[[string]$_['Title']] = $_.Id }
foreach ($row in $seed.thirdParty) { Save-Row $thirdParty $thirdPartyIds $row.Title (ConvertTo-Values $row) $count }
Write-Ok "Third-party products: $($count.Added) added, $($count.Updated) updated, $($count.Kept) kept"

$requests = Set-AppList 'Feature Requests' 'FeatureRequests' $requestFields
# Samples go in once, when the list is created, so deleted samples do not come back.
if ($script:ListIsNew -and -not $NoSampleRequests) {
  foreach ($row in $seed.requests) { Add-PnPListItem -List $requests -Values (ConvertTo-Values $row) -Connection $conn | Out-Null }
  Write-Ok "Sample requests: $(@($seed.requests).Count) added"
}

# Site visitors can only read. On this one list they may also add rows, but not change or delete any.
if (-not (Get-PnPProperty -ClientObject $requests -Property HasUniqueRoleAssignments -Connection $conn)) {
  $visitors = Get-PnPGroup -AssociatedVisitorGroup -Connection $conn
  if ($visitors) {
    $level = 'Submit Requests'
    $roles = @(Get-PnPRoleDefinition -Connection $conn)
    # Looked up by type, because the name is translated on non-English sites.
    $readRole = ($roles | Where-Object { "$($_.RoleTypeKind)" -eq 'Reader' } | Select-Object -First 1).Name
    if (-not ($roles | Where-Object { $_.Name -eq $level })) {
      Add-PnPRoleDefinition -RoleName $level -Clone $readRole -Include AddListItems -Description 'Read, and add new items' -Connection $conn | Out-Null
    }
    Set-PnPList -Identity $requests -BreakRoleInheritance -CopyRoleAssignments -Connection $conn | Out-Null
    Set-PnPListPermission -Identity $requests -Group $visitors -AddRole $level -Connection $conn
    Write-Ok 'Site visitors can send requests'
  } else { Write-Note 'This site has no visitors group. Give people permission to add items to the Feature Requests list yourself.' }
}

# --- App ---------------------------------------------------------------------------------------------------------
Write-Step 'Publishing the app to the tenant app catalog'
if (-not (Get-PnPTenantAppCatalogUrl -Connection $admin)) {
  throw "This tenant has no app catalog yet. Open https://$Tenant-admin.sharepoint.com/_layouts/15/online/ManageApps.aspx once (More features > Apps); SharePoint creates it. Then run this script again."
}
Invoke-WithRetry {
  Add-PnPApp -Path $Package -Scope Tenant -Publish -SkipFeatureDeployment -Overwrite -Connection $admin | Out-Null
} 'Waiting for the app catalog' 4 20
Write-Ok 'Published'

# --- Page --------------------------------------------------------------------------------------------------------
Write-Step "Page: $PageName"
$pages = @(Get-PnPPage -Connection $conn)
$page = $pages | Where-Object { $_.Name -eq "$PageName.aspx" } | Select-Object -First 1
$hasApp = $page -and ($page.Controls | Where-Object { "$($_.WebPartId)" -eq $WebPartId })
if ($hasApp) { Write-Ok 'Already has the app' }
elseif (-not $page -and -not $pages.Count) { throw 'The site has no pages yet. Wait a minute and run this script again.' }
elseif ($page) { Write-Note "A page called $PageName exists without the app. It was left alone; add the '$SiteTitle' web part to it yourself." }
else {
  # Look the web part up before creating the page, so a slow tenant never leaves an empty page behind.
  Invoke-WithRetry {
    # Listing the available web parts needs an existing page; any page will do.
    $found = Get-PnPPageComponent -Page $pages[0].Name -ListAvailable -Connection $conn | Where-Object { "$($_.Id)".Trim('{}') -eq $WebPartId }
    if (-not $found) { throw 'SharePoint is still activating the app' }
  } 'Waiting' 40 15
  $page = Add-PnPPage -Name $PageName -Title $SiteTitle -LayoutType Article -HeaderLayoutType NoImage -Connection $conn
  $section = if ($isNewSite) { 'OneColumnFullWidth' } else { 'OneColumn' }
  Add-PnPPageSection -Page $PageName -SectionTemplate $section -Order 1 -Connection $conn | Out-Null
  Add-PnPPageWebPart -Page $PageName -Component $SiteTitle -Section 1 -Column 1 -Connection $conn | Out-Null
  Set-PnPPage -Identity $PageName -CommentsEnabled:$false -Publish -Connection $conn | Out-Null
  Write-Ok 'Created and published'
  if ($isNewSite) {
    Set-PnPHomePage -RootFolderRelativeUrl "SitePages/$PageName.aspx" -Connection $conn
    Write-Ok 'Set as the home page of the new site'
  }
}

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
