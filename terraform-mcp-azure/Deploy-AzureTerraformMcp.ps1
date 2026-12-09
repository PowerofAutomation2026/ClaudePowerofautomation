<#
.SYNOPSIS
  Zero-touch deploy of the Azure Terraform MCP server (v2): a governed Terraform control plane for
  agents. Terraform runs inside Azure Container Apps with a managed identity; every plan passes a
  policy gate, gets a cost estimate, and production applies need a second person's approval.

.EXAMPLE
  # plan-only sandbox with one environment (safe default)
  ./Deploy-AzureTerraformMcp.ps1 -SubscriptionId <guid>

.EXAMPLE
  # dev + test + prod, changes allowed, prod needs two-person approval, jobs and alerts on
  ./Deploy-AzureTerraformMcp.ps1 -SubscriptionId <guid> -Environments dev,test,prod -EnableApply -EnableDestroy `
      -ApproverGroupId <entra-group-id> -MonthlyBudgetUsd 2000 -EnableScheduledJobs -EnableMonitoring -AlertEmail ops@contoso.com

.EXAMPLE
  # full control per environment (own subscription, regions, policy profile, budget, approvers)
  ./Deploy-AzureTerraformMcp.ps1 -SubscriptionId <guid> -EnvironmentsFile ./environments.json -EnableScheduledJobs

.EXAMPLE
  ./Deploy-AzureTerraformMcp.ps1 -SubscriptionId <guid> -Destroy      # remove the MCP itself (not the workloads)

.NOTES
  Guardrails: the managed identity is Contributor ONLY on each environment's resource group; only
  curated templates can be deployed; inputs are schema-validated; plans are policy-checked.
  Re-running is safe: it updates in place. The connector client secret is kept as long as Entra ID accepts it:
  every run asks Entra ID directly; a rejected, expired or soon-expiring secret is replaced automatically
  (-RotateConnectorSecret replaces it in any case).
  This script was parse-checked and executed end-to-end against a FAKE az CLI (ci/fake-az).
  It has NOT been run against a live Azure tenant: try it in a sandbox subscription first.
#>
#Requires -Version 7.0
[CmdletBinding()]
param(
  [Parameter(Mandatory)] [string] $SubscriptionId,
  [string] $Location = 'eastus2',
  [ValidatePattern('^[a-z][a-z0-9]{2,11}$')] [string] $Prefix = 'aztfmcp',

  # --- environments ---------------------------------------------------------
  [string[]] $Environments = @('dev'),            # simple mode: one resource group rg-<prefix>-<env> each
  [string] $EnvironmentsFile,                     # full control: JSON file (see environments.example.json)
  [string] $AllowedLocations = 'eastus2',         # simple mode: comma separated regions the agent may deploy to
  [switch] $EnableApply,                          # simple mode: allow create/update after a confirmed plan
  [switch] $EnableDestroy,                        # simple mode: allow destroy plans to be applied
  [string[]] $ApprovalEnvironments = @('prod'),   # simple mode: production-like environments: strict policy, no time-boxed deployments
  # Approval (v2.3.7). Every apply/destroy needs ONE click on the approval page after a fresh sign-in - never in the chat.
  # Default: the requester may give that click for their own plan, in every environment.
  # -RequireSecondApprover: in the -ApprovalEnvironments a DIFFERENT person with the approver role must approve (two-person rule).
  [switch] $RequireSecondApprover,
  [string] $ApproverGroupId,                      # Entra group -> app role "approver" on the approval app
  [string] $RequesterGroupId,                     # Entra group -> app role "requester" (may plan / request / apply their own)
  [string] $ViewerGroupId,                        # Entra group -> app role "viewer" (read everything)
  [string] $AdminGroupId,                         # Entra group -> app role "admin" (both apps: all deployments, kill switch)
  [string[]] $SelfApprovalEnvironments = @(),     # simple mode: non-approval environments where self-approval is NOT wanted are all others
  [string[]] $LockEnvironments = @('prod'),       # CanNotDelete lock on these environments' resource groups + protected apply role
  [switch] $NoResourceLocks,                      # do not lock the MCP's own resource group
  [switch] $EnableDenyDeletePolicy,               # Azure Policy (denyAction) blocking deletion of resources tagged protected=true
  [string] $ApprovalRequireAmr,                   # e.g. 'mfa' (v1 tokens) or an authentication-context id; see docs
  [string[]] $ApprovalAllowedCidrs,               # IP allow-list for the approval page (e.g. corporate egress)
  [int] $AuditRetentionDays = 365,                # time-based immutability (WORM) on the audit container
  [string[]] $PlanRoleExtraActions = @(),         # extra actions for the read-only plan role if a refresh needs them
  [switch] $AllowAzureCliClient,                  # also accept tokens issued to the Azure CLI (needed by Test-TerraformMcp.ps1)
  [double] $MonthlyBudgetUsd = 0,                 # simple mode: per-deployment monthly cap (0 = none)

  # --- runtime --------------------------------------------------------------
  [ValidateRange(1, 10)] [int] $MinReplicas = 1,
  [ValidateRange(1, 10)] [int] $MaxReplicas = 3,
  [switch] $EnableScheduledJobs,                  # TTL reaper (every 15 min) + drift scan (-DriftCron)
  [string] $DriftCron = '0 3 * * *',
  [string] $NotifyWebhookUrl,                     # optional webhook for approval requests and TTL notices
  [switch] $EnableMonitoring,                     # Azure Monitor workbook + alert rules
  [string] $AlertEmail,
  [string] $StateStorageSku = 'Standard_ZRS',     # use Standard_LRS in regions without availability zones

  # --- network / access hardening -------------------------------------------
  [switch] $PrivateNetworking,                    # VNet-integrated environment + private endpoint for state storage
  [switch] $InternalIngress,                      # with -PrivateNetworking: no public endpoint at all (see DEPLOY-AZURE-NATIVE.md)
  [string] $VnetAddressSpace = '10.90.0.0/22',
  [string] $ContainerAppsSubnet = '10.90.0.0/23',
  [string] $PrivateEndpointSubnet = '10.90.2.0/27',
  [string] $SecurityGroupId,                      # only members of this Entra group may call the server
  [ValidateSet('jwt', 'easyauth')] [string] $AuthMode = 'jwt',   # jwt: the server re-validates the token itself; easyauth: trust Easy Auth headers
  [string[]] $AllowedCidrs,                       # ingress IP allow-list
  [switch] $RotateConnectorSecret,                # new connector client secret in any case (a rejected or expiring one is replaced without it)
  # dynamic: Copilot Studio's "OAuth 2.0 > Dynamic discovery" - the maker pastes only the server URL. The MCP front-end then
  #          serves the OAuth discovery/registration/authorize/token facade and is reachable anonymously (it validates tokens itself).
  # manual : the v2.2 behaviour - Easy Auth returns 401, the maker pastes seven values and the client secret.
  [ValidateSet('dynamic', 'manual')] [string] $ConnectorAuth = 'dynamic',
  [string[]] $ExtraRedirectUris = @(),            # more exact redirect URIs to allow (the Copilot Studio one is always included)
  # Which client redirect URIs the OAuth facade (dynamic mode) accepts:
  # power-platform: the Power Platform consent redirect family - https://<name>.consent.azure-apim.net/redirect[/<connector>]
  #                 (Copilot Studio gives every connector its own redirect URI) - plus -ExtraRedirectUris
  # exact         : only https://global.consent.azure-apim.net/redirect and -ExtraRedirectUris (see SECURITY.md)
  [ValidateSet('power-platform', 'exact')] [string] $RedirectPolicy = 'power-platform',
  # Only if the sign-in log shows that your MCP client sends no PKCE challenge ("PKCE is required ... sent no PKCE at all"):
  # the OAuth facade then also serves such clients. Weaker (SECURITY.md); PKCE stays in force for every client that sends it.
  [switch] $AllowClientsWithoutPkce,
  [switch] $RotateFacadeKey,                      # new signing key for the OAuth facade's state (sign-ins in progress must be restarted)
  [switch] $SkipPacConnector,                     # the installer creates the connector itself (inside a solution)
  [switch] $Destroy
)
$ErrorActionPreference = 'Stop'
# Nothing may wait silently for an answer: no confirmation prompts, no progress bars, and the Azure CLI installs
# extensions without asking (process-only settings; az config is not changed).
$ConfirmPreference = 'None'
$ProgressPreference = 'SilentlyContinue'
$env:AZURE_EXTENSION_USE_DYNAMIC_INSTALL = 'yes_without_prompt'
$env:AZURE_EXTENSION_DYNAMIC_INSTALL_ALLOW_PREVIEW = 'true'
$env:AZURE_CORE_DISABLE_CONFIRM_PROMPT = 'yes'
$env:AZURE_CORE_LOGIN_EXPERIENCE_V2 = 'off'

# ---------------------------------------------------------------------------------------------
# az wrapper. NOTE: it must NOT be called "Az" - PowerShell command names are case-insensitive and a
# function wins over an executable, so `function Az { & az ... }` calls itself forever.
# The wrapper itself (Invoke-AzCli, Test-AzCli, error text, private extension folder) lives in Common.AzCli.ps1.
. (Join-Path $PSScriptRoot 'Common.AzCli.ps1')
Initialize-AzExtensionDir
function Invoke-WithRetry([scriptblock] $Action, [string] $What, [int] $Attempts = 8, [int] $DelaySeconds = 30, [string] $RetryOn = '') {
  for ($attempt = 1; $attempt -le $Attempts; $attempt++) {
    try { return (& $Action) }
    catch {
      # waiting does not help when the CLI itself is broken or the command line is wrong
      if ($attempt -eq $Attempts -or "$_" -match '(?i)PermissionError|unexpected error|unrecognized arguments|is misspelled|WHAT THIS MEANS: (The Azure CLI|Your account|The TLS)') { throw }
      # -RetryOn: only this kind of error is worth waiting for; anything else is shown at once (not 8 times)
      if ($RetryOn -and "$_" -notmatch $RetryOn) { throw }
      Write-Host "   waiting for Azure ($What, attempt $attempt of $Attempts): $(Get-Reason $_)" -ForegroundColor DarkGray
      Start-Sleep -Seconds $DelaySeconds
    }
  }
}
function Write-JsonFile([string] $Path, $Value, [int] $Depth = 12) {
  Set-Content -Path $Path -Value ($Value | ConvertTo-Json -Depth $Depth) -Encoding utf8
}

# ---------------------------------------------------------------------------------------------
# Accept both PowerShell arrays (-Environments dev,prod) and one comma-separated string (pwsh -File ... "dev,prod")
function Split-List($Values) {
  # always a real string array (possibly empty) - never $null and never an array with an empty element
  , [string[]]@($Values | Where-Object { $_ } | ForEach-Object { "$_" -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
}
$Environments = Split-List $Environments
$LockEnvironments = Split-List $LockEnvironments
$ApprovalAllowedCidrs = Split-List $ApprovalAllowedCidrs
$PlanRoleExtraActions = Split-List $PlanRoleExtraActions
$ExtraRedirectUris = Split-List $ExtraRedirectUris
$redirectUris = @(@('https://global.consent.azure-apim.net/redirect') + $ExtraRedirectUris | Select-Object -Unique)
$ApprovalEnvironments = Split-List $ApprovalEnvironments
$AllowedCidrs = Split-List $AllowedCidrs

$rg = "rg-$Prefix"; $envName = "cae-$Prefix"; $app = "ca-$Prefix"; $approvalApp = "ca-$Prefix-approval"; $law = "log-$Prefix"
$planIdentityName = "id-$Prefix-plan"; $applyIdentityName = "id-$Prefix-apply"; $lockName = 'tfmcp-do-not-delete' 
$outDir = Join-Path $PSScriptRoot 'out'
$retrySeconds = if ($env:AZTFMCP_RETRY_SECONDS) { [int]$env:AZTFMCP_RETRY_SECONDS } else { 30 }   # tests set this to 0

if (-not (Get-Command az -CommandType Application -ErrorAction SilentlyContinue)) {
  if ($IsWindows) {
    Write-Host 'Installing the Azure CLI with winget (a few minutes; Windows may ask for permission in a separate window) ...' -ForegroundColor Cyan
    winget install -e --id Microsoft.AzureCLI --accept-source-agreements --accept-package-agreements --disable-interactivity --silent
    $env:Path += ";$env:ProgramFiles\Microsoft SDKs\Azure\CLI2\wbin"
  } else { throw 'Install Azure CLI first: https://aka.ms/installazurecli' }
}
function Install-AzExtension([string] $Name) {
  # Azure CLI 2.84 has the container app commands built in, so normally NOTHING is installed: the commands are loaded
  # once (-h, no network) with the private, empty extensions folder. Only a CLI without them gets the extension -
  # into the private folder: add; on failure remove a partial copy and add again; then once more without previews.
  $cliVersion = ''
  try { $cliVersion = "$((Invoke-AzCli version -o json | ConvertFrom-Json).'azure-cli')" } catch { }
  if ($cliVersion -match '^(\d+)\.(\d+)' -and ([int]$Matches[1] -lt 2 -or ([int]$Matches[1] -eq 2 -and [int]$Matches[2] -lt 60))) {
    throw "Azure CLI $cliVersion is too old for the $Name extension (2.60 or newer is needed).`nFix: winget upgrade Microsoft.AzureCLI   (or: az upgrade), open a NEW terminal, run the installer again."
  }
  $ready = Get-ContainerAppReadiness
  if ($ready.repaired) { Write-Host "   the private Azure CLI extensions folder was unreadable and has been emptied ($($env:AZURE_EXTENSION_DIR))" -ForegroundColor Yellow }
  if ($ready.ok) { Write-Host "   container app commands load (Azure CLI $cliVersion; extensions folder: $(if ($env:AZURE_EXTENSION_DIR) { $env:AZURE_EXTENSION_DIR } else { 'default' }))" -ForegroundColor DarkGray; return }
  if (-not $ready.missing) { throw "The Azure CLI cannot load its container app commands.`n$($ready.problem)" }
  Write-Host "   this Azure CLI has no built-in container app commands: installing the '$Name' extension into $($env:AZURE_EXTENSION_DIR) (download; up to a few minutes) ..." -ForegroundColor DarkGray
  $errors = @()
  foreach ($attempt in @(@('--upgrade', '--yes', '--only-show-errors'), @('--upgrade', '--yes', '--only-show-errors'), @('--upgrade', '--yes', '--allow-preview', 'false'))) {
    try { Invoke-AzCli extension add --name $Name @attempt | Out-Null; $errors = @(); break }
    catch {
      $errors += "$_"
      if ($errors.Count -eq 1) { Write-Host "   first attempt failed; removing any partial copy and trying again ..." -ForegroundColor Yellow; try { Invoke-AzCli extension remove --name $Name | Out-Null } catch { } }
    }
  }
  if (-not $errors) {
    $problem = Test-ContainerAppCommands
    if (-not $problem) { return }
    $errors = @($problem)
  }
  $extDir = if ($env:AZURE_EXTENSION_DIR) { $env:AZURE_EXTENSION_DIR } elseif ($IsWindows) { '%USERPROFILE%\.azure\cliextensions' } else { '~/.azure/cliextensions' }
  throw @"
