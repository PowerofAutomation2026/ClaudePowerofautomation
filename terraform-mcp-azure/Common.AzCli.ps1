# Shared by Install-AzureTerraformMcp.ps1, Deploy-AzureTerraformMcp.ps1 and Test-TerraformMcp.ps1 (dot-sourced).
# One way to call the Azure CLI: stdout only, throw on failure with what the command printed, a plain-language
# explanation for the usual causes, a private extension folder, and no cmd.exe between PowerShell and the CLI.

function Format-CliError([string] $Text, [int] $MaxLines = 20) {
  # what a failed command printed: secrets blanked, empty lines dropped, at most $MaxLines lines
  $t = $Text -replace '(?i)(--(?:client-)?(?:secret|password)\s+|(?:client_secret|clientsecret|password|pwd|sig)\s*[=:]\s*"?)[^\s"&]+', '$1***'
  $secretFile = Join-Path (Join-Path $PSScriptRoot 'out') 'connector-client-secret.txt'
  if (Test-Path $secretFile) { $known = "$(Get-Content -Raw $secretFile)".Trim(); if ($known.Length -ge 8) { $t = $t.Replace($known, '***') } }
  $lines = @($t -split "\r?\n" | ForEach-Object { $_.TrimEnd() } | Where-Object { $_ })
  if (-not $lines) { return '(the command printed nothing - run it yourself with --debug to see why)' }
  if ($lines.Count -gt $MaxLines) { $lines = @($lines | Select-Object -First $MaxLines) + "... ($($lines.Count - $MaxLines) more lines not shown)" }
  $lines -join "`n"
}
function Get-Reason($Err) {
  # short, one line, still with what the command said (the explanation lines are left out)
  (Format-CliError ((("$Err" -split "`n") | Where-Object { $_ -notmatch '^(WHAT THIS MEANS|WHAT TO DO)' }) -join "`n") 3) -replace "`n", ' | '
}
function Get-ErrorAdvice([string] $Text) {
  # Plain-language cause and exact fix for errors that are not about our arguments. Empty when nothing is recognised.
  $extDir = if ($env:AZURE_EXTENSION_DIR) { $env:AZURE_EXTENSION_DIR } elseif ($IsWindows) { Join-Path $HOME '.azure\cliextensions' } else { '~/.azure/cliextensions' }
  $cause, $fix = $null, $null
  if ($Text -match '(?i)PermissionError|\[Errno 13\]|Access is denied') {
    $cause = "The Azure CLI cannot read one of its own files (usually its extensions folder: $extDir). The folder was created by another user or an elevated window, or a virus scanner / OneDrive / a hung az process holds it."
    $fix = "Close other az and PowerShell windows. Then repair the folder:  takeown /f `"$extDir`" /r /d y   and   icacls `"$extDir`" /grant `"`${env:USERNAME}:(OI)(CI)F`" /t   - or delete it:  Remove-Item -Recurse -Force `"$extDir`"  . Run the installer again."
  } elseif ($Text -match '(?i)SSLError|CERTIFICATE_VERIFY_FAILED|certificate verify failed') {
    $cause = 'The TLS certificate of an Azure endpoint was not accepted: your network inspects HTTPS traffic (company proxy) and the Azure CLI does not know the company root certificate.'
    $fix = 'Export the company root certificate as .pem and set  $env:REQUESTS_CA_BUNDLE = "C:\path\company-root.pem"  (and HTTPS_PROXY if you use a proxy), then run the installer again. Do NOT turn certificate checks off.'
  } elseif ($Text -match '(?i)ConnectionError|Max retries exceeded|ProxyError|getaddrinfo failed|Name or service not known|Connection aborted|timed out') {
    $cause = 'The Azure CLI could not reach an Azure endpoint (network, proxy or firewall).'
    $fix = 'Check the internet connection / proxy (HTTPS_PROXY). Needed hosts: login.microsoftonline.com, management.azure.com, graph.microsoft.com, *.azurecr.io, *.blob.core.windows.net. Then run the installer again - it continues where it stopped.'
  } elseif ($Text -match "(?i)AADSTS\d+|az login|InteractionRequired|token.{0,20}expired|refresh token|No subscription found") {
    $cause = 'The Azure sign-in is missing, expired or needs a new multi-factor sign-in.'
    $fix = 'Run  az login  (add  --tenant <tenant id>  if you work in several tenants), then run the installer again.'
  } elseif ($Text -match '(?i)AuthorizationFailed|does not have authorization|Insufficient privileges|Authorization_RequestDenied|\bForbidden\b') {
    $cause = 'Your account is not allowed to do this step.'
    $fix = 'Azure resources: you need Owner (or Contributor + User Access Administrator) on the subscription. Entra ID: Application Administrator (apps) / Groups Administrator (groups). Get the role, sign in again (az login), run the installer again.'
  } elseif ($Text -match '(?i)InvalidTemplate|InvalidTemplateDeployment') {
    $cause = 'Azure refused a deployment template that ships with this package.'
    $fix = 'This is a defect in the package, not in your setup: send the lines below to the maintainer. To finish without it, re-run without the option of this step (for example monitoring: "enableMonitoring": false).'
  } elseif ($Text -match '(?i)The command failed with an unexpected error|Traceback \(most recent call last\)') {
    $cause = 'The Azure CLI itself crashed (the lines below are its internal error, not a refusal by Azure).'
    $fix = 'Update it:  winget upgrade Microsoft.AzureCLI  (or  az upgrade ), open a NEW window and run the installer again. If it happens again, the last line of the trace names the file or module at fault.'
  }
  if ($cause) { "WHAT THIS MEANS: $cause`nWHAT TO DO: $fix" } else { '' }
}

