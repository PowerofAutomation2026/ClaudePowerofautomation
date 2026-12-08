<#
.SYNOPSIS
  Smoke test for a deployed Terraform MCP server (both variants): an anonymous call must get 401; an
  authenticated MCP initialize + tools/list must succeed; in dynamic connector mode the OAuth discovery path is
  walked and the server must report that Entra ID accepts its connector client secret; on the Azure-native server it also calls
  whoami and catalog (read-only tools) and checks that no approval tool is exposed.
  The Azure CLI token only works if the server was deployed with -AllowAzureCliClient (the connector's
  client id is the only one accepted otherwise) and your account has a role (viewer / requester / admin).

.EXAMPLE
  ./Test-TerraformMcp.ps1 -SubscriptionId <guid> -Prefix aztfmcp

.EXAMPLE
  # against any URL with a token you already have (no az needed)
  ./Test-TerraformMcp.ps1 -Url https://host/mcp -Token <access token>
#>
[CmdletBinding()]
param(
  [string] $SubscriptionId,
  [string] $Prefix = 'aztfmcp',
  [string] $Url,
  [string] $Token,
  [string] $ApprovalUrl,
  [string] $TokenCode,                   # local end-to-end tests only: exchange this authorization code at the server's /token
  [switch] $AnonymousOnly,               # only the checks that need no token (anonymous calls must be rejected)
  [hashtable] $ExtraHeaders = @{}
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Common.AzCli.ps1')
Initialize-AzExtensionDir      # same private Azure CLI extensions folder as the installer and the deploy script
$failed = 0
function Show([string] $What, [bool] $Ok, [string] $Detail = '') {
  if (-not $Ok) { $script:failed++ }
  Write-Host ("{0}  {1} {2}" -f $(if ($Ok) { 'PASS' } else { 'FAIL' }), $What, $Detail) -ForegroundColor $(if ($Ok) { 'Green' } else { 'Red' })
}

if (-not $Url) {
  if (-not $SubscriptionId) { throw 'Give -SubscriptionId (and -Prefix), or -Url and -Token.' }
  Invoke-AzCli account set --subscription $SubscriptionId | Out-Null
  $fqdn = try { Invoke-AzCli containerapp show -g "rg-$Prefix" -n "ca-$Prefix" --query properties.configuration.ingress.fqdn -o tsv } catch { '' }
  if (-not $fqdn) { throw "Container app ca-$Prefix not found in rg-$Prefix." }
  $Url = "https://$("$fqdn".Trim())/mcp"
}
# (PowerShell variable names are case-insensitive: do not reuse the -ApprovalUrl parameter name here)
if ($SubscriptionId -and -not $ApprovalUrl) {
  $afqdn = try { "$(Invoke-AzCli containerapp show -g "rg-$Prefix" -n "ca-$Prefix-approval" --query properties.configuration.ingress.fqdn -o tsv)".Trim() } catch { '' }
  if ($afqdn) { $ApprovalUrl = "https://$afqdn" }
}
if (-not $Token -and $SubscriptionId -and -not $AnonymousOnly) {
  try {
    $apiId = "$(Invoke-AzCli ad app list --display-name "$Prefix-api" --query '[0].appId' -o tsv)".Trim()
    $Token = "$(Invoke-AzCli account get-access-token --resource "api://$apiId" --query accessToken -o tsv)".Trim()
  } catch { Write-Host "      no token from the Azure CLI (the authenticated checks will fail): $(Get-Reason $_)" -ForegroundColor Yellow }
}

# 1. anonymous calls are rejected
# A brand-new container app can need a minute before its name resolves and its first revision takes traffic: no answer
# at all (0) or an answer of the platform instead of the server (404, 502, 503, 504) is tried again for about 2 minutes.
$waitSeconds = if ($env:AZTFMCP_SMOKE_WAIT_SECONDS) { [int]$env:AZTFMCP_SMOKE_WAIT_SECONDS } else { 10 }
$anonResponse = $null; $anon = 0
for ($try = 1; $try -le 12; $try++) {
  $anonResponse = try { Invoke-WebRequest $Url -Method Post -Body '{}' -ContentType 'application/json' -SkipHttpErrorCheck -TimeoutSec 30 } catch { $null }
  $anon = if ($anonResponse) { [int]$anonResponse.StatusCode } else { 0 }
  if ($anon -notin 0, 404, 502, 503, 504 -or $try -eq 12) { break }
  Write-Host "      (no answer from the server yet: HTTP $anon - attempt $try of 12, trying again in $waitSeconds seconds)" -ForegroundColor DarkGray
  Start-Sleep -Seconds $waitSeconds
}
Show 'anonymous POST is rejected' ($anon -eq 401) "(HTTP $anon, expected 401)"

# 1b. OAuth "Dynamic discovery": walk the same path an MCP client (Copilot Studio) takes, knowing only the URL
$challenge = if ($anonResponse) { "$($anonResponse.Headers['WWW-Authenticate'])" } else { '' }
if ($challenge -match 'resource_metadata="([^"]+)"') {
  try {
    $prm = Invoke-RestMethod $Matches[1]
    Show 'discovery: protected-resource metadata' ($prm.resource -like '*/mcp' -and @($prm.authorization_servers).Count -eq 1) "(resource $($prm.resource))"
    $as = "$(@($prm.authorization_servers)[0])".TrimEnd('/')
    $meta = Invoke-RestMethod "$as/.well-known/oauth-authorization-server"
    Show 'discovery: authorization-server metadata' ($meta.registration_endpoint -and $meta.code_challenge_methods_supported -contains 'S256' -and $meta.token_endpoint_auth_methods_supported -contains 'none' -and $meta.token_endpoint_auth_methods_supported -contains 'client_secret_post' -and $meta.token_endpoint_auth_methods_supported -contains 'client_secret_basic') "(issuer $($meta.issuer))"
    # v2.3.8: the server asks Entra ID itself whether the connector client secret it holds is accepted and says so on
    # /healthz. A rejected secret is the cause of "AADSTS7000215: Invalid client secret" at the end of the sign-in.
    # The server looks again one minute after a rejection (a brand-new secret needs a moment), so this waits as well.
    $secretState = ''; $secretCode = ''
    for ($try = 1; $try -le 8; $try++) {
      $health = try { Invoke-RestMethod "$as/healthz" -TimeoutSec 20 } catch { $null }
      $secretState = "$($health.connector_secret)"; $secretCode = "$($health.connector_secret_error)"
      if ($secretState -notin 'invalid', 'expired' -or $try -eq 8) { break }
      Write-Host "      (the server reports a connector secret that Entra ID rejects: $secretCode - attempt $try of 8, asking again in $waitSeconds seconds)" -ForegroundColor DarkGray
      Start-Sleep -Seconds $waitSeconds
    }
    if ($secretState -in 'ok', 'invalid', 'expired') {
      Show 'the connector client secret held by the server is accepted by Entra ID' ($secretState -eq 'ok') "(/healthz: $secretState$(if ($secretCode) { " $secretCode" }))$(if ($secretState -ne 'ok') { ' - run Install.cmd again: it checks the secret against Entra ID and replaces it' })"
    } else {
      Write-Host "      (the server could not tell whether Entra ID accepts its connector secret: /healthz says '$secretState' $secretCode)" -ForegroundColor DarkGray
    }
    # Copilot Studio gives every connector its own redirect URI: test with one of that shape
    $redirect = 'https://global.consent.azure-apim.net/redirect/smoke-5ftest-5fconnector'
    $regBody = @{ client_name = 'smoke-test'; redirect_uris = @($redirect); token_endpoint_auth_method = 'none' } | ConvertTo-Json
    $regRaw = Invoke-WebRequest $meta.registration_endpoint -Method Post -ContentType 'application/json' -Body $regBody -SkipHttpErrorCheck
    if ([int]$regRaw.StatusCode -eq 400 -and "$($regRaw.Content)" -match "policy 'exact'") {
      Write-Host "      (the server runs with -RedirectPolicy exact: per-connector redirect URIs are refused on purpose; testing with the plain one)" -ForegroundColor DarkGray
      $redirect = 'https://global.consent.azure-apim.net/redirect'
      $regBody = @{ client_name = 'smoke-test'; redirect_uris = @($redirect); token_endpoint_auth_method = 'none' } | ConvertTo-Json
      $regRaw = Invoke-WebRequest $meta.registration_endpoint -Method Post -ContentType 'application/json' -Body $regBody -SkipHttpErrorCheck
    }
    if ([int]$regRaw.StatusCode -ne 201) { throw "POST /register with $redirect answered HTTP $([int]$regRaw.StatusCode): $($regRaw.Content)" }
    $reg = "$($regRaw.Content)" | ConvertFrom-Json
    Show 'discovery: dynamic client registration (per-connector redirect URI)' ([bool]$reg.client_id -and -not $reg.client_secret -and $reg.token_endpoint_auth_method -eq 'none') "(client $($reg.client_id), no secret returned, redirect $redirect)"
    # a confidential client (what the Power Platform connector behind Copilot Studio is) gets a secret of the server's facade
    $conf = Invoke-RestMethod $meta.registration_endpoint -Method Post -ContentType 'application/json' -Body (@{ client_name = 'smoke-test-confidential'; redirect_uris = @($redirect); grant_types = @('authorization_code', 'refresh_token') } | ConvertTo-Json)
    Show 'discovery: a confidential client gets a facade secret' ("$($conf.client_secret)" -like 'fcs1.*' -and $conf.token_endpoint_auth_method -eq 'client_secret_basic' -and $conf.client_secret_expires_at -eq 0) "(method $($conf.token_endpoint_auth_method))"
    $pair = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("$([uri]::EscapeDataString($conf.client_id)):$([uri]::EscapeDataString($conf.client_secret))"))
    $basicGood = Invoke-WebRequest $meta.token_endpoint -Method Post -ContentType 'application/x-www-form-urlencoded' -Headers @{ Authorization = "Basic $pair" } -Body 'grant_type=refresh_token' -SkipHttpErrorCheck
    $basicBad = Invoke-WebRequest $meta.token_endpoint -Method Post -ContentType 'application/x-www-form-urlencoded' -Headers @{ Authorization = "Basic $([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("$($conf.client_id):wrong")))" } -Body 'grant_type=refresh_token' -SkipHttpErrorCheck
    # with the right secret the request gets past client authentication (and stops at the missing refresh token); with a wrong one it does not
    Show 'discovery: /token accepts the facade secret with HTTP Basic and refuses a wrong one' ([int]$basicGood.StatusCode -eq 400 -and "$($basicGood.Content)" -match 'refresh_token is required' -and [int]$basicBad.StatusCode -eq 401 -and "$($basicBad.Content)" -match 'invalid_client') "(HTTP $([int]$basicGood.StatusCode) / $([int]$basicBad.StatusCode), expected 400 / 401)"
    $badRaw = Invoke-WebRequest $meta.registration_endpoint -Method Post -ContentType 'application/json' -Body '{"redirect_uris":["https://global.consent.azure-apim.net.evil.example/redirect/x"]}' -SkipHttpErrorCheck
    $bad = [int]$badRaw.StatusCode
    Show 'discovery: look-alike redirect URI is refused and named in the error' ($bad -eq 400 -and "$($badRaw.Content)" -match 'evil\.example/redirect/x is not an allowed redirect_uri') "(HTTP $bad, expected 400)"
    $verifier = -join ((1..64) | ForEach-Object { [char](Get-Random -Minimum 97 -Maximum 123) })
    $hash = [Security.Cryptography.SHA256]::HashData([Text.Encoding]::ASCII.GetBytes($verifier))
    $codeChallenge = [Convert]::ToBase64String($hash).TrimEnd('=').Replace('+', '-').Replace('/', '_')
    $authUrl = "$($meta.authorization_endpoint)?client_id=$($reg.client_id)&response_type=code&state=smoke&code_challenge=$codeChallenge&code_challenge_method=S256&redirect_uri=$([uri]::EscapeDataString($redirect))"
    $r = Invoke-WebRequest $authUrl -MaximumRedirection 0 -SkipHttpErrorCheck -ErrorAction SilentlyContinue
    $location = "$($r.Headers['Location'])"
    Show 'discovery: /authorize redirects to the tenant sign-in with PKCE' ([int]$r.StatusCode -eq 302 -and $location -match '/oauth2/v2\.0/authorize\?' -and $location -match 'code_challenge_method=S256') "($(($location -split '\?')[0]))"
    $callback = "$as/oauth/callback"
    Show 'discovery: Entra is sent back to the server''s own callback' ($location -match ('[?&]redirect_uri=' + [regex]::Escape([uri]::EscapeDataString($callback)) + '(&|$)')) "($callback - this is the redirect URI registered in Entra)"
    $forged = [int](Invoke-WebRequest "$callback`?code=x&state=forged.state" -MaximumRedirection 0 -SkipHttpErrorCheck -ErrorAction SilentlyContinue).StatusCode
    Show 'discovery: the callback refuses a state it did not sign (no open redirect)' ($forged -eq 400) "(HTTP $forged, expected 400)"
    $noPkce = [int](Invoke-WebRequest ($authUrl -replace '&code_challenge=[^&]+', '') -MaximumRedirection 0 -SkipHttpErrorCheck -ErrorAction SilentlyContinue).StatusCode
    Show 'discovery: /authorize without PKCE is refused' ($noPkce -eq 400) "(HTTP $noPkce, expected 400)"
    if ($TokenCode) {
      $tok = Invoke-RestMethod $meta.token_endpoint -Method Post -ContentType 'application/x-www-form-urlencoded' -Body @{ grant_type = 'authorization_code'; client_id = $reg.client_id; code = $TokenCode; redirect_uri = $redirect; code_verifier = $verifier }
      Show 'discovery: /token returns an access token' ([bool]$tok.access_token -and -not $tok.client_secret) ''
      $Token = $tok.access_token
    }
  } catch { Show 'discovery flow' $false "$_" }
} elseif ($anon -eq 401) { Write-Host '      (no OAuth discovery challenge: the server runs in manual connector mode)' -ForegroundColor DarkGray }