The Azure CLI extension '$Name' could not be installed (Azure CLI $cliVersion). What az said:
$(Format-CliError ($errors[-1] -replace '^az extension add[^\n]*\n', '') 12)
Likely causes, most common first:
  1. Old Azure CLI:            winget upgrade Microsoft.AzureCLI      (then open a NEW terminal) - 2.84 needs no extension at all
  2. Broken or locked copy:    close other az / PowerShell windows, delete the folder $extDir, run the installer again
  3. Proxy / TLS inspection:   set HTTPS_PROXY, and REQUESTS_CA_BUNDLE to your company root certificate (.pem); test: az extension list-available --query "[?name=='$Name'].version | [0]"
  4. Blocked download:         allow azcliprod.blob.core.windows.net, pypi.org and files.pythonhosted.org on the firewall
  5. See the full reason:      az extension add --name $Name --upgrade --yes --debug
"@
}
Write-Host 'Checking the Azure CLI, its container app commands and your sign-in ...' -ForegroundColor DarkGray
Install-AzExtension 'containerapp'
if (-not (Test-AzCli account show)) {
  # not captured, so the browser / device-code message of az login is visible
  Write-Host 'Not signed in to Azure: a browser window (or a code to type at a web page) appears now.' -ForegroundColor Cyan
  $azLogin = @(Resolve-AzCommand); $azLoginExe = $azLogin[0]; $azLoginFirst = @($azLogin | Select-Object -Skip 1)
  & $azLoginExe @azLoginFirst login --output none
  if ($LASTEXITCODE -ne 0) { throw 'az login failed. Run "az login" yourself, then run this script again.' }
}
Invoke-AzCli account set --subscription $SubscriptionId | Out-Null
$tenantId = Invoke-AzCli account show --query tenantId -o tsv

if ($Destroy) {
  Write-Host "Deleting $rg (MCP, state storage, logs) and the app registrations. Workload resource groups are NOT deleted." -ForegroundColor Yellow
  if (Test-AzCli lock show --name $lockName --resource-group $rg) { Invoke-AzCli lock delete --name $lockName --resource-group $rg | Out-Null }
  Invoke-AzCli group delete -n $rg --yes --no-wait | Out-Null
  Write-Host @"
Removed: the lock on $rg (then the group itself, in the background) and the three app registrations.
NOT removed - they hold YOUR workloads. To remove them deliberately, per environment resource group (default name rg-$Prefix-<env>):
  az lock delete --name $lockName --resource-group rg-$Prefix-<env>        (only locked environments, e.g. prod)
  az group delete --name rg-$Prefix-<env> --yes
and the custom roles (after their resource groups are gone):
  az role definition delete --name "Azure Terraform MCP Plan ($Prefix)" --custom-role-only true
  az role definition delete --name "Azure Terraform MCP Apply ($Prefix)" --custom-role-only true
  az role definition delete --name "Azure Terraform MCP Apply protected ($Prefix)" --custom-role-only true
  az role definition delete --name "Azure Terraform MCP State seed ($Prefix)" --custom-role-only true
"@ -ForegroundColor Yellow
  foreach ($n in "$Prefix-api", "$Prefix-connector", "$Prefix-approval") {
    $id = Invoke-AzCli ad app list --display-name $n --query '[0].appId' -o tsv
    if ($id) { Invoke-AzCli ad app delete --id $id | Out-Null }
  }
  return
}
if ($InternalIngress -and -not $PrivateNetworking) { throw '-InternalIngress needs -PrivateNetworking.' }
if ($ConnectorAuth -eq 'dynamic' -and $AuthMode -ne 'jwt') { throw '-ConnectorAuth dynamic needs -AuthMode jwt (the server must validate tokens itself). Use -ConnectorAuth manual with -AuthMode easyauth.' }
foreach ($u in $redirectUris) { if ($u -notmatch '^https://[A-Za-z0-9.-]+(:\d+)?(/[A-Za-z0-9._~/-]*)?$') { throw "Redirect URI '$u' must be an exact https URL without wildcard, query or fragment." } }
if ($EnableMonitoring -and -not $AlertEmail) { throw '-EnableMonitoring needs -AlertEmail.' }
if ($MaxReplicas -lt $MinReplicas) { throw '-MaxReplicas must be >= -MinReplicas.' }

# --- environment configuration ---------------------------------------------------------------
if ($EnvironmentsFile) {
  $envConfig = Get-Content -Raw -Path $EnvironmentsFile | ConvertFrom-Json -AsHashtable
} else {
  $locations = @($AllowedLocations -split ',' | ForEach-Object { $_.Trim().ToLower() } | Where-Object { $_ })
  $envConfig = [ordered]@{}
  foreach ($e in $Environments) {
    $prodLike = $ApprovalEnvironments -contains $e
    $needsApproval = $prodLike -and $RequireSecondApprover        # two-person rule: opt-in
    $cfg = [ordered]@{
      resource_group    = "rg-$Prefix-$e"
      subscription_id   = $SubscriptionId
      allowed_locations = $locations
      policy_profile    = $(if ($prodLike -or $e -eq 'prod') { 'strict' } else { 'standard' })
      enable_apply      = [bool]$EnableApply
      enable_destroy    = [bool]$EnableDestroy
      require_approval  = [bool]$needsApproval
      allow_ephemeral   = -not $prodLike               # time-boxed deployments (removed by the reaper) never in production-like environments
      allow_self_approval = -not $needsApproval        # the requester approves their own plan - still only on the approval page, never through the agent
    }
    if ($MonthlyBudgetUsd -gt 0) { $cfg.monthly_budget_usd = $MonthlyBudgetUsd }
    $envConfig[$e] = $cfg
  }
}
if ($envConfig.Count -eq 0) { throw 'No environments configured.' }
foreach ($e in @($envConfig.Keys)) {
  if ($e -cnotmatch '^[a-z][a-z0-9]{1,11}$') { throw "Environment name '$e' must be 2-12 lowercase letters/digits, starting with a letter." }
  if (-not $envConfig[$e].resource_group) { throw "Environment '$e' needs a resource_group." }
  if (-not $envConfig[$e].Contains('subscription_id')) { $envConfig[$e].subscription_id = $SubscriptionId }
  if (-not $envConfig[$e].allowed_locations) { throw "Environment '$e' needs allowed_locations." }
}
$envJson = $envConfig | ConvertTo-Json -Depth 8 -Compress
$envB64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($envJson))   # base64: no quoting problems through az
$defaultEnv = if ($envConfig.Contains('dev')) { 'dev' } else { @($envConfig.Keys)[0] }

