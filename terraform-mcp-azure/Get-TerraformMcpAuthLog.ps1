<#
.SYNOPSIS
  Shows what the MCP server logged about sign-ins: one line per OAuth step (register, authorize, callback, token,
  refresh) and per accepted / refused call of /mcp. Use it when Copilot Studio reports an authentication problem:
  try to create the connection, then run this and send the output (also saved to out/auth-log-<time>.txt).

  The lines contain no secrets, codes or tokens (the server never logs them). They do contain user sign-in names,
  client IP addresses and the redirect URIs that were used.

.EXAMPLE
  ./Get-TerraformMcpAuthLog.ps1 -SubscriptionId <guid> -Prefix aztfmcp
    # the last 300 console lines of every running replica of the MCP front-end

.EXAMPLE
  ./Get-TerraformMcpAuthLog.ps1 -SubscriptionId <guid> -Prefix aztfmcp -LogAnalytics -Minutes 180
    # the same events from the Log Analytics workspace (history; new lines arrive there after a few minutes)

.NOTES
  Executed against the fake az CLI of this repository only (ci/test-deploy-script.sh). The Log Analytics table and
  column names (ContainerAppConsoleLogs_CL, Log_s, ContainerAppName_s) are the documented ones for a Container Apps
  environment with a Log Analytics destination; they were not checked against a live workspace.
