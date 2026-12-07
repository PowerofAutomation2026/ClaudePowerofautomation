# Shared by Install-AzureTerraformMcp.ps1, Deploy-AzureTerraformMcp.ps1 and Test-TerraformMcp.ps1 (dot-sourced).
# One way to call the Azure CLI: stdout only, throw on failure with what the command printed, a plain-language
# explanation for the usual causes, a private extension folder, and one decision about how az is started.

function Remove-CliNoise([string] $Text) {
  # The CLI draws a "/ Running .." spinner on stderr while it waits for Azure (one carriage return per tick, no line
  # ends) and uses ANSI colour codes: hundreds of them would bury the one line that matters.
  $t = $Text -replace '\x1b\[[0-9;]*[A-Za-z]', ''
  $t = $t -replace '(?:\r?[/|\\-] Running \.\.)+', ''
  $t -replace '\r(?!\n)', "`n"
}
function Hide-Secrets([string] $Text) {
  $t = $Text -replace '(?i)(--(?:client-)?(?:secret|password)\s+|(?:client_secret|clientsecret|password|pwd|sig|sharedKey|logs-workspace-key)\s*[=:]\s*"?|--logs-workspace-key\s+)[^\s"&]+', '$1***'
  $t = $t -replace '(?i)((?:connector-secret|notify-webhook|facade-state-key)=)\S+', '$1***'
  $secretFile = Join-Path (Join-Path $PSScriptRoot 'out') 'connector-client-secret.txt'
  foreach ($file in $secretFile, (Join-Path (Join-Path $PSScriptRoot 'out') 'facade-state-key.txt')) {
    if (Test-Path -LiteralPath $file) { $known = "$(Get-Content -Raw -LiteralPath $file)".Trim(); if ($known.Length -ge 8) { $t = $t.Replace($known, '***') } }
  }
  $t
}
function Format-CliError([string] $Text, [int] $MaxLines = 20) {
  # what a failed command printed: secrets blanked, spinner and empty lines dropped, at most $MaxLines lines.
  # A long text keeps its FIRST and its LAST lines: the last line of a Python traceback is the actual error.
  $t = Hide-Secrets (Remove-CliNoise $Text)
  $lines = @($t -split "\r?\n" | ForEach-Object { $_.TrimEnd() } | Where-Object { $_ })
  if (-not $lines) { return '(the command printed nothing - run it yourself with --debug to see why)' }
  if ($lines.Count -gt $MaxLines) {
    $head = [Math]::Max(1, [int][Math]::Floor($MaxLines / 2)); $tail = [Math]::Max(1, $MaxLines - $head)
    $lines = @($lines | Select-Object -First $head) + "... ($($lines.Count - $head - $tail) lines not shown) ..." + @($lines | Select-Object -Last $tail)
  }
  $lines -join "`n"
}
function Get-Reason($Err) {
  # short, one line, still with what the command said (the explanation lines are left out)
  (Format-CliError ((("$Err" -split "`n") | Where-Object { $_ -notmatch '^(WHAT THIS MEANS|WHAT TO DO|FULL OUTPUT)' }) -join "`n") 3) -replace "`n", ' | '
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
  } elseif ($Text -match '(?i)Failed to provision revision|ContainerAppOperationError|Container crashing|ContainerCrashing|Operation expired') {
    $cause = 'Azure created the container app but its container did not start (or the image could not be pulled).'
    $fix = 'The reason is in the app''s logs:  az containerapp logs show -g <resource group> -n <app> --type system --tail 50   and   --type console --tail 50  . Send those lines to the maintainer; then run the installer again (it continues where it stopped).'
  } elseif ($Text -match '(?i)TasksOperationsNotAllowed|ACR Tasks requests for the registry') {
    $cause = 'This subscription may not build images in Azure Container Registry (ACR Tasks are switched off for free, trial and some credit-based subscriptions).'
    $fix = 'Use a pay-as-you-go or enterprise subscription, or ask Azure support to enable ACR Tasks for this subscription, then run the installer again.'
  } elseif ($Text -match '(?i)The command failed with an unexpected error|Traceback \(most recent call last\)') {
    $cause = 'The Azure CLI itself crashed (the lines below are its internal error, not a refusal by Azure).'
    $fix = 'Update it:  winget upgrade Microsoft.AzureCLI  (or  az upgrade ), open a NEW window and run the installer again. If it happens again, the last line of the trace names the file or module at fault.'
  } elseif ($Text -match '(?i)MaxNumberOf\w*Environments\w*|quota|QuotaExceeded|exceeds? the (maximum|limit)|at capacity|CapacityHeavyUsage|SkuNotAvailable|not available in (this |the )?(region|location)') {
    $cause = 'An Azure limit of this subscription or region was reached (quota), or the region cannot take this kind of resource right now.'
    $fix = 'The line below names the limit. Delete what you no longer need or choose another region (start the installer again and answer the region question differently), or ask for a higher limit in the Azure portal > Quotas.'
  }
  if ($cause) { "WHAT THIS MEANS: $cause`nWHAT TO DO: $fix" } else { '' }
}