# --- 1. core resources -----------------------------------------------------------------------
Write-Host '1/9 Resource group, state storage, registry, identity, logs' -ForegroundColor Cyan
foreach ($ns in 'Microsoft.App', 'Microsoft.OperationalInsights', 'Microsoft.ContainerRegistry', 'Microsoft.Storage', 'Microsoft.ManagedIdentity', 'Microsoft.Insights', 'Microsoft.Network') {
  Invoke-AzCli provider register --namespace $ns | Out-Null
}
Invoke-AzCli group create -n $rg -l $Location | Out-Null
$sub6 = $SubscriptionId.Replace('-', '').Substring(0, 6).ToLower()
$sa = "st$Prefix$sub6"; if ($sa.Length -gt 24) { $sa = $sa.Substring(0, 24) }
$acr = "acr$Prefix$sub6"
if (-not (Test-AzCli storage account show -g $rg -n $sa)) {
  Invoke-AzCli storage account create -g $rg -n $sa -l $Location --sku $StateStorageSku --kind StorageV2 --min-tls-version TLS1_2 `
    --allow-blob-public-access false --allow-shared-key-access false --https-only true | Out-Null
}
$saId = Invoke-AzCli storage account show -g $rg -n $sa --query id -o tsv
# containers are created through ARM (no data-plane role or firewall opening needed for the person deploying)
foreach ($c in 'tfstate', 'plans', 'audit', 'control') {
  if (-not (Test-AzCli storage container-rm show --storage-account $sa -g $rg -n $c)) {
    Invoke-AzCli storage container-rm create --storage-account $sa -g $rg -n $c | Out-Null
  }
}
# state is precious: keep versions and soft-deleted blobs for 30 days
Invoke-AzCli storage account blob-service-properties update -g $rg --account-name $sa --enable-versioning true `
  --enable-delete-retention true --delete-retention-days 30 --enable-container-delete-retention true --container-delete-retention-days 30 | Out-Null
$lifecycle = @{ rules = @(@{ enabled = $true; name = 'expire-working-data'; type = 'Lifecycle'; definition = @{
        filters = @{ blobTypes = @('blockBlob'); prefixMatch = @('plans/plans/', 'plans/ops/', 'plans/cache/', 'plans/limits/') }
        actions = @{ baseBlob = @{ delete = @{ daysAfterModificationGreaterThan = 30 } }; version = @{ delete = @{ daysAfterCreationGreaterThan = 30 } } } } }) }
$tmpPolicy = New-TemporaryFile
Write-JsonFile $tmpPolicy.FullName $lifecycle
try { Invoke-AzCli storage account management-policy create --account-name $sa -g $rg --policy "@$($tmpPolicy.FullName)" | Out-Null }
catch { Write-Warning "Storage lifecycle policy not set (old plans and operation records will not be cleaned up automatically): $(Get-Reason $_)" }
finally { Remove-Item $tmpPolicy -ErrorAction SilentlyContinue }

if (-not (Test-AzCli acr show -g $rg -n $acr)) { Invoke-AzCli acr create -g $rg -n $acr -l $Location --sku Basic --admin-enabled false | Out-Null }
$acrId = Invoke-AzCli acr show -g $rg -n $acr --query id -o tsv

# WORM for the audit trail: records can be added, not changed or deleted, for the retention period.
try {
  Invoke-AzCli storage container immutability-policy create -g $rg --account-name $sa --container-name audit `
    --period $AuditRetentionDays --allow-protected-append-writes false | Out-Null
} catch { Write-Warning "Audit immutability policy not set: $(Get-Reason $_)" }

# Two identities: the MCP front-end can only READ Azure; only the approval/executor service can change it.
foreach ($n in $planIdentityName, $applyIdentityName) {
  if (-not (Test-AzCli identity show -g $rg -n $n)) { Invoke-AzCli identity create -g $rg -n $n -l $Location | Out-Null }
}
$planMi = @{ id = (Invoke-AzCli identity show -g $rg -n $planIdentityName --query id -o tsv)
  clientId = (Invoke-AzCli identity show -g $rg -n $planIdentityName --query clientId -o tsv)
  principalId = (Invoke-AzCli identity show -g $rg -n $planIdentityName --query principalId -o tsv) }
$applyMi = @{ id = (Invoke-AzCli identity show -g $rg -n $applyIdentityName --query id -o tsv)
  clientId = (Invoke-AzCli identity show -g $rg -n $applyIdentityName --query clientId -o tsv)
  principalId = (Invoke-AzCli identity show -g $rg -n $applyIdentityName --query principalId -o tsv) }

Invoke-AzCli monitor log-analytics workspace create -g $rg -n $law -l $Location | Out-Null   # idempotent
$lawCustomerId = Invoke-AzCli monitor log-analytics workspace show -g $rg -n $law --query customerId -o tsv
$lawResourceId = Invoke-AzCli monitor log-analytics workspace show -g $rg -n $law --query id -o tsv
$lawKey = Invoke-AzCli monitor log-analytics workspace get-shared-keys -g $rg -n $law --query primarySharedKey -o tsv

# --- 2. role assignments (least privilege) ---------------------------------------------------
Write-Host '2/9 Environments: resource groups and least-privilege role assignments' -ForegroundColor Cyan
function Grant-Role([string] $PrincipalId, [string] $Role, [string] $Scope) {
  Invoke-WithRetry -What "role $Role" -DelaySeconds $retrySeconds -Action {
    Invoke-AzCli role assignment create --assignee-object-id $PrincipalId --assignee-principal-type ServicePrincipal --role $Role --scope $Scope | Out-Null
  }
}
# ---- custom role definitions (exact JSON is also written to out/role-*.json) --------------------------------
$allSubs = @(@($envConfig.Values | ForEach-Object { $_.subscription_id }) + $SubscriptionId | Sort-Object -Unique)
$scopes = @($allSubs | ForEach-Object { "/subscriptions/$_" })
# Never grantable to the apply identity: anything under Microsoft.Authorization (role assignments, locks, policy
# assignments and exemptions), elevation, blueprints, deny settings, and deleting whole resource groups.
$neverActions = @('Microsoft.Authorization/*/Delete', 'Microsoft.Authorization/*/Write', 'Microsoft.Authorization/elevateAccess/Action',
  'Microsoft.Blueprint/blueprintAssignments/write', 'Microsoft.Blueprint/blueprintAssignments/delete', 'Microsoft.Compute/galleries/share/action',
  'Microsoft.Purview/consents/write', 'Microsoft.Purview/consents/delete', 'Microsoft.Resources/deploymentStacks/manageDenySetting/action',
  'Microsoft.Resources/subscriptions/resourceGroups/delete', 'Microsoft.KeyVault/locations/deletedVaults/purge/action')
# Additionally removed in locked (production) environments: deleting data-bearing resource types.
$protectedDeletes = @('Microsoft.KeyVault/vaults/delete', 'Microsoft.Sql/servers/delete', 'Microsoft.Sql/servers/databases/delete',
  'Microsoft.DBforPostgreSQL/flexibleServers/delete', 'Microsoft.DocumentDB/databaseAccounts/delete', 'Microsoft.Storage/storageAccounts/delete',
  'Microsoft.ContainerService/managedClusters/delete', 'Microsoft.OperationalInsights/workspaces/delete', 'Microsoft.ServiceBus/namespaces/delete',
  'Microsoft.ContainerRegistry/registries/delete')
# ARM shape (properties.permissions[...]) - exactly what is sent; no dependency on how the CLI reads a role file.
function New-RoleBody([string] $Name, [string] $Description, [object[]] $Actions, [object[]] $NotActions, [object[]] $DataActions = @(), [string[]] $AssignableScopes = $scopes) {
  $clean = { param($list) , [string[]]@($list | Where-Object { $null -ne $_ -and "$_".Trim() } | ForEach-Object { "$_".Trim() } | Select-Object -Unique) }
  $body = [ordered]@{ properties = [ordered]@{ roleName = $Name; description = $Description; type = 'CustomRole'
      permissions = @([ordered]@{ actions = (& $clean $Actions); notActions = (& $clean $NotActions); dataActions = (& $clean $DataActions); notDataActions = [string[]]@() })
      assignableScopes = [string[]]@($AssignableScopes) } }
  if ($body.properties.permissions[0].actions.Count -eq 0) { throw "Role '$Name' would have no actions - refusing to send it." }
  $body
}
$roleDefinitions = [ordered]@{
  plan = New-RoleBody "Azure Terraform MCP Plan ($Prefix)" 'Read-only: lets the MCP front-end run terraform plan / refresh. No write, delete or action permissions.' (@('*/read') + @($PlanRoleExtraActions)) @()
  apply = New-RoleBody "Azure Terraform MCP Apply ($Prefix)" 'Contributor-like for approved applies, without Microsoft.Authorization writes (roles, locks, policy) and without resource group deletion.' @('*') $neverActions
  applyProtected = New-RoleBody "Azure Terraform MCP Apply protected ($Prefix)" 'As the Apply role, and additionally cannot delete data-bearing resource types. Used for locked (production) environments.' @('*') ($neverActions + $protectedDeletes)
  # Data plane, tfstate container only: read blobs and CREATE a blob that does not exist yet (Put Blob for a new blob is
  # authorized by blobs/add/action). Without blobs/write and blobs/delete the front-end cannot overwrite, lease (lock) or
  # delete a state. Needed because terraform init creates a missing state blob; the server seeds an empty one instead.
  stateSeed = New-RoleBody "Azure Terraform MCP State seed ($Prefix)" 'Terraform state container: read blobs and create a blob that does not exist yet (the empty state of a new deployment). Cannot overwrite, lease or delete a blob.' `
    @('Microsoft.Storage/storageAccounts/blobServices/containers/read') @() `
    @('Microsoft.Storage/storageAccounts/blobServices/containers/blobs/read', 'Microsoft.Storage/storageAccounts/blobServices/containers/blobs/add/action') @("/subscriptions/$SubscriptionId")
}
function Get-StableGuid([string] $Text) {
  # the same input always gives the same id, so a re-run updates the role in place
  $md5 = [Security.Cryptography.MD5]::Create()
  try { [guid]::new($md5.ComputeHash([Text.Encoding]::UTF8.GetBytes($Text))).ToString() } finally { $md5.Dispose() }
}
New-Item -ItemType Directory -Force $outDir | Out-Null
foreach ($k in @($roleDefinitions.Keys)) {
  $def = $roleDefinitions[$k]; $roleName = $def.properties.roleName
  $file = Join-Path $outDir "role-$k.json"
  Write-JsonFile $file $def 8
  # a role with this name from an earlier run (any id) is updated in place; otherwise the id is derived from name + subscription
  $roleId = Invoke-AzCli role definition list --name $roleName --custom-role-only true --scope "/subscriptions/$SubscriptionId" --query '[0].name' -o tsv
  $isNew = -not $roleId
  if ($isNew) { $roleId = Get-StableGuid "azure-terraform-mcp|$SubscriptionId|$roleName" }
  $roleUrl = "https://management.azure.com/subscriptions/$SubscriptionId/providers/Microsoft.Authorization/roleDefinitions/${roleId}?api-version=2022-04-01"
  try {
    Invoke-WithRetry -What "role definition $roleName" -Attempts 3 -DelaySeconds $retrySeconds -Action {
      Invoke-AzCli rest --method PUT --url $roleUrl --headers 'Content-Type=application/json' --body "@$file" | Out-Null
    }
    Write-Host "   custom role '$roleName' $(if ($isNew) { 'created' } else { 'updated' }) ($roleId)" -ForegroundColor DarkGray
  } catch {
    if ($isNew) { throw "Custom role '$roleName' could not be created. The request body is in $file.`n$_" }
    Write-Warning "Could not update role '$roleName' (keeping the existing definition): $(Get-Reason $_)"
  }
}
# ---- registry + storage data plane, per container ---------------------------------------------------------
$containerScope = { param($c) "$saId/blobServices/default/containers/$c" }
Grant-Role $planMi.principalId 'AcrPull' $acrId
Grant-Role $applyMi.principalId 'AcrPull' $acrId
Grant-Role $planMi.principalId 'Storage Blob Data Reader' (& $containerScope 'tfstate')        # plans never lock or overwrite state
Grant-Role $planMi.principalId $roleDefinitions.stateSeed.properties.roleName (& $containerScope 'tfstate')   # ... but may create the empty state of a new deployment
Grant-Role $planMi.principalId 'Storage Blob Data Reader' (& $containerScope 'control')        # approvals, freeze, quotas: read-only
Grant-Role $planMi.principalId 'Storage Blob Data Contributor' (& $containerScope 'plans')
Grant-Role $planMi.principalId 'Storage Blob Data Contributor' (& $containerScope 'audit')
Grant-Role $applyMi.principalId 'Storage Blob Data Contributor' $saId
$workloadProviders = 'Microsoft.Storage', 'Microsoft.Network', 'Microsoft.KeyVault', 'Microsoft.Web', 'Microsoft.Sql', 'Microsoft.DBforPostgreSQL',
  'Microsoft.ContainerService', 'Microsoft.ContainerRegistry', 'Microsoft.Compute', 'Microsoft.DocumentDB', 'Microsoft.ServiceBus', 'Microsoft.OperationalInsights'