#>
[CmdletBinding()]
param(
  [string] $SubscriptionId,
  [string] $Prefix = 'aztfmcp',
  [ValidateRange(1, 300)] [int] $Tail = 300,
  [switch] $LogAnalytics,
  [ValidateRange(1, 10080)] [int] $Minutes = 120,
  [switch] $All                          # every structured line of the server, not only the sign-in events
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
. (Join-Path $PSScriptRoot 'Common.AzCli.ps1')
Initialize-AzExtensionDir
if ($Prefix -cnotmatch '^[a-z][a-z0-9]{2,11}$') { throw "-Prefix '$Prefix' is not a prefix of this installer (3-12 lowercase letters/digits)." }
if ($SubscriptionId) { Invoke-AzCli account set --subscription $SubscriptionId | Out-Null }
$rg = "rg-$Prefix"; $app = "ca-$Prefix"
$wanted = '^(oauth_|auth_rejected$|mcp_auth$|startup$)'

function ConvertFrom-LogLine([string] $Line) {
  # a console line is the server's JSON object, possibly after a timestamp the platform put in front
  $start = $Line.IndexOf('{')
  if ($start -lt 0) { return $null }
  try { $entry = $Line.Substring($start) | ConvertFrom-Json -AsHashtable } catch { return $null }
  if ($entry -isnot [System.Collections.IDictionary] -or -not $entry['type']) { return $null }
  # PowerShell turns the ISO time stamp into a date object: put it back into one sortable, culture-independent text
  $ts = $entry['ts']
  $entry['ts'] = if ($ts -is [datetime]) { $ts.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ', [cultureinfo]::InvariantCulture) }
    elseif ($ts -is [datetimeoffset]) { $ts.UtcDateTime.ToString('yyyy-MM-ddTHH:mm:ss.fffZ', [cultureinfo]::InvariantCulture) } else { "$ts".Replace('+00:00', 'Z') }
  $entry
}
function Format-Entry($Entry) {
  $head = "{0}  {1,-24}" -f $Entry['ts'], $Entry['type']
  $facts = foreach ($k in 'endpoint', 'grant', 'client_auth', 'outcome', 'error', 'aadsts', 'user', 'roles', 'client_app', 'reason', 'path', 'auth_method', 'auth_method_requested',
      'redirect_uri', 'redirect_uris', 'refused_redirect_uris', 'redirect_policy', 'scope_requested', 'scope_granted', 'refresh_token_returned', 'resource', 'client_name',
      'version', 'role', 'auth_mode', 'ip', 'user_agent', 'detail', 'hint') {
    $v = $Entry[$k]
    if ($null -ne $v -and "$v" -ne '') { "$k=$(if ($v -is [array]) { $v -join ',' } else { $v })" }
  }
  "$head $($facts -join ' | ')"
}

$events = @(); $sources = @()
if ($LogAnalytics) {
  $workspaceId = "$(Invoke-AzCli monitor log-analytics workspace show -g $rg -n "log-$Prefix" --query customerId -o tsv)".Trim()
  if (-not $workspaceId) { throw "Log Analytics workspace log-$Prefix not found in $rg." }
  $kql = "ContainerAppConsoleLogs_CL | where TimeGenerated > ago($($Minutes)m) | where ContainerAppName_s == '$app' | where Log_s has 'azure-terraform-mcp' | project TimeGenerated, Log_s | order by TimeGenerated asc | take 5000"
  $body = New-TemporaryFile
  try {
    Set-Content -Path $body.FullName -Value (@{ query = $kql } | ConvertTo-Json -Compress) -Encoding utf8
    $answer = Invoke-AzCli rest --method post --url "https://api.loganalytics.io/v1/workspaces/$workspaceId/query" --resource 'https://api.loganalytics.io' --headers 'Content-Type=application/json' --body "@$($body.FullName)" -o json | ConvertFrom-Json
  } finally { Remove-Item $body -ErrorAction SilentlyContinue }
  foreach ($row in @($answer.tables[0].rows)) { $e = ConvertFrom-LogLine "$($row[1])"; if ($e) { $events += , $e } }
  $sources += "Log Analytics workspace log-$Prefix, last $Minutes minutes"
} else {
  $replicas = @()
  try { $replicas = @("$(Invoke-AzCli containerapp replica list -g $rg -n $app --query '[].name' -o tsv)" -split '\s+' | Where-Object { $_ }) }
  catch { Write-Host "   could not list the replicas ($(Get-Reason $_)); reading the default replica only" -ForegroundColor Yellow }
  if (-not $replicas) { $replicas = @('') }
  foreach ($replica in $replicas) {
    $extra = if ($replica) { @('--replica', $replica) } else { @() }
    try {
      $text = Invoke-AzCli containerapp logs show -g $rg -n $app --type console --format text --tail $Tail @extra
      foreach ($line in @("$($text -join "`n")" -split "`r?`n")) { $e = ConvertFrom-LogLine $line; if ($e) { $events += , $e } }
      $sources += "replica $(if ($replica) { $replica } else { '(default)' })"
    } catch { Write-Host "   could not read the log of replica '$replica': $(Get-Reason $_)" -ForegroundColor Yellow }
  }
}
if (-not $All) { $events = @($events | Where-Object { "$($_['type'])" -match $wanted }) }
$events = @($events | Sort-Object { "$($_['ts'])" })
$lines = @("Azure Terraform MCP - sign-in log of $app ($($sources -join '; ')) - $($events.Count) event(s)")
$lines += $events | ForEach-Object { Format-Entry $_ }
if (-not $events) {
  $lines += 'No sign-in events found. That means: nothing called the server in this period (Copilot Studio did not reach it), or the'
  $lines += "events are older than the last $Tail lines - try:  ./Get-TerraformMcpAuthLog.ps1 -SubscriptionId <id> -Prefix $Prefix -LogAnalytics"
}
$lines += ''
$lines += 'How to read it: oauth_client_registered = Copilot Studio registered (step 1); oauth_authorize = the browser was sent to Entra ID (2);'
$lines += 'oauth_callback = Entra ID came back (3); oauth_token = the code or refresh token was exchanged (4); mcp_auth = /mcp accepted the token (5);'
$lines += 'oauth_rejected / auth_rejected = the server refused something: "detail" / "reason" says why, "hint" says what to do. The LAST step that appears'
$lines += 'is where it stopped. If Entra ID itself shows an error page in the browser (AADSTS...), nothing is logged here: note that code instead.'
$lines | ForEach-Object { Write-Host $_ }
$outDir = Join-Path $PSScriptRoot 'out'
New-Item -ItemType Directory -Force $outDir | Out-Null
$file = Join-Path $outDir ("auth-log-{0}.txt" -f (Get-Date).ToString('yyyyMMdd-HHmmss-fff'))
Set-Content -Path $file -Value $lines -Encoding utf8
Write-Host "Saved to $file - send this file (it contains sign-in names and IP addresses, no secrets or tokens)." -ForegroundColor Cyan
