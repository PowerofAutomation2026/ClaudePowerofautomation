# FAKE Power Platform admin module for ci/test-installer.sh. It logs every call to $env:FAKE_PP_LOG and "hangs"
# (sleeps) in the cmdlet named by $env:FAKE_PP_BLOCK, like the real module waiting for a sign-in nobody answers.
# It proves the installer's time limits and control flow, not the real module's behaviour.
function Write-FakeCall([string] $Name, $Bound) {
  $shown = @{}; foreach ($k in $Bound.Keys) { $shown[$k] = if ($k -eq 'ClientSecret') { '<secret>' } else { "$($Bound[$k])" } }
  Add-Content -Path $env:FAKE_PP_LOG -Value (@{ cmd = $Name; args = $shown } | ConvertTo-Json -Compress)
  if ($env:FAKE_PP_BLOCK -eq $Name) { Start-Sleep -Seconds 600 }
}
Write-Warning "The names of some imported commands from the module 'Microsoft.PowerApps.AuthModule' include unapproved verbs"
function Add-PowerAppsAccount { param($Endpoint, $TenantID, $ApplicationId, $ClientSecret) Write-FakeCall 'Add-PowerAppsAccount' $PSBoundParameters; $global:currentSession = @{ loggedIn = $true } }
function Get-DlpPolicy {
  Write-FakeCall 'Get-DlpPolicy' $PSBoundParameters
  if (-not $global:currentSession) { throw 'fake module: not signed in (the real module would open a sign-in window here)' }
  [pscustomobject]@{ value = @([pscustomobject]@{ displayName = 'Tenant default policy'; environmentType = 'AllEnvironments'; environments = @() }) }
}
function Set-AdminPowerAppConnectorRoleAssignment {
  param($ConnectorName, $EnvironmentName, $PrincipalType, $PrincipalObjectId, $RoleName)
  Write-FakeCall 'Set-AdminPowerAppConnectorRoleAssignment' $PSBoundParameters
  if (-not $global:currentSession) { throw 'fake module: not signed in' }
}
Export-ModuleMember -Function Add-PowerAppsAccount, Get-DlpPolicy, Set-AdminPowerAppConnectorRoleAssignment