$registeredSubs = @{}
foreach ($e in @($envConfig.Keys)) {
  $cfg = $envConfig[$e]
  $envSub = $cfg.subscription_id
  $envLocation = @($cfg.allowed_locations)[0]
  if (-not $registeredSubs.ContainsKey($envSub)) {
    # Terraform runs with resource_provider_registrations = "none": providers are registered here, once per subscription
    foreach ($ns in $workloadProviders) { Invoke-AzCli provider register --namespace $ns --subscription $envSub | Out-Null }
    $registeredSubs[$envSub] = $true
  }
  Invoke-AzCli group create -n $cfg.resource_group -l $envLocation --subscription $envSub --tags "managedBy=azure-terraform-mcp" "environment=$e" | Out-Null
  $envScope = "/subscriptions/$envSub/resourceGroups/$($cfg.resource_group)"
  $locked = $LockEnvironments -contains $e
  Grant-Role $planMi.principalId $roleDefinitions.plan.properties.roleName $envScope
  Grant-Role $applyMi.principalId $(if ($locked) { $roleDefinitions.applyProtected.properties.roleName } else { $roleDefinitions.apply.properties.roleName }) $envScope
  if ($locked) {
    # Platform-level: nothing in this resource group can be deleted by anyone until an Owner removes the lock.
    # (Terraform changes that need to replace a resource will fail here - that is the point.)
    Invoke-AzCli lock create --name $lockName --lock-type CanNotDelete --resource-group $cfg.resource_group --subscription $envSub `
      --notes 'Azure Terraform MCP: production resources cannot be deleted through automation.' | Out-Null
  }
  if ($EnableDenyDeletePolicy) {
    $policyFile = Join-Path $outDir 'policy-deny-delete-protected.json'
    Write-JsonFile $policyFile @{ if = @{ field = 'tags[protected]'; equals = 'true' }; then = @{ effect = 'denyAction'; details = @{ actionNames = @('delete') } } }
    try {
      Invoke-AzCli policy definition create --name 'tfmcp-deny-delete-protected' --display-name 'Deny deletion of resources tagged protected=true' `
        --mode Indexed --rules "@$policyFile" --subscription $envSub | Out-Null
      Invoke-AzCli policy assignment create --name "tfmcp-deny-delete-$e" --policy 'tfmcp-deny-delete-protected' --scope $envScope --subscription $envSub | Out-Null
    } catch { Write-Warning "Deny-delete policy not assigned for '$e': $(Get-Reason $_)" }
  }
  Write-Host ("   {0,-6} -> {1} (subscription {2}) apply={3} destroy={4} approval={5} policy={6}" -f $e, $cfg.resource_group, $envSub,
      [bool]$cfg.enable_apply, [bool]$cfg.enable_destroy, $(if ($cfg.require_approval) { 'second person (two-person rule)' } else { 'requester, one click on the approval page' }),
      $(if ($cfg.policy_profile) { $cfg.policy_profile } else { 'standard' }))
  if ($locked) { Write-Host "          resource group locked (CanNotDelete) + protected apply role" -ForegroundColor DarkGray }
}

# --- 3. Entra ID -----------------------------------------------------------------------------
Write-Host '3/9 Entra app registrations (API + Copilot Studio connector client)' -ForegroundColor Cyan
$apiName = "$Prefix-api"; $cliName = "$Prefix-connector"
$azureCliClientId = '04b07795-8ddb-461a-bbee-02f9e1bf7b46'
$graph = 'https://graph.microsoft.com/v1.0'
$graphDelay = [Math]::Min($retrySeconds, 15)
function Invoke-Transient([scriptblock] $Action, [string] $What, [int] $Attempts = 9) {
  # Entra ID and ARM are eventually consistent: an object created a second ago may not be readable yet, and writes can be
  # throttled. Those errors are retried with a growing pause (about 2 minutes in total); every other error stops at once.
  for ($attempt = 1; ; $attempt++) {
    try { return (& $Action) }
    catch {
      $transient = "$_" -match '(?i)not ?found|cannot be found|does not exist|ResourceNotFound|PrincipalNotFound|No service principal|does not reference|not yet|replicat|\b(404|409|429|500|502|503|504)\b|Too Many Requests|Conflict|Concurrency|temporar|timed? ?out|ServiceUnavailable|try again|connection (was )?(reset|aborted)'
      if (-not $transient -or $attempt -ge $Attempts) { throw }
      Write-Host "   waiting for Entra ID / Azure ($What, attempt $attempt of $Attempts): $(Get-Reason $_)" -ForegroundColor DarkGray
      Start-Sleep -Seconds ([Math]::Min($graphDelay * $attempt, 30))
    }
  }
}
function Invoke-Graph([string] $Method, [string] $Path, $Body, [string] $What) {
  # one Microsoft Graph call through az rest; returns the parsed answer (or $null)
  Invoke-Transient -What $What -Action {
    if ($null -ne $Body) {
      $tmp = New-TemporaryFile
      Write-JsonFile $tmp.FullName $Body 8
      try { $text = Invoke-AzCli rest --method $Method --uri "$graph/$Path" --headers 'Content-Type=application/json' --body "@$($tmp.FullName)" }
      finally { Remove-Item $tmp -ErrorAction SilentlyContinue }
    } else { $text = Invoke-AzCli rest --method $Method --uri "$graph/$Path" -o json }
    if ($text) { try { $text | ConvertFrom-Json } catch { $null } }
  }
}
function Get-OrCreateApp([string] $DisplayName, [string[]] $CreateArgs) {
  # returns @{ appId; objectId }. A new app registration is read back with retries until Entra ID has replicated it.
  $appId = Invoke-AzCli ad app list --display-name $DisplayName --query '[0].appId' -o tsv
  if (-not $appId) { $appId = Invoke-Transient -What "create app $DisplayName" -Action { Invoke-AzCli ad app create --display-name $DisplayName --sign-in-audience AzureADMyOrg @CreateArgs --query appId -o tsv } }
  $objectId = Invoke-Transient -What "app registration $DisplayName" -Action { Invoke-AzCli ad app show --id $appId --query id -o tsv }
  @{ appId = $appId; objectId = $objectId }
}
function Confirm-ServicePrincipal([string] $AppId) {
  Invoke-Transient -What "service principal of $AppId" -Action {
    if (-not (Test-AzCli ad sp show --id $AppId)) { Invoke-AzCli ad sp create --id $AppId | Out-Null }
    Invoke-AzCli ad sp show --id $AppId --query id -o tsv
  }
}
function Get-AppRoles([string] $AppId, [string[]] $Names) {
  # keep existing role ids stable across re-runs
  $roles = @()
  foreach ($n in $Names) {
    $id = Invoke-AzCli ad app show --id $AppId --query "appRoles[?value=='$n'].id | [0]" -o tsv
    if (-not $id) { $id = [guid]::NewGuid().ToString() }
    $roles += @{ id = $id; value = $n; displayName = "Azure Terraform MCP $n"; description = "Azure Terraform MCP role: $n"
      isEnabled = $true; allowedMemberTypes = @('User') }
  }
  , $roles
}
function Grant-AppRole([string] $ResourceAppId, [string] $GroupId, [string] $RoleId) {
  # group -> app role on the application's service principal. Existing assignments are detected; a real failure is shown.
  if (-not $GroupId) { return }
  $sp = Confirm-ServicePrincipal $ResourceAppId
  try {
    $have = @((Invoke-Graph GET "servicePrincipals/$sp/appRoleAssignedTo" $null 'reading app role assignments').value | Where-Object { $_.principalId -eq $GroupId -and $_.appRoleId -eq $RoleId })
    if ($have) { return }
    Invoke-Graph POST "servicePrincipals/$sp/appRoleAssignedTo" @{ principalId = $GroupId; resourceId = $sp; appRoleId = $RoleId } 'app role assignment' | Out-Null
  } catch {
    if ("$_" -match '(?i)already exist') { return }
    Write-Warning "App role $RoleId was NOT assigned to group $GroupId on $ResourceAppId - members of that group have no access until it is. Assign it in Entra ID > Enterprise applications > (the app) > Users and groups, or re-run. Reason: $(Get-Reason $_)"
  }
}
function Get-StoredApi([string] $ObjectId) {
  $app = Invoke-Graph GET "applications/${ObjectId}?`$select=id,api" $null 'reading the app registration'
  if ($app -and $app.api) { $app.api } else { $null }
}
function Set-AppRegistration([string] $ObjectId, [hashtable] $Body, [string] $What) {
  # Phase 1 of 2. Graph checks api.preAuthorizedApplications against the scopes ALREADY stored on the app, so a new scope
  # and a pre-authorization that points to it can never go in the same request. This call sends scopes, roles and URIs
  # and keeps whatever pre-authorizations are stored (the whole "api" object is always sent: Graph replaces it as one).
  $stored = Get-StoredApi $ObjectId
  $newScopeIds = @($Body.api.oauth2PermissionScopes | ForEach-Object { $_.id })
  $keep = @()
  if ($stored) {
    $keep = @($stored.preAuthorizedApplications | Where-Object { $_ } | ForEach-Object {
        $ids = @($_.delegatedPermissionIds | Where-Object { $newScopeIds -contains $_ })
        if ($ids) { @{ appId = $_.appId; delegatedPermissionIds = $ids } } })
  }
  $Body.api.preAuthorizedApplications = $keep
  Invoke-Graph PATCH "applications/$ObjectId" $Body $What | Out-Null
}
function Set-PreAuthorizedClients([string] $ObjectId, [hashtable] $Api, [string] $ScopeId, [string[]] $ClientIds, [string] $What) {
  # Phase 2 of 2: wait until the scope is stored and visible, then set exactly these pre-authorized client apps.
  Invoke-Transient -What "$What (scope not visible yet)" -Action {
    $stored = Get-StoredApi $ObjectId
    if (-not ($stored -and (@($stored.oauth2PermissionScopes | ForEach-Object { $_.id }) -contains $ScopeId))) { throw "scope $ScopeId not found yet on application $ObjectId (Entra ID replication)" }
  }
  $Api.preAuthorizedApplications = @($ClientIds | Where-Object { $_ } | ForEach-Object { @{ appId = $_; delegatedPermissionIds = @($ScopeId) } })
  Invoke-Graph PATCH "applications/$ObjectId" @{ api = $Api } $What | Out-Null
}

$apiApp = Get-OrCreateApp $apiName @()
$apiId = $apiApp.appId; $apiObj = $apiApp.objectId
$scopeId = Invoke-AzCli ad app show --id $apiId --query "api.oauth2PermissionScopes[?value=='access_as_user'].id | [0]" -o tsv
if (-not $scopeId) { $scopeId = [guid]::NewGuid().ToString() }
$apiRoles = Get-AppRoles $apiId @('viewer', 'requester', 'admin')
$apiApiBlock = @{
  requestedAccessTokenVersion = 2
  oauth2PermissionScopes      = @(@{ id = $scopeId; value = 'access_as_user'; type = 'User'; isEnabled = $true
      adminConsentDisplayName = 'Use Azure Terraform MCP'; adminConsentDescription = 'Call the Azure Terraform MCP server as the signed-in user'
      userConsentDisplayName = 'Use Azure Terraform MCP'; userConsentDescription = 'Call the Azure Terraform MCP server on your behalf' })
}
Set-AppRegistration $apiObj @{ appRoles = $apiRoles; identifierUris = @("api://$apiId"); api = $apiApiBlock.Clone() } 'API app: scope, roles, identifier URI'
Confirm-ServicePrincipal $apiId | Out-Null
Grant-AppRole $apiId $ViewerGroupId ($apiRoles | Where-Object { $_.value -eq 'viewer' }).id
Grant-AppRole $apiId $RequesterGroupId ($apiRoles | Where-Object { $_.value -eq 'requester' }).id
Grant-AppRole $apiId $AdminGroupId ($apiRoles | Where-Object { $_.value -eq 'admin' }).id
if (-not ($ViewerGroupId -or $RequesterGroupId -or $AdminGroupId)) {
  Write-Warning 'No -RequesterGroupId / -ViewerGroupId / -AdminGroupId given: nobody has a role yet, so every tool call will be refused. Assign the app roles (viewer, requester, admin) of the API app in Entra ID > Enterprise applications, or re-run with the group parameters.'
}