# ---- how az is started --------------------------------------------------------------------------------------------
# On Windows "az" is az.cmd, a two-line batch file that runs  "<CLI>\python.exe" -IBm azure.cli %*  . Going through it
# is what every az user does, and it is what ran stages 1-4 of this deployment on a real machine - so it is the
# DEFAULT. Its weakness is cmd.exe: an argument with & | < > ^ ( ) outside quotes, with % or ", or ending in a
# backslash after a blank is changed or cut before the CLI sees it. Only a call with such an argument is started as
# python.exe directly, and only after that way has proved itself on this machine (Test-AzPython: same CLI, same
# extensions folder, same sign-in, and an argument full of special characters arrives unchanged).
#   AZTFMCP_AZ_VIA_PYTHON=1  every call through python.exe (when the self-test passes)
#   AZTFMCP_AZ_VIA_CMD=1     never python.exe
$script:AzLauncher = $null      # path of az / az.cmd
$script:AzPython = $null        # $null = not looked at yet, '' = not usable, else the path of the CLI's python.exe
$script:AzPythonWhy = ''
$script:AzOnWindows = [bool]$IsWindows
$script:AzCmdWarned = $false
$script:AzNoFailureFile = $false
function Get-AzLauncher {
  if (-not $script:AzLauncher) { $script:AzLauncher = (Get-Command az -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source }
  $script:AzLauncher
}
function Test-CmdUnsafeArgument([string] $Argument) {
  # $true when cmd.exe (az.cmd) would not hand this argument to the CLI unchanged. PowerShell puts quotes around an
  # argument with a blank; inside quotes & | < > ^ ( ) are safe.
  if ($Argument -match '["%\r\n]') { return $true }
  if ($Argument -match '\s') { return ($Argument -match '\\$') }
  $Argument -match '[&|<>^()]'
}
function Invoke-AzRaw([string[]] $Prefix, [object[]] $Arguments) {
  # @{ code; out; err } - stdout and stderr apart; stdin is empty, so a CLI that asks a question fails instead of
  # waiting for an answer nobody sees. Native stderr never becomes a PowerShell error here.
  $exe = $Prefix[0]; $first = @($Prefix | Select-Object -Skip 1)
  $previous = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $PSNativeCommandUseErrorActionPreference = $false      # local to this function (PowerShell 7.3+; harmless before)
  try { $all = $null | & $exe @first @Arguments 2>&1; $code = $LASTEXITCODE } finally { $ErrorActionPreference = $previous }
  @{ code = $code
     out = (@($all | Where-Object { $_ -isnot [System.Management.Automation.ErrorRecord] } | ForEach-Object { "$_" }) -join "`n")
     err = (@($all | Where-Object { $_ -is [System.Management.Automation.ErrorRecord] } | ForEach-Object { "$_" }) -join "`n") }
}
function Test-AzPython([string] $Python, [string] $Launcher) {
  # '' when "<python.exe> -IBm azure.cli" is a full replacement for az.cmd on this machine, else the reason.
  $py = @($Python, '-IBm', 'azure.cli')
  try {
    # (c) an argument with every character cmd.exe damages comes back unchanged (JMESPath literal, no network)
    $probe = 'a b & c | d < e > f ^ g % h ( i ) "j" \'
    $literal = '`"' + $probe.Replace('\', '\\').Replace('"', '\"') + '"`'
    $r = Invoke-AzRaw $py @('version', '--query', $literal, '-o', 'tsv')
    if ($r.code -ne 0) { return "python.exe -IBm azure.cli does not start (exit $($r.code))" }
    if ($r.out.Trim() -cne $probe) { return 'an argument with special characters does not arrive unchanged' }
    # (b) same CLI and same extensions as az.cmd sees (AZURE_EXTENSION_DIR is honoured the same way)
    $viaPy = Invoke-AzRaw $py @('version', '-o', 'json'); $viaCmd = Invoke-AzRaw @($Launcher) @('version', '-o', 'json')
    if ($viaPy.code -ne 0 -or (($viaPy.out -replace '\s', '') -cne ($viaCmd.out -replace '\s', ''))) { return 'it reports another CLI version or other extensions than az.cmd' }
    # (a) same sign-in cache: both name the same subscription (or both are signed out)
    $viaPy = Invoke-AzRaw $py @('account', 'show', '--query', 'id', '-o', 'tsv'); $viaCmd = Invoke-AzRaw @($Launcher) @('account', 'show', '--query', 'id', '-o', 'tsv')
    if (($viaPy.code -eq 0) -ne ($viaCmd.code -eq 0) -or $viaPy.out.Trim() -ne $viaCmd.out.Trim()) { return 'it does not see the same Azure sign-in as az.cmd' }
    ''
  } catch { "self-test failed: $_" }
}
function Get-AzPython {
  # path of the CLI's own python.exe when it is usable instead of az.cmd, else ''. Looked at once.
  if ($null -ne $script:AzPython) { return $script:AzPython }
  $script:AzPython = ''
  $launcher = Get-AzLauncher
  if (-not $script:AzOnWindows -or $launcher -notmatch '(?i)\.(cmd|bat)$') { $script:AzPythonWhy = 'az is not a batch file here'; return '' }
  if ($env:AZTFMCP_AZ_VIA_CMD) { $script:AzPythonWhy = 'AZTFMCP_AZ_VIA_CMD is set'; return '' }
  $python = Join-Path (Split-Path (Split-Path $launcher)) 'python.exe'      # <CLI>\wbin\az.cmd -> <CLI>\python.exe
  if (-not (Test-Path -LiteralPath $python)) { $script:AzPythonWhy = "no python.exe next to the Azure CLI ($python)"; return '' }
  $why = Test-AzPython $python $launcher
  if ($why) { $script:AzPythonWhy = $why; return '' }
  if (-not $env:AZ_INSTALLER) { $env:AZ_INSTALLER = 'MSI' }      # az.cmd sets it; the CLI only reports it
  $script:AzPython = $python
  $python
}
function Resolve-AzCommand([object[]] $Arguments = @()) {
  # the command line prefix for this call: @('...\az.cmd') or @('...\python.exe', '-IBm', 'azure.cli')
  $launcher = Get-AzLauncher
  if (-not $script:AzOnWindows -or $launcher -notmatch '(?i)\.(cmd|bat)$' -or $env:AZTFMCP_AZ_VIA_CMD) { return @($launcher) }
  $unsafe = @($Arguments | Where-Object { Test-CmdUnsafeArgument "$_" }).Count -gt 0
  if ($unsafe -or $env:AZTFMCP_AZ_VIA_PYTHON) {
    $python = Get-AzPython
    if ($python) { return @($python, '-IBm', 'azure.cli') }
    if ($unsafe -and -not $script:AzCmdWarned) {
      $script:AzCmdWarned = $true
      Write-Warning "An az argument contains characters that cmd.exe (az.cmd) may change, and the CLI's python.exe cannot be used instead ($($script:AzPythonWhy)). If the next step fails, that is why."
    }
  }
  @($launcher)
}
function Save-AzFailure([string] $Text) {
  # the complete output of a failed az call, secrets blanked, next to the installer log. Returns the path or ''.
  if ($script:AzNoFailureFile) { return '' }
  try {
    $dir = if ($env:AZTFMCP_LOG_DIR) { $env:AZTFMCP_LOG_DIR } else { Join-Path $PSScriptRoot '.deploy-logs' }
    New-Item -ItemType Directory -Force $dir | Out-Null
    $file = Join-Path $dir ("az-error-{0}.txt" -f (Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
    Set-Content -LiteralPath $file -Value (Hide-Secrets (Remove-CliNoise $Text)) -Encoding utf8
    $file
  } catch { '' }
}
function Invoke-AzCli {
  # Runs az, throws on a non-zero exit code, returns stdout only (warnings on stderr never end up in values).
  $prefix = @(Resolve-AzCommand $args)
  $r = Invoke-AzRaw $prefix $args
  # The CLI loads its command modules in parallel threads when its command index is missing or outdated (first call
  # after an install / upgrade, or after the extensions folder changed) and sometimes one module loses that race:
  # "Error loading command module '<x>': deadlock detected by _ModuleLock" and then "'<x>' is misspelled or not
  # recognized". The index is rebuilt by that very call, so the same command works when it is run again.
  for ($again = 1; $again -le 2 -and $r.code -ne 0 -and "$($r.err)`n$($r.out)" -match '(?i)Error loading command module|deadlock detected by _ModuleLock'; $again++) {
    $r = Invoke-AzRaw $prefix $args
  }
  if ($r.code -ne 0) {
    $text = "$($r.err)`n$($r.out)"
    $advice = Get-ErrorAdvice $text
    $shown = Hide-Secrets (@($args | Select-Object -First 4 | ForEach-Object { "$_" }) -join ' ')
    $file = Save-AzFailure "az $(Hide-Secrets (@($args | ForEach-Object { "$_" }) -join ' '))`nstarted as: $($prefix -join ' ')`nexit code: $($r.code)`n`n$text"
    throw "az $shown ... failed (exit $($r.code)):`n$(if ($advice) { "$advice`n" })$(Format-CliError $text)$(if ($file) { "`nFULL OUTPUT: $file" })"
  }
  $r.out.Trim()
}
function Test-AzCli {
  # $true when the az command succeeds (used for "does it exist?" checks). Never throws, leaves no az-error file.
  $before = $script:AzNoFailureFile; $script:AzNoFailureFile = $true
  try { Invoke-AzCli @args | Out-Null; $true } catch { $false } finally { $script:AzNoFailureFile = $before }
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
