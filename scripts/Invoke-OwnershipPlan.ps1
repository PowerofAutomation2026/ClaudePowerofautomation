<#
.SYNOPSIS
  Fallback executor for a transfer plan exported from Ownership Command Center.
  Uses Microsoft.PowerApps.Administration.PowerShell with interactive sign-in - NO Azure app registration.

.PARAMETER PlanCsv   CSV exported from the app ("Download plan"): Type,EnvironmentId,Id,Name,OldOwnerId,NewOwnerId
                     (NewOwnerId may be an email address: it is resolved to an object id)
.PARAMETER KeepOldFlowOwner  Add the new owner to flows but don't remove the old one (co-owner mode).
.EXAMPLE
  ./Invoke-OwnershipPlan.ps1 -PlanCsv .\plan.csv -WhatIf
#>
[CmdletBinding(SupportsShouldProcess)]
param(
  [Parameter(Mandatory)][string]$PlanCsv,
  [switch]$KeepOldFlowOwner
)
$ErrorActionPreference = 'Stop'
if (-not (Get-Module -ListAvailable Microsoft.PowerApps.Administration.PowerShell)) {
  Install-Module Microsoft.PowerApps.Administration.PowerShell -Scope CurrentUser -Force
}
Add-PowerAppsAccount   # interactive browser sign-in with your admin account

$guid = '^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$'
$resolved = @{}
function Resolve-OwnerId([string]$value) {
  # The app's plan CSV may carry the new owner's EMAIL: resolve it to an Entra object id once.
  if ($value -match $guid) { return $value }
  if (-not $resolved.ContainsKey($value)) {
    $u = Get-UsersOrGroupsFromGraph -SearchString $value | Where-Object { $_.UserPrincipalName -eq $value -or $_.Mail -eq $value } | Select-Object -First 1
    if (-not $u) { throw "New owner '$value' not found in Entra ID - put the object id in NewOwnerId." }
    $resolved[$value] = $u.ObjectId
  }
  return $resolved[$value]
}
# The admin cmdlets report many failures in the returned object (Code / Error) instead of throwing.
function Assert-Ok($res, [string]$what) {
  foreach ($x in @($res)) {
    if ($null -ne $x -and $x.PSObject.Properties['Code'] -and [int]$x.Code -ge 400) {
      $msg = if ($x.Error) { $x.Error.message } else { $x.Description }
      throw "$what failed (HTTP $($x.Code)): $msg"
    }
  }
}

$rows = Import-Csv $PlanCsv
$ok = 0; $fail = 0; $skipped = 0
foreach ($r in $rows) {
  try {
    if ($r.Type -notin @('app', 'flow')) {
      Write-Warning "SKIP  $($r.Type) $($r.Name): only apps and flows are supported here (transfer agents from the app)."
      $skipped++; continue
    }
    $newOwner = Resolve-OwnerId $r.NewOwnerId
    if (-not $PSCmdlet.ShouldProcess("$($r.Type) $($r.Name)", "owner -> $newOwner")) { $skipped++; continue }
    if ($r.Type -eq 'app') {
      Assert-Ok (Set-AdminPowerAppOwner -AppName $r.Id -EnvironmentName $r.EnvironmentId -AppOwner $newOwner) 'Set-AdminPowerAppOwner'
    } else {
      Assert-Ok (Set-AdminFlowOwnerRole -EnvironmentName $r.EnvironmentId -FlowName $r.Id -RoleName CanEdit -PrincipalType User -PrincipalObjectId $newOwner) 'Set-AdminFlowOwnerRole'
      if (-not $KeepOldFlowOwner -and $r.OldOwnerId) {
        Assert-Ok (Remove-AdminFlowOwnerRole -EnvironmentName $r.EnvironmentId -FlowName $r.Id -RoleId $r.OldOwnerId) 'Remove-AdminFlowOwnerRole'
      }
    }
    Write-Host "OK    $($r.Type) $($r.Name)" -ForegroundColor Green; $ok++
  } catch {
    Write-Host "FAIL  $($r.Type) $($r.Name): $($_.Exception.Message)" -ForegroundColor Red; $fail++
  }
}
Write-Host "`nDone: $ok ok, $fail failed, $skipped skipped$(if ($WhatIfPreference) { ' (WhatIf: nothing changed)' })."