# The approval page is a DIFFERENT application: its own audience, its own client id, its own scope. A token issued
# for the MCP connector is useless here, and the other way round.
# The page signs in with this app's own client id and asks for this app's own scope ("token for itself"). The app
# is NOT listed as its own pre-authorized client (Graph may refuse that, and Entra ID normally needs no consent
# grant for this case). The scope must be requested in GUID form (<appId>/approve) - the server does that.
# NOT verified against a live tenant: if a consent prompt appears, the user or an administrator accepts it once.
$apprName = "$Prefix-approval"
$apprApp = Get-OrCreateApp $apprName @()
$apprId = $apprApp.appId; $apprObj = $apprApp.objectId
$apprScopeId = Invoke-AzCli ad app show --id $apprId --query "api.oauth2PermissionScopes[?value=='approve'].id | [0]" -o tsv
if (-not $apprScopeId) { $apprScopeId = [guid]::NewGuid().ToString() }
$apprRoles = Get-AppRoles $apprId @('approver', 'admin')
function Set-ApprovalApp([string[]] $RedirectUris) {
  $body = @{
    appRoles = $apprRoles
    identifierUris = @("api://$apprId")
    # The page redeems the authorization code in the browser (PKCE). Entra ID only allows that for a redirect URI of
    # type "single-page application" (otherwise AADSTS9002326) - so: spa, and never "web" (emptied on every run, also
    # on an existing registration; no implicit grant either).
    spa = @{ redirectUris = [string[]]@($RedirectUris | Where-Object { $_ }) }
    web = @{ redirectUris = [string[]]@(); implicitGrantSettings = @{ enableAccessTokenIssuance = $false; enableIdTokenIssuance = $false } }
    optionalClaims = @{ accessToken = @(@{ name = 'auth_time'; essential = $false }) }     # lets the server check sign-in freshness
    api = @{
      requestedAccessTokenVersion = 2
      oauth2PermissionScopes = @(@{ id = $apprScopeId; value = 'approve'; type = 'User'; isEnabled = $true
          adminConsentDisplayName = 'Approve infrastructure changes'; adminConsentDescription = 'Approve or reject Azure Terraform MCP plans as the signed-in user'
          userConsentDisplayName = 'Approve infrastructure changes'; userConsentDescription = 'Approve or reject plans on your behalf' })
    }
  }
  Set-AppRegistration $apprObj $body 'approval app: scope, roles, redirect URI'
}
Set-ApprovalApp @()
Confirm-ServicePrincipal $apprId | Out-Null
Grant-AppRole $apprId $ApproverGroupId ($apprRoles | Where-Object { $_.value -eq 'approver' }).id
Grant-AppRole $apprId $AdminGroupId ($apprRoles | Where-Object { $_.value -eq 'admin' }).id
$twoPersonEnvs = @($envConfig.Keys | Where-Object { $envConfig[$_].require_approval })
if ($twoPersonEnvs -and -not $ApproverGroupId) { Write-Warning "No -ApproverGroupId: nobody can approve in the two-person environment(s) $($twoPersonEnvs -join ', ') until the `"approver`" app role of the approval app is assigned." }

New-Item -ItemType Directory -Force $outDir | Out-Null
$secretFile = Join-Path $outDir 'connector-client-secret.txt'
# confidential client: its redirect URI is of type "web" (the Power Platform / Copilot Studio connector redirect)
$cliApp = Get-OrCreateApp $cliName @('--web-redirect-uris', 'https://global.consent.azure-apim.net/redirect')
$cliId = $cliApp.appId
# ---- connector client secret (v2.3.8) --------------------------------------------------------------------------
# The file in out/ is only a COPY of a secret that lives in Entra ID. The copy goes stale when anything else replaces
# the secrets of the app (a run from another folder, the Entra portal, an expired secret) - and then every sign-in
# from Copilot Studio fails at the token exchange with AADSTS7000215. So the copy is never trusted: every run asks
# Entra ID whether it accepts it, and replaces it when it does not.
Confirm-ServicePrincipal $cliId | Out-Null      # a client-credentials request needs the service principal
function Test-EntraClientSecret([string] $ClientId, [string] $Secret) {
  # Asks Entra ID directly (not through az) whether it accepts this client secret: a client-credentials request for
  # Microsoft Graph; the token is thrown away. Returns @{ state; code; detail } with state
  #   ok        Entra ID issued a token,
  #   rejected  ONLY AADSTS7000215 (not a secret of this app) or AADSTS7000222 (expired),
  #   unknown   no answer (network, proxy) or any other answer - never a reason to replace the secret.
  # The secret is sent in the request body only; it is never printed. AZTFMCP_LOGIN_ENDPOINT: tests (ci/fake-entra.py).
  $base = if ($env:AZTFMCP_LOGIN_ENDPOINT) { $env:AZTFMCP_LOGIN_ENDPOINT.TrimEnd('/') } else { 'https://login.microsoftonline.com' }
  try {
    $r = Invoke-WebRequest "$base/$tenantId/oauth2/v2.0/token" -Method Post -ContentType 'application/x-www-form-urlencoded' -SkipHttpErrorCheck -TimeoutSec 30 `
      -Body @{ grant_type = 'client_credentials'; client_id = $ClientId; client_secret = $Secret; scope = 'https://graph.microsoft.com/.default' }
  } catch { return @{ state = 'unknown'; code = ''; detail = "no answer from $base ($((("$($_.Exception.Message)" -split "`n")[0]).Replace($Secret, '***')))" } }
  $json = try { "$($r.Content)" | ConvertFrom-Json } catch { $null }
  if ([int]$r.StatusCode -eq 200 -and $json.access_token) { return @{ state = 'ok'; code = ''; detail = '' } }
  $text = "$($json.error_description)".Replace($Secret, '***')
  $code = if ($text -match 'AADSTS\d{4,7}') { $Matches[0] } else { '' }
  $detail = if ($text) { (($text -split "`r?`n")[0] -replace '\s*Trace ID:.*$', '') } else { "HTTP $([int]$r.StatusCode)" }
  @{ state = $(if ($code -in 'AADSTS7000215', 'AADSTS7000222') { 'rejected' } else { 'unknown' }); code = $code; detail = $detail }
}
function Get-ConnectorCredentials {
  # the 'copilot-studio' secrets on the connector app: keyId, hint (first three characters), endDateTime - Entra ID
  # never returns a secret value. @() when the list cannot be read.
  try { @(Invoke-AzCli ad app credential list --id $cliId -o json | ConvertFrom-Json | Where-Object { $_.displayName -eq 'copilot-studio' }) } catch { @() }
}
function Select-CurrentCredential([object[]] $Credentials, [string] $Secret) {
  # the entries that can be the stored secret (Entra ID shows the first three characters of every secret as "hint")
  @($Credentials | Where-Object { $_.hint -and $Secret.StartsWith("$($_.hint)", [StringComparison]::Ordinal) })
}
function Remove-OldConnectorSecrets {
  # Removes every OTHER 'copilot-studio' secret of the connector app. Called only when nothing uses them any more:
  # in dynamic mode after the front-end has received the current secret, in manual mode only with -RotateConnectorSecret.
  # Nothing is removed when the current secret cannot be told apart (list not readable, not replicated yet).
  $current = "$(Get-Content -Raw -Path $secretFile)".Trim()
  $all = @(Get-ConnectorCredentials)
  $keep = @(Select-CurrentCredential $all $current)
  $current = $null
  if (-not $keep) { return }
  $removed = 0
  foreach ($old in @($all | Where-Object { $_.keyId -notin @($keep | ForEach-Object { $_.keyId }) })) {
    try { Invoke-AzCli ad app credential delete --id $cliId --key-id $old.keyId | Out-Null; $removed++ }
    catch { Write-Warning "An older connector client secret (key id $($old.keyId)) could not be removed from the connector app: $(Get-Reason $_)" }
  }
  if ($removed) { Write-Host "   removed $removed older connector client secret(s) from the connector app (nothing uses them any more)" -ForegroundColor DarkGray }
}
$secretWhy = ''                    # why a new secret is created ('' = the stored one is kept)
$connectorSecretIsNew = $false
$connectorSecretAccepted = $false  # Entra ID accepted the secret in out/ during THIS run
if ($RotateConnectorSecret) { $secretWhy = '-RotateConnectorSecret' }
elseif (-not (Test-Path $secretFile) -or -not "$(Get-Content -Raw -Path $secretFile)".Trim()) { $secretWhy = 'no secret is stored in out/ yet' }
else {
  $stored = "$(Get-Content -Raw -Path $secretFile)".Trim()
  $check = Test-EntraClientSecret $cliId $stored
  if ($check.state -eq 'rejected') {
    $secretWhy = "rejected by Entra ID ($($check.code))"
    Write-Host "   The stored connector client secret was rejected by Entra ID ($($check.code)); a new one is created." -ForegroundColor Yellow
  } elseif ($check.state -eq 'unknown') {
    Write-Warning "The connector client secret could not be checked against Entra ID ($($check.detail)). It is kept as it is. If Copilot Studio cannot sign in (AADSTS7000215), run the installer again."
  } else {
    $connectorSecretAccepted = $true
    $ends = @(Select-CurrentCredential (Get-ConnectorCredentials) $stored | ForEach-Object { try { [datetime]$_.endDateTime } catch { } } | Sort-Object)
    if ($ends -and $ends[-1].ToUniversalTime() -lt (Get-Date).ToUniversalTime().AddDays(30)) {
      $secretWhy = "it expires on $($ends[-1].ToUniversalTime().ToString('yyyy-MM-dd'))"
      $connectorSecretAccepted = $false
      Write-Host "   The stored connector client secret expires on $($ends[-1].ToUniversalTime().ToString('yyyy-MM-dd')) (less than 30 days); a new one is created." -ForegroundColor Yellow
    } else {
      Write-Host "   connector client secret: checked against Entra ID - accepted$(if ($ends) { " (valid until $($ends[-1].ToUniversalTime().ToString('yyyy-MM-dd')))" }); kept" -ForegroundColor DarkGray
    }
  }
  $stored = $null
}
if ($secretWhy) {
  # --append: the secrets that exist stay valid. A plain "credential reset" deletes ALL other secrets of the app, also
  # the one the running server (or a manually configured connector) still uses. That is also why a retry is harmless:
  # every successful call adds one secret, the value of the last call is the one that is stored, and the others are
  # removed below once nothing uses them. Written straight to a git-ignored file; never echoed, never placed in the
  # swagger or in app settings.
  $newSecret = "$(Invoke-Transient -What 'connector client secret' -Action { Invoke-AzCli ad app credential reset --id $cliId --append --display-name 'copilot-studio' --years 1 --query password -o tsv })".Trim()
  if (-not $newSecret) { throw 'Entra ID returned no client secret for the connector app (az ad app credential reset printed nothing).' }
  Set-Content -Path $secretFile -Value $newSecret -NoNewline
  $connectorSecretIsNew = $true
  # A new secret is not known to every Entra ID server at once: asked again for up to about two minutes.
  $check = $null
  for ($attempt = 1; $attempt -le 9; $attempt++) {
    $check = Test-EntraClientSecret $cliId $newSecret
    if ($check.state -eq 'ok' -or ($check.state -eq 'unknown' -and -not $check.code) -or $attempt -eq 9) { break }
    Write-Host "   waiting for Entra ID to accept the new connector client secret (attempt $attempt of 9): $($check.code)" -ForegroundColor DarkGray
    Start-Sleep -Seconds ([Math]::Min($graphDelay * $attempt, 20))
  }
  $newSecret = $null
  $connectorSecretAccepted = $check.state -eq 'ok'
  if ($connectorSecretAccepted) {
    Write-Host "   new connector client secret ($secretWhy) written to out/connector-client-secret.txt (valid 1 year) and accepted by Entra ID" -ForegroundColor Green
  } else {
    Write-Host "   new connector client secret ($secretWhy) written to out/connector-client-secret.txt (valid 1 year)" -ForegroundColor DarkGray
    Write-Warning "Entra ID has not confirmed the new connector client secret yet ($($check.detail)). The deployment continues; if Copilot Studio cannot sign in a few minutes from now (AADSTS7000215), run the installer again."
  }
  if ($ConnectorAuth -ne 'dynamic') {
    Write-Host '   manual connector mode: paste the new secret into the connector (Copilot Studio > the tool > Edit > Security > Client secret).' -ForegroundColor Yellow
    if ($RotateConnectorSecret) { Remove-OldConnectorSecrets }
  }
}
# Signing key of the OAuth facade (dynamic mode): protects the "state" value that carries the client's redirect URI
# through the Entra sign-in. Generated once, kept in the git-ignored out/ folder, handed to the app only as a
# Container Apps secret. Losing or rotating it only means that sign-ins in progress (10 minutes) must be restarted.
$facadeKeyFile = Join-Path $outDir 'facade-state-key.txt'
if ($RotateFacadeKey -or $RotateConnectorSecret -or -not (Test-Path $facadeKeyFile) -or "$(Get-Content -Raw -Path $facadeKeyFile)".Trim().Length -lt 32) {
  $keyBytes = [byte[]]::new(32)
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($keyBytes) } finally { $rng.Dispose() }
  Set-Content -Path $facadeKeyFile -Value (-join ($keyBytes | ForEach-Object { $_.ToString('x2') })) -NoNewline
  $keyBytes = $null
  Write-Host '   new signing key for the OAuth facade written to out/facade-state-key.txt' -ForegroundColor DarkGray
}
# Redirect URIs of the connector app in Entra ID (type "web"):
#  - https://global.consent.azure-apim.net/redirect (+ -ExtraRedirectUris): used by the MANUAL connector mode, where
#    Copilot Studio talks to Entra directly;
#  - https://<front-end>/oauth/callback: used by the DYNAMIC mode. The server's OAuth facade always sends Entra back to
#    its own callback, so the per-connector redirect URIs of Copilot Studio never have to be registered in Entra.
function Set-ConnectorRedirects([string] $FrontEndFqdn) {
  $all = @($redirectUris)
  if ($FrontEndFqdn) { $all += "https://$FrontEndFqdn/oauth/callback" }
  Invoke-Transient -What 'connector redirect URIs' -Action { Invoke-AzCli ad app update --id $cliId --web-redirect-uris @all | Out-Null }
}
$frontEndFqdn = ''
if ($ConnectorAuth -eq 'dynamic' -and (Test-AzCli containerapp show -g $rg -n $app)) {
  # re-run / upgrade: the address is known, the callback is registered right away (it is registered again after stage 6
  # on a first installation, when the address exists)
  $frontEndFqdn = "$(Invoke-AzCli containerapp show -g $rg -n $app --query properties.configuration.ingress.fqdn -o tsv)".Trim()
}
Set-ConnectorRedirects $frontEndFqdn
# The connector app is pre-authorized for the scope on the API app: its users get a token without a consent prompt and
# without tenant-wide admin consent. The Azure CLI is pre-authorized ONLY with -AllowAzureCliClient (smoke test);
# without the switch it is removed again, and the server refuses its tokens anyway (ALLOWED_CLIENT_IDS).
$preAuthorized = @($cliId); if ($AllowAzureCliClient) { $preAuthorized += $azureCliClientId }
Set-PreAuthorizedClients $apiObj $apiApiBlock.Clone() $scopeId $preAuthorized 'API app: pre-authorized clients'
Write-Host "   pre-authorized on the API app: connector$(if ($AllowAzureCliClient) { ' + Azure CLI (-AllowAzureCliClient)' })" -ForegroundColor DarkGray
# Tenant-wide (admin) consent for the connector app, so that no user ever sees a consent prompt or "Need admin approval"
# (AADSTS65001) when Copilot Studio signs them in:
#   - access_as_user on the MCP API (also covered by the pre-authorization above),
#   - offline_access / openid / profile on Microsoft Graph: the sign-in asks for offline_access to get a REFRESH token.
#     Pre-authorization does not cover it, and tenants that switched user consent off would stop every user here.
# The permissions are also listed on the app (API permissions), so "Grant admin consent" in the portal does the same.
$graphAppId = '00000003-0000-0000-c000-000000000000'      # Microsoft Graph (same id in every tenant)
$consentProblems = @()
try { Invoke-Transient -What 'connector API permission' -Action { Invoke-AzCli ad app permission add --id $cliId --api $apiId --api-permissions "$scopeId=Scope" | Out-Null } }
catch { $consentProblems += "listing the API permission: $(Get-Reason $_)" }
# well-known ids of the delegated Microsoft Graph permissions offline_access and openid
try { Invoke-Transient -What 'connector sign-in permissions' -Action { Invoke-AzCli ad app permission add --id $cliId --api $graphAppId --api-permissions '7427e0e9-2fba-42fe-b0c0-848c9e6a8182=Scope' '37f7f235-527c-4136-accd-4a02d197296e=Scope' | Out-Null } }
catch { $consentProblems += "listing offline_access/openid: $(Get-Reason $_)" }
foreach ($grant in @(@{ api = $apiId; scopes = @('access_as_user'); what = 'MCP API scope' }, @{ api = $graphAppId; scopes = @('offline_access', 'openid', 'profile'); what = 'sign-in and refresh token' })) {
  $grantScopes = $grant.scopes; $grantApi = $grant.api
  try { Invoke-WithRetry -What "admin consent ($($grant.what))" -Attempts 3 -DelaySeconds $retrySeconds -Action { Invoke-AzCli ad app permission grant --id $cliId --api $grantApi --scope @grantScopes | Out-Null } }
  catch { $consentProblems += "$($grant.what): $(Get-Reason $_)" }
}
# read it back: only what Entra ID really stores counts
$consented = @()
for ($try = 1; $try -le 3; $try++) {
  try {
    $consented = @(Invoke-AzCli ad app permission list-grants --id $cliId -o json | ConvertFrom-Json | Where-Object { $_.consentType -eq 'AllPrincipals' } |
        ForEach-Object { "$($_.scope)".Trim() -split '\s+' } | Where-Object { $_ })
  } catch { $consented = @() }
  if ($consented -contains 'access_as_user' -and $consented -contains 'offline_access') { break }
  if ($try -lt 3) { Start-Sleep -Seconds ([Math]::Min($retrySeconds, 10)) }
}
if ($consented -contains 'access_as_user' -and $consented -contains 'offline_access') {
  Write-Host "   tenant-wide consent for the connector app is recorded (read back from Entra ID): $(($consented | Sort-Object -Unique) -join ', ')" -ForegroundColor DarkGray
} else {
  Write-Warning @"
Tenant-wide consent for the connector app '$cliName' could NOT be confirmed (found: $(if ($consented) { $consented -join ', ' } else { 'none' })).
  What users may see when they connect in Copilot Studio: a consent prompt, or "Need admin approval" / AADSTS65001 if your tenant does not let users consent.
  Fix (Global Administrator, Privileged Role Administrator or Cloud Application Administrator): Entra ID > App registrations > $cliName > API permissions > Grant admin consent.
  $(if ($consentProblems) { "Details: $($consentProblems -join ' | ')" })
"@
}

# --- 4. image --------------------------------------------------------------------------------
Write-Host '4/9 Building the server image in ACR (no local Docker needed)' -ForegroundColor Cyan
$tag = Get-Date -Format 'yyyyMMddHHmmss'
$image = "$acr.azurecr.io/azure-terraform-mcp:$tag"
Invoke-AzCli acr build -r $acr -g $rg -t "azure-terraform-mcp:$tag" -t 'azure-terraform-mcp:latest' (Join-Path $PSScriptRoot 'server') --no-logs | Out-Null

# --- 5. network (optional) + Container Apps environment --------------------------------------
Write-Host '5/9 Container Apps environment' -ForegroundColor Cyan
$envExists = Test-AzCli containerapp env show -g $rg -n $envName
$envArgs = @('--logs-workspace-id', $lawCustomerId, '--logs-workspace-key', $lawKey)
if ($PrivateNetworking) {
  $vnet = "vnet-$Prefix"
  if (-not (Test-AzCli network vnet show -g $rg -n $vnet)) {
    Invoke-AzCli network vnet create -g $rg -n $vnet -l $Location --address-prefixes $VnetAddressSpace | Out-Null
  }
  if (-not (Test-AzCli network vnet subnet show -g $rg --vnet-name $vnet -n 'snet-containerapps')) {
    Invoke-AzCli network vnet subnet create -g $rg --vnet-name $vnet -n 'snet-containerapps' --address-prefixes $ContainerAppsSubnet --delegations 'Microsoft.App/environments' | Out-Null
  }
  if (-not (Test-AzCli network vnet subnet show -g $rg --vnet-name $vnet -n 'snet-private-endpoints')) {
    Invoke-AzCli network vnet subnet create -g $rg --vnet-name $vnet -n 'snet-private-endpoints' --address-prefixes $PrivateEndpointSubnet | Out-Null
  }
  $caSubnetId = Invoke-AzCli network vnet subnet show -g $rg --vnet-name $vnet -n 'snet-containerapps' --query id -o tsv
  if ($envExists) {
    $currentSubnet = Invoke-AzCli containerapp env show -g $rg -n $envName --query properties.vnetConfiguration.infrastructureSubnetId -o tsv
    if (-not $currentSubnet) { throw "The Container Apps environment $envName already exists WITHOUT a virtual network and cannot be moved into one. Deploy with a new -Prefix, or delete $envName first." }
  }
  $envArgs += @('--enable-workload-profiles', 'true', '--infrastructure-subnet-resource-id', $caSubnetId)
  if ($InternalIngress) { $envArgs += @('--internal-only', 'true') }
}
if (-not $envExists) { Invoke-AzCli containerapp env create -g $rg -n $envName -l $Location @envArgs | Out-Null }

if ($PrivateNetworking) {
  Write-Host '     private endpoint + private DNS for the state storage account; public access off' -ForegroundColor Cyan
  $zone = 'privatelink.blob.core.windows.net'
  if (-not (Test-AzCli network private-dns zone show -g $rg -n $zone)) { Invoke-AzCli network private-dns zone create -g $rg -n $zone | Out-Null }
  if (-not (Test-AzCli network private-dns link vnet show -g $rg -z $zone -n "link-$vnet")) {
    Invoke-AzCli network private-dns link vnet create -g $rg -z $zone -n "link-$vnet" -v $vnet -e false | Out-Null
  }
  if (-not (Test-AzCli network private-endpoint show -g $rg -n "pe-$sa")) {
    Invoke-AzCli network private-endpoint create -g $rg -n "pe-$sa" -l $Location --vnet-name $vnet --subnet 'snet-private-endpoints' `
      --private-connection-resource-id $saId --group-id blob --connection-name 'blob' | Out-Null
    Invoke-AzCli network private-endpoint dns-zone-group create -g $rg --endpoint-name "pe-$sa" -n 'default' --private-dns-zone $zone --zone-name 'blob' | Out-Null
  }
  Invoke-AzCli storage account update -g $rg -n $sa --public-network-access Disabled --default-action Deny | Out-Null
}