$script:AzCommand = $null
function Resolve-AzCommand {
  # On Windows "az" is az.cmd: every argument goes through cmd.exe, which damages & | ^ % < > and cuts command lines at
  # 8191 characters. az.cmd only runs "<CLI>\python.exe -IBm azure.cli <arguments>", so that is called directly when
  # it works (self-test). AZTFMCP_AZ_VIA_CMD=1 keeps the old way.
  if ($script:AzCommand) { return $script:AzCommand }
  $exe = (Get-Command az -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
  $script:AzCommand = @($exe)
  if ($IsWindows -and $exe -match '(?i)\.cmd$' -and -not $env:AZTFMCP_AZ_VIA_CMD) {
    $python = Join-Path (Split-Path (Split-Path $exe)) 'python.exe'
    if (Test-Path $python) {
      try {
        $previous = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
        try { $out = $null | & $python -IBm azure.cli version -o json 2>&1 } finally { $ErrorActionPreference = $previous }
        if ($LASTEXITCODE -eq 0 -and "$out" -match 'azure-cli') {
          if (-not $env:AZ_INSTALLER) { $env:AZ_INSTALLER = 'MSI' }
          $script:AzCommand = @($python, '-IBm', 'azure.cli')
        }
      } catch { }
    }
  }
  $script:AzCommand
}
function Invoke-AzCli {
  # Runs az, throws on a non-zero exit code, returns stdout only (warnings on stderr never end up in values).
  # stdin is empty: a CLI that asks a question fails instead of waiting for an answer nobody sees.
  $cmd = @(Resolve-AzCommand); $exe = $cmd[0]; $first = @($cmd | Select-Object -Skip 1)
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { $all = $null | & $exe @first @args 2>&1 } finally { $ErrorActionPreference = $previous }
  $code = $LASTEXITCODE
  $stdout = @($all | Where-Object { $_ -isnot [System.Management.Automation.ErrorRecord] }) -join "`n"
  if ($code -ne 0) {
    $stderr = @($all | Where-Object { $_ -is [System.Management.Automation.ErrorRecord] } | ForEach-Object { "$_" }) -join "`n"
    $advice = Get-ErrorAdvice "$stderr`n$stdout"
    throw "az $($args[0..([Math]::Min(3, $args.Count - 1))] -join ' ') ... failed (exit $code):`n$(if ($advice) { "$advice`n" })$(Format-CliError "$stderr`n$stdout")"
  }
  $stdout.Trim()
}
function Test-AzCli {
  # $true when the az command succeeds (used for "does it exist?" checks). Never throws.
  try { Invoke-AzCli @args | Out-Null; $true } catch { $false }
}

function Initialize-AzExtensionDir {
  # The CLI loads EVERY extension in its extensions folder for every command; one unreadable file there breaks all of
  # them. So these scripts use their own, private extensions folder (config "extension.dir" = AZURE_EXTENSION_DIR,
  # read from the CLI source). The user's own folder (~/.azure/cliextensions) is neither used nor changed.
  # AZTFMCP_EXTENSION_DIR chooses another folder; AZTFMCP_USE_GLOBAL_EXTENSIONS=1 switches this off.
  if ($env:AZTFMCP_USE_GLOBAL_EXTENSIONS) { return }
  $dir = if ($env:AZTFMCP_EXTENSION_DIR) { $env:AZTFMCP_EXTENSION_DIR }
    elseif ($IsWindows -and $env:LOCALAPPDATA) { Join-Path (Join-Path $env:LOCALAPPDATA 'aztfmcp') 'cliextensions' }
    else { Join-Path (Join-Path $HOME '.aztfmcp') 'cliextensions' }
  New-Item -ItemType Directory -Force $dir | Out-Null
  $env:AZURE_EXTENSION_DIR = $dir
}
function Test-ContainerAppCommands {
  # Really loads the command table (and with it every installed extension) - no network, nothing is changed.
  # Returns '' when the container app commands are usable, else the error text.
  try { Invoke-AzCli containerapp env create -h | Out-Null; '' } catch { "$_" }
}
function Repair-AzExtensionDir {
  # empties the private extensions folder (it only ever holds what these scripts installed); $true when it worked
  $dir = $env:AZURE_EXTENSION_DIR
  if (-not $dir -or -not (Test-Path $dir)) { return $false }
  try { Get-ChildItem -LiteralPath $dir -Force | Remove-Item -Recurse -Force -ErrorAction Stop; $true } catch { $false }
}
function Get-ContainerAppReadiness {
  # @{ ok; how; problem }: tries, repairs the private folder once when the CLI cannot read it, tries again.
  $problem = Test-ContainerAppCommands
  $repaired = $false
  if ($problem -match '(?i)PermissionError|\[Errno 13\]|Access is denied|unexpected error') {
    $repaired = Repair-AzExtensionDir
    if ($repaired) { $problem = Test-ContainerAppCommands }
  }
  @{ ok = -not $problem; repaired = $repaired; problem = $problem
     missing = [bool]($problem -match "(?i)misspelled|not recognized|is not in the|not installed|command group 'containerapp'") }
}