if ($ApprovalUrl) {
  $base = $ApprovalUrl.TrimEnd('/')
  $a1 = try { [int](Invoke-WebRequest "$base/api/pending" -SkipHttpErrorCheck).StatusCode } catch { 0 }
  Show 'approval API rejects anonymous calls' ($a1 -eq 401) "(HTTP $a1, expected 401)"
  if ($Token) {
    $a2 = try { [int](Invoke-WebRequest "$base/api/pending" -Headers @{ Authorization = "Bearer $Token" } -SkipHttpErrorCheck).StatusCode } catch { 0 }
    Show 'approval API rejects the MCP token (wrong audience)' ($a2 -eq 401) "(HTTP $a2, expected 401)"
  }
}

if ($AnonymousOnly) {
  if ($failed) { Write-Host "$failed check(s) failed." -ForegroundColor Red; exit 1 }
  Write-Host 'Anonymous checks passed (authenticated checks skipped).' -ForegroundColor Green
  exit 0
}
# 2. authenticated MCP session
$headers = @{ Accept = 'application/json, text/event-stream' }
if ($Token) { $headers['Authorization'] = "Bearer $Token" }
foreach ($k in $ExtraHeaders.Keys) { $headers[$k] = $ExtraHeaders[$k] }
$script:rpcId = 0
function Invoke-Mcp([string] $Method, $Params = $null) {
  $script:rpcId++
  $body = @{ jsonrpc = '2.0'; id = $script:rpcId; method = $Method }
  if ($null -ne $Params) { $body.params = $Params }
  $r = Invoke-WebRequest $Url -Method Post -Headers $headers -ContentType 'application/json' -Body ($body | ConvertTo-Json -Depth 10 -Compress) -SkipHttpErrorCheck
  if ([int]$r.StatusCode -ne 200) { throw "HTTP $($r.StatusCode): $($r.Content)" }
  $sid = $r.Headers['Mcp-Session-Id']
  if ($sid) { $headers['Mcp-Session-Id'] = "$sid" }
  $text = "$($r.Content)"
  if ($text -match '(?m)^data:\s*(\{.*\})\s*$') { $text = $Matches[1] }   # event-stream framed answer
  $json = $text | ConvertFrom-Json
  if ($json.error) { throw "MCP error: $($json.error.message)" }
  $json.result
}
function Invoke-Tool([string] $Name, [hashtable] $Arguments = @{}) {
  $result = Invoke-Mcp 'tools/call' @{ name = $Name; arguments = $Arguments }
  if ($result.isError) { throw "tool $Name failed: $($result.content[0].text)" }
  $result.content[0].text | ConvertFrom-Json
}
try {
  $init = Invoke-Mcp 'initialize' @{ protocolVersion = '2025-03-26'; capabilities = @{}; clientInfo = @{ name = 'smoke-test'; version = '2' } }
  Show 'initialize' $true "(server: $($init.serverInfo.name))"
  $tools = @((Invoke-Mcp 'tools/list').tools | ForEach-Object { $_.name })
  Show 'tools/list' ($tools.Count -gt 0) "($($tools.Count) tools)"
  Show 'no approval / admin tools are exposed to the agent' (-not ($tools | Where-Object { $_ -match 'approve|reject|freeze|admin' })) "($($tools -join ', '))"
  if ($tools -contains 'whoami') {
    $me = Invoke-Tool 'whoami'
    Show 'whoami returns the signed-in user' ([bool]$me.name) "($($me.name); roles: $(@($me.roles) -join ', '))"
    if (-not $me.roles) { Write-Host '      note: this account has no role yet (viewer/requester/admin); catalog calls will be refused' -ForegroundColor Yellow }
    else {
      $envs = Invoke-Tool 'catalog' @{ what = 'environments' }
      Show 'catalog environments' ([bool]$envs.envs) "($(@($envs.envs.PSObject.Properties.Name) -join ', '))"
      $templates = Invoke-Tool 'catalog' @{ what = 'templates' }
      Show 'catalog templates' ([bool]$templates.templates) "($(@($templates.templates.PSObject.Properties.Name).Count) templates)"
    }
  }
} catch {
  Show 'authenticated MCP session' $false "$_"
}
if ($failed) { Write-Host "$failed check(s) failed." -ForegroundColor Red; exit 1 }
Write-Host 'All checks passed.' -ForegroundColor Green