# --- 6. the server ---------------------------------------------------------------------------
Write-Host '6/9 Container Apps: approval/executor service (write identity) and MCP front-end (read-only identity)' -ForegroundColor Cyan
$ingress = if ($InternalIngress) { 'internal' } else { 'external' }
$allowedClients = @($cliId); if ($AllowAzureCliClient) { $allowedClients += '04b07795-8ddb-461a-bbee-02f9e1bf7b46' }
$commonVars = @(
  "SUBSCRIPTION_ID=$SubscriptionId", "TENANT_ID=$tenantId", "STATE_SA=$sa", "ENVIRONMENTS_B64=$envB64", "DEFAULT_ENVIRONMENT=$defaultEnv",
  "AUTH_MODE=$AuthMode", "API_AUDIENCES=$apiId,api://$apiId", "ALLOWED_CLIENT_IDS=$($allowedClients -join ',')", 'REQUIRED_SCOPE=access_as_user',
  "APPROVAL_AUDIENCES=$apprId,api://$apprId", "APPROVAL_CLIENT_IDS=$apprId", 'APPROVAL_SCOPE=approve',
  'TOKEN_BROKER=auto', 'SHUTDOWN_GRACE_SECONDS=540'
)
if ($ApprovalRequireAmr) { $commonVars += "APPROVAL_REQUIRE_AMR=$ApprovalRequireAmr" }
# What Azure answers while the AcrPull role of a new identity is not active yet (the image cannot be pulled), or while the
# environment / identity is still being set up. Only these are retried; a container that does not start, a quota or a
# refused setting is reported at once.
$pullNotReady = '(?i)UNAUTHORIZED|authentication required|DENIED|pull|registry|AcrPull|ManagedIdentity|identity.{0,40}(not found|does not exist)|not ?ready|still (being )?provision|In ?Progress|Conflict|timed? ?out|temporar|try again'
function Deploy-ContainerApp([string] $Name, [hashtable] $Identity, [string[]] $EnvVars, [int] $Min, [int] $Max, [string] $WebhookSecret, [string] $ConnectorSecret, [string] $FacadeKey) {
  $vars = $EnvVars + "AZURE_CLIENT_ID=$($Identity.clientId)"
  $secretValues = @()
  if ($WebhookSecret) {
    # the webhook URL is a credential: stored as a Container Apps secret, referenced from the environment
    $secretValues += "notify-webhook=$WebhookSecret"
    $vars += 'NOTIFY_WEBHOOK_URL=secretref:notify-webhook'
  }
  if ($ConnectorSecret) {
    # used only by the /token proxy of the OAuth facade; a Container Apps secret, never a plain environment value
    $secretValues += "connector-secret=$ConnectorSecret"
    $vars += 'CONNECTOR_CLIENT_SECRET=secretref:connector-secret'
  }
  if ($FacadeKey) {
    # signs the OAuth facade's state value; a Container Apps secret, never a plain environment value
    $secretValues += "facade-state-key=$FacadeKey"
    $vars += 'FACADE_STATE_KEY=secretref:facade-state-key'
  }
  $secretArgs = if ($secretValues) { @('--secrets') + $secretValues } else { @() }
  if (-not (Test-AzCli containerapp show -g $rg -n $Name)) {
    Invoke-WithRetry -What 'AcrPull role propagation' -DelaySeconds $retrySeconds -RetryOn $pullNotReady -Action {
      Invoke-AzCli containerapp create -g $rg -n $Name --environment $envName --image $image --target-port 8080 --ingress $ingress --transport http `
        --min-replicas $Min --max-replicas $Max --cpu 1 --memory 2Gi --user-assigned $Identity.id `
        --registry-server "$acr.azurecr.io" --registry-identity $Identity.id @secretArgs --env-vars @vars | Out-Null
    }
  } else {
    Invoke-AzCli containerapp identity assign -g $rg -n $Name --user-assigned $Identity.id | Out-Null
    Invoke-WithRetry -What 'AcrPull role propagation' -DelaySeconds $retrySeconds -RetryOn $pullNotReady -Action {
      Invoke-AzCli containerapp registry set -g $rg -n $Name --server "$acr.azurecr.io" --identity $Identity.id | Out-Null
    }
    if ($secretValues) { Invoke-AzCli containerapp secret set -g $rg -n $Name @secretArgs | Out-Null }
    Invoke-AzCli containerapp update -g $rg -n $Name --image $image --replace-env-vars @vars --min-replicas $Min --max-replicas $Max --cpu 1 --memory 2Gi | Out-Null
  }
  # Give Terraform time to stop cleanly (write state, release its lock) when a replica is scaled in or replaced.
  try { Invoke-AzCli containerapp update -g $rg -n $Name --termination-grace-period 600 | Out-Null }
  catch { Write-Warning "Could not raise the termination grace period on $Name (needs a recent containerapp CLI extension): $(Get-Reason $_)" }
  Invoke-AzCli containerapp show -g $rg -n $Name --query properties.configuration.ingress.fqdn -o tsv
}
# 6a. approval page + privileged executor. No Easy Auth here: the page itself is public static HTML; every API call
#     is authenticated by the service with a token for the approval audience and a fresh sign-in.
$approvalVars = $commonVars + 'TFMCP_ROLE=approval'
$approvalFqdn = Deploy-ContainerApp $approvalApp $applyMi $approvalVars 1 2 $NotifyWebhookUrl
Set-ApprovalApp @("https://$approvalFqdn/")
if ($ApprovalAllowedCidrs) {
  $ruleNumber = 0
  foreach ($cidr in $ApprovalAllowedCidrs) {
    $ruleNumber++
    Invoke-AzCli containerapp ingress access-restriction set -g $rg -n $approvalApp --rule-name "allow$ruleNumber" --ip-address $cidr --action Allow | Out-Null
  }
}
# 6b. MCP front-end
$frontVars = $commonVars + 'TFMCP_ROLE=frontend' + "APPROVAL_BASE_URL=https://$approvalFqdn"
$connectorSecret = ''
$facadeKey = ''
$knownFqdn = ''
if ($ConnectorAuth -eq 'dynamic') {
  $connectorSecret = (Get-Content -Raw -Path $secretFile).Trim()
  $facadeKey = (Get-Content -Raw -Path $facadeKeyFile).Trim()
  $frontVars += @('CONNECTOR_AUTH=dynamic', "CONNECTOR_CLIENT_ID=$cliId", "OAUTH_SCOPE=api://$apiId/access_as_user", "REDIRECT_URIS=$($redirectUris -join ',')",
    "REDIRECT_POLICY=$RedirectPolicy", "PKCE_REQUIRED=$(if ($AllowClientsWithoutPkce) { 'false' } else { 'true' })")
  if (Test-AzCli containerapp show -g $rg -n $app) { $knownFqdn = Invoke-AzCli containerapp show -g $rg -n $app --query properties.configuration.ingress.fqdn -o tsv }
  if ($knownFqdn) { $frontVars += "PUBLIC_BASE_URL=https://$knownFqdn" }
}
$fqdn = Deploy-ContainerApp $app $planMi $frontVars $MinReplicas $MaxReplicas $NotifyWebhookUrl $connectorSecret $facadeKey
$connectorSecret = $null; $facadeKey = $null
if ($ConnectorAuth -eq 'dynamic' -and -not $knownFqdn) {
  # the public address is only known after the first creation; all OAuth metadata is built from this value, never from a Host header
  Invoke-AzCli containerapp update -g $rg -n $app --set-env-vars "PUBLIC_BASE_URL=https://$fqdn" | Out-Null
}
if ($ConnectorAuth -eq 'dynamic' -and "$fqdn".Trim() -ne $frontEndFqdn) {
  Set-ConnectorRedirects "$fqdn".Trim()      # first installation: now the address of the callback is known
}
if (-not $NoResourceLocks) {
  # The MCP's own resource group (state storage, registry, logs, apps) cannot be deleted while this lock exists.
  Invoke-AzCli lock create --name $lockName --lock-type CanNotDelete --resource-group $rg `
    --notes 'Azure Terraform MCP: state, audit and registry must not be deleted. Remove this lock only to decommission.' | Out-Null
}

# --- 7. authentication -----------------------------------------------------------------------
Write-Host "7/9 Authentication ($ConnectorAuth): anonymous calls to /mcp get 401; the server validates every token itself" -ForegroundColor Cyan
# v2 access tokens (requestedAccessTokenVersion = 2) carry the application id (GUID) as audience; --tenant-id makes the
# CLI set the v2.0 issuer. --allowed-audiences is ONE comma-separated value (read from the CLI source, 2.84).
Invoke-AzCli containerapp auth microsoft update -g $rg -n $app --client-id $apiId --tenant-id $tenantId --allowed-audiences "$apiId,api://$apiId" --yes | Out-Null
# manual : Easy Auth rejects anonymous calls before they reach the app.
# dynamic: Easy Auth lets anonymous calls through so the app can answer with the OAuth discovery challenge and serve the
#          facade endpoints; /mcp is protected by the server's own token validation (AUTH_MODE=jwt), which is tested.
$anonymousAction = if ($ConnectorAuth -eq 'dynamic') { 'AllowAnonymous' } else { 'Return401' }
Invoke-AzCli containerapp auth update -g $rg -n $app --enabled true --unauthenticated-client-action $anonymousAction --yes | Out-Null

# v2.3.8: does the RUNNING front-end hold a connector secret that Entra ID accepts? The server asks Entra ID itself and
# shows the answer on /healthz (ok | invalid | expired | unknown). A Container Apps secret is read when a replica
# starts: every run deploys a new image tag and with it a new revision, so the replicas normally hold the current
# value. If they report a rejected secret all the same, the active revision(s) are restarted once.
$serverSecretState = ''
if ($ConnectorAuth -eq 'dynamic' -and -not $InternalIngress) {
  function Get-ServerSecretState {
    # AZTFMCP_HEALTHZ_URL: tests (ci/fake-entra.py)
    $healthUrl = if ($env:AZTFMCP_HEALTHZ_URL) { $env:AZTFMCP_HEALTHZ_URL } else { "https://$("$fqdn".Trim())/healthz" }
    try {
      $r = Invoke-WebRequest $healthUrl -SkipHttpErrorCheck -TimeoutSec 20
      $json = try { "$($r.Content)" | ConvertFrom-Json } catch { $null }
      if ($json.connector_secret) { return @{ state = "$($json.connector_secret)"; code = "$($json.connector_secret_error)" } }
      @{ state = 'unreachable'; code = "HTTP $([int]$r.StatusCode)" }
    } catch { @{ state = 'unreachable'; code = 'no answer' } }
  }
  function Wait-ServerSecretState {
    # 'invalid' is asked about again for about two minutes: the server looks again after one minute, and a new secret
    # needs a moment until every Entra ID server knows it. No answer at all is tried four times only.
    $state = $null
    for ($attempt = 1; $attempt -le 9; $attempt++) {
      $state = Get-ServerSecretState
      if ($state.state -eq 'ok' -or $attempt -eq 9 -or ($state.state -eq 'unreachable' -and $attempt -ge 4)) { break }
      Start-Sleep -Seconds $graphDelay
    }
    $state
  }
  $server = Wait-ServerSecretState
  if ($server.state -in 'invalid', 'expired') {
    Write-Host "   The running server still reports a connector secret that Entra ID rejects ($($server.code)): restarting its active revision(s)." -ForegroundColor Yellow
    try {
      $active = @("$(Invoke-AzCli containerapp revision list -g $rg -n $app --query '[?properties.active].name' -o tsv)" -split "\r?\n" | ForEach-Object { $_.Trim() } | Where-Object { $_ })
      foreach ($revision in $active) { Invoke-AzCli containerapp revision restart -g $rg -n $app --revision $revision | Out-Null }
      $server = Wait-ServerSecretState
    } catch { Write-Warning "The active revision(s) of $app could not be restarted: $(Get-Reason $_)" }
  }
  $serverSecretState = $server.state
  if ($server.state -eq 'ok') {
    Write-Host '     the running server holds a connector client secret that Entra ID accepts (checked by the server itself: /healthz)' -ForegroundColor Green
  } elseif ($server.state -in 'invalid', 'expired') {
    Write-Warning "The running server holds a connector client secret that Entra ID REJECTS ($($server.code)). Copilot Studio cannot sign in until this is repaired: run the installer again in a few minutes (it checks and replaces the secret); if the warning stays, run it with -RotateConnectorSecret."
  } else {
    Write-Host "     the connector secret of the running server could not be checked from this machine (/healthz: $(if ($server.code) { $server.code } else { $server.state })); the copy in out/ was checked against Entra ID in step 3" -ForegroundColor DarkGray
  }
}
if ($ConnectorAuth -eq 'dynamic' -and $serverSecretState -notin 'invalid', 'expired' -and ($connectorSecretAccepted -or $RotateConnectorSecret)) {
  # the front-end runs with the current secret: the older ones (kept alive by --append during the change) can go
  Remove-OldConnectorSecrets
}

if ($SecurityGroupId) {
  Write-Host '     restricting access to the Entra group (needs Entra ID P1)' -ForegroundColor Cyan
  $apiSp = Confirm-ServicePrincipal $apiId
  Invoke-AzCli ad sp update --id $apiSp --set appRoleAssignmentRequired=true | Out-Null
  # the app declares app roles, so the "default access" role id (all zeros) is not accepted: the group gets "viewer"
  Grant-AppRole $apiId $SecurityGroupId ($apiRoles | Where-Object { $_.value -eq 'viewer' }).id
}
if ($AllowedCidrs) {
  $ruleNumber = 0
  foreach ($cidr in $AllowedCidrs) {
    $ruleNumber++
    Invoke-AzCli containerapp ingress access-restriction set -g $rg -n $app --rule-name "allow$ruleNumber" --ip-address $cidr --action Allow | Out-Null
  }
}

# --- 8. scheduled jobs + monitoring ----------------------------------------------------------
Write-Host '8/9 Scheduled jobs and monitoring' -ForegroundColor Cyan
if ($EnableScheduledJobs) {
  # The drift job runs with the read-only identity and the front-end role, but it serves no requests: it gets NO OAuth
  # facade settings. (With CONNECTOR_AUTH=dynamic the server refuses to start without the connector secret and its
  # public address - neither belongs in a job.)
  $driftVars = $commonVars + 'TFMCP_ROLE=frontend' + "APPROVAL_BASE_URL=https://$approvalFqdn"
  $jobs = @(
    @{ name = "caj-$Prefix-reaper"; job = 'reaper'; cron = '*/15 * * * *'; mi = $applyMi; vars = $approvalVars + "AZURE_CLIENT_ID=$($applyMi.clientId)" },
    @{ name = "caj-$Prefix-drift"; job = 'drift'; cron = $DriftCron; mi = $planMi; vars = $driftVars + "AZURE_CLIENT_ID=$($planMi.clientId)" })
  foreach ($j in $jobs) {
    $jobVars = $j.vars
    if (Test-AzCli containerapp job show -g $rg -n $j.name) {
      Invoke-AzCli containerapp job update -g $rg -n $j.name --image $image --cron-expression $j.cron --replace-env-vars @jobVars | Out-Null
    } else {
      Invoke-AzCli containerapp job create -g $rg -n $j.name --environment $envName --trigger-type Schedule --cron-expression $j.cron `
        --replica-timeout 7200 --replica-retry-limit 0 --parallelism 1 --replica-completion-count 1 --image $image --cpu 1 --memory 2Gi `
        --mi-user-assigned $j.mi.id --registry-server "$acr.azurecr.io" --registry-identity $j.mi.id `
        --command 'python' --args 'server.py' 'job' $j.job --env-vars @jobVars | Out-Null
    }
    Write-Host "     job $($j.name): '$($j.cron)' (UTC)" -ForegroundColor DarkGray
  }
} else { Write-Host '     scheduled jobs not requested (-EnableScheduledJobs): time-boxed deployments will NOT be destroyed automatically' -ForegroundColor Yellow }
if ($EnableMonitoring) {
  Invoke-AzCli deployment group create -g $rg -n "monitoring-$tag" --template-file (Join-Path $PSScriptRoot 'monitoring' 'monitoring.json') `
    --parameters "workspaceResourceId=$lawResourceId" "alertEmail=$AlertEmail" "prefix=$Prefix" "subscriptionScope=/subscriptions/$SubscriptionId" | Out-Null
  Write-Host '     workbook "Azure Terraform MCP - audit" and alert rules deployed' -ForegroundColor DarkGray
}

# --- 9. Copilot Studio connector files -------------------------------------------------------
Write-Host '9/9 Copilot Studio connector files' -ForegroundColor Cyan
$authUrl = "https://login.microsoftonline.com/$tenantId/oauth2/v2.0/authorize"
$tokenUrl = "https://login.microsoftonline.com/$tenantId/oauth2/v2.0/token"
$swagger = [ordered]@{
  swagger = '2.0'
  info = [ordered]@{ title = 'Azure Terraform MCP'; description = 'Governed Terraform for Azure: curated templates, policy gate, cost estimate, approvals'; version = '2.0' }
  host = $fqdn; basePath = '/'; schemes = @('https')
  paths = [ordered]@{ '/mcp' = [ordered]@{ post = [ordered]@{
        summary = 'Azure Terraform MCP'; operationId = 'InvokeServer'
        'x-ms-agentic-protocol' = 'mcp-streamable-1.0'
        parameters = @(); responses = @{ default = @{ description = 'default' } } } } }
  securityDefinitions = [ordered]@{ oauth2_auth = [ordered]@{
      type = 'oauth2'; flow = 'accessCode'; authorizationUrl = $authUrl; tokenUrl = $tokenUrl
      scopes = @{ "api://$apiId/access_as_user" = 'Use Azure Terraform MCP' } } }
  security = @(@{ oauth2_auth = @("api://$apiId/access_as_user") })
}
Write-JsonFile (Join-Path $outDir 'terraform-mcp.swagger.json') $swagger
$props = [ordered]@{ properties = [ordered]@{
    connectionParameters = @{ token = [ordered]@{ type = 'oauthSetting'; oAuthSettings = [ordered]@{
          identityProvider = 'oauth2'; clientId = $cliId; scopes = @("api://$apiId/access_as_user")
          redirectMode = 'Global'; redirectUrl = 'https://global.consent.azure-apim.net/redirect'
          properties = @{ IsFirstParty = 'False'; IsOnbehalfofLoginSupported = 'False' }
          customParameters = @{ authorizationUrl = @{ value = $authUrl }; tokenUrl = @{ value = $tokenUrl }; refreshUrl = @{ value = $tokenUrl } } } } }
    iconBrandColor = '#7B42BC'; capabilities = @(); publisher = 'Platform Engineering' } }
Write-JsonFile (Join-Path $outDir 'apiProperties.json') $props
Set-Content -Path (Join-Path $outDir 'environments.json') -Value ($envConfig | ConvertTo-Json -Depth 8) -Encoding utf8

# Entra ID has no dynamic client registration, so the wizard's "Dynamic discovery" cannot self-register;
# the app is pre-created and pre-consented instead, so makers paste these values once.
$manualSection = @"
Agent > Tools > Add a tool > New tool > Model Context Protocol

| Field | Value |
|---|---|
| Server name | Azure Terraform MCP |
| Server description | Plan, explain, approve and apply Azure infrastructure from approved Terraform templates, with policy checks and cost estimates |
| Server URL | https://$fqdn/mcp |
| Authentication | OAuth 2.0 > Manual |
| Client ID | $cliId |
| Client secret | (the content of out/connector-client-secret.txt) |
| Authorization URL | $authUrl |
| Token URL template | $tokenUrl |
| Refresh URL | $tokenUrl |
| Scopes | api://$apiId/access_as_user offline_access |

Then Create > copy the Redirect URL shown. If it is not
https://global.consent.azure-apim.net/redirect, add it to app $cliName in Entra
(Authentication > Web > Redirect URIs). Then Create new connection > sign in > Add to agent.
Admin consent is already granted, so users get no consent prompt.

Finally paste agent-instructions.md into the agent's Instructions.

Approvals are NOT done in Copilot Studio. Approvers open https://$approvalFqdn/ and sign in again there.
Kill switch (admins): POST https://$approvalFqdn/api/freeze {"frozen": true, "reason": "..."} with an approval-audience token.
Each user signs in with their own account: approvals and the audit trail use that identity.
"@
$wizard = if ($ConnectorAuth -eq 'dynamic') { @"
# Copilot Studio - add Azure Terraform MCP

## Primary: OAuth 2.0 > Dynamic discovery (one field)

1. Agent > Tools > Add a tool > New tool > **Model Context Protocol**
2. Server name: Azure Terraform MCP    Server URL: **https://$fqdn/mcp**
3. Authentication: **OAuth 2.0** > **Dynamic discovery**
4. Create
5. Create new connection > sign in with your own account
6. Add to agent, then paste agent-instructions.md into the agent's Instructions.

No client id, secret or URLs to paste: the server publishes its OAuth metadata and registers the connection itself.
Each user signs in with their own account: approvals and the audit trail use that identity.

Redirect URIs (policy: $RedirectPolicy). Copilot Studio gives every connection its own redirect URI
(https://global.consent.azure-apim.net/redirect/<connector name>, or the same on a regional
<name>.consent.azure-apim.net host). $(if ($RedirectPolicy -eq 'power-platform') { 'The server accepts that whole family' } else { 'With the policy "exact" the server accepts ONLY the URIs below' }), and Entra ID only ever sees the server's own
callback https://$fqdn/oauth/callback - nothing has to be added in Entra per connection.
Exact URIs accepted in addition (-ExtraRedirectUris):
$(($redirectUris | ForEach-Object { "  - $_" }) -join "`n")

If "Create" fails with: RegisterDynamicClientAsync failed ... invalid_redirect_uri
  the refused URI is the first thing in the error text, and it is in the server log:
    az containerapp logs show -g $rg -n $app --tail 300 | Select-String oauth_rejected
  (field refused_redirect_uris). Re-run the installer with -ExtraRedirectUris followed by that URI.

## FALLBACK: if your wizard has no "Dynamic discovery" option, or it fails

Not every tenant's wizard offers Dynamic discovery, and its exact behaviour could not be verified by the authors.
The manual route below always works with the same server (choose OAuth 2.0 > **Manual**):

$manualSection
"@ } else { "# Copilot Studio - add Azure Terraform MCP (copy/paste)`n`n$manualSection" }
$wizard | Set-Content -Path (Join-Path $outDir 'copilot-studio-wizard-values.md') -Encoding utf8

if (-not $SkipPacConnector -and (Get-Command pac -CommandType Application -ErrorAction SilentlyContinue)) {
  Write-Host '     pac found: creating the connector (select your Power Platform environment first with `pac auth`)' -ForegroundColor Cyan
  & pac connector create --api-definition-file (Join-Path $outDir 'terraform-mcp.swagger.json') --api-properties-file (Join-Path $outDir 'apiProperties.json')
}

$envSummary = (@($envConfig.Keys) | ForEach-Object { "$_ -> $($envConfig[$_].resource_group)" }) -join '; '
@"

================ DONE ================
MCP endpoint      : https://$fqdn/mcp   (ingress: $ingress, read-only identity $planIdentityName)
Approval page     : https://$approvalFqdn/   (separate Entra app $apprId, write identity $applyIdentityName)
Environments      : $envSummary
Approval          : every apply/destroy needs one click on the approval page after a fresh sign-in (never in the chat). $(if ($twoPersonEnvs) { "Second person required in: $($twoPersonEnvs -join ', '); elsewhere the requester approves their own plan." } else { 'The requester approves their own plan (two-person rule: -RequireSecondApprover).' })
Entra API app     : $apiId   (scope api://$apiId/access_as_user)
Connector client  : $cliId   (secret in out/connector-client-secret.txt - git-ignored; $(if ($connectorSecretIsNew) { "NEW in this run: $secretWhy" } else { 'kept' }), $(if ($connectorSecretAccepted) { 'accepted by Entra ID' } else { 'NOT confirmed by Entra ID - see the warning above' })$(if ($serverSecretState) { "; running server: $serverSecretState" }))
$(if ($ConnectorAuth -eq 'dynamic') { "OAuth callback    : https://$fqdn/oauth/callback   (the only redirect URI Entra uses in dynamic mode; client redirect policy: $RedirectPolicy)" } else { 'OAuth callback    : not used (manual connector mode)' })
Replicas          : $MinReplicas-$MaxReplicas   Scheduled jobs: $([bool]$EnableScheduledJobs)   Monitoring: $([bool]$EnableMonitoring)
Locks             : MCP resource group $(-not $NoResourceLocks); environments: $($LockEnvironments -join ', ')   Deny-delete policy: $([bool]$EnableDenyDeletePolicy)
Roles             : custom role JSON in out/role-*.json; assign people via -RequesterGroupId / -ApproverGroupId / -ViewerGroupId / -AdminGroupId
Private networking: $([bool]$PrivateNetworking)   Group-restricted: $([bool]$SecurityGroupId)   IP allow-list: $([bool]$AllowedCidrs)
Smoke test        : ./Test-TerraformMcp.ps1 -SubscriptionId $SubscriptionId -Prefix $Prefix

Next, in Copilot Studio ($ConnectorAuth):
  $(if ($ConnectorAuth -eq 'dynamic') { "Agent > Tools > Add a tool > New tool > Model Context Protocol > Server URL https://$fqdn/mcp >`n  OAuth 2.0 > Dynamic discovery > Create > Create new connection > sign in.  (Fallback: out/copilot-studio-wizard-values.md)" } else { 'open out/copilot-studio-wizard-values.md and paste its values (OAuth 2.0 > Manual).' })
  Then paste agent-instructions.md into the agent's Instructions.
Check: an anonymous POST to https://$fqdn/mcp must return 401.
"@ | Write-Host
if ($InternalIngress) {
  Write-Warning 'Internal ingress: the endpoint is reachable only from the virtual network. Copilot Studio (a public cloud service) cannot call it until you publish it through your own gateway (Application Gateway / API Management). That gateway is NOT created by this script.'
}
