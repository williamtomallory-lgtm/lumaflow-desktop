[CmdletBinding()]
param(
  [string]$RunnerDirectory = 'D:\LumaFlow-Desktop-v0.6\.local-data\github-runner',
  [Parameter(Mandatory = $true)][string]$RunnerArchive,
  [Parameter(Mandatory = $true)][string]$ExpectedSha256,
  [string]$RunnerName = "$env:COMPUTERNAME-lumaflow",
  [string]$TaskName = 'LumaFlow GitHub updater'
)

$ErrorActionPreference = 'Stop'
$repositoryUrl = 'https://github.com/williamtomallory-lgtm/lumaflow-desktop'
$archive = (Resolve-Path -LiteralPath $RunnerArchive).Path
$actualSha256 = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actualSha256 -ne $ExpectedSha256.ToLowerInvariant()) {
  throw "Runner archive SHA-256 mismatch. Expected $ExpectedSha256, got $actualSha256."
}
$directory = [IO.Path]::GetFullPath($RunnerDirectory)
New-Item -ItemType Directory -Force -Path $directory | Out-Null
$marker = Join-Path $directory '.runner'
if (Test-Path -LiteralPath $marker) {
  throw "A GitHub runner is already configured at $directory. Remove it from GitHub first if you intend to replace it."
}
Expand-Archive -LiteralPath $archive -DestinationPath $directory -Force
$config = Join-Path $directory 'config.cmd'
$run = Join-Path $directory 'run.cmd'
if (-not (Test-Path -LiteralPath $config) -or -not (Test-Path -LiteralPath $run)) {
  throw 'The runner archive does not contain config.cmd and run.cmd.'
}

Write-Host 'Enter the short-lived repository runner token from GitHub. It is passed to config.cmd once and is not written by this script.'
$secureToken = Read-Host 'Runner registration token' -AsSecureString
$tokenPtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
try {
  $plainToken = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenPtr)
  $env:ACTIONS_RUNNER_INPUT_TOKEN = $plainToken
  $arguments = @('--unattended', '--url', $repositoryUrl, '--name', $RunnerName, '--labels', 'self-hosted,Windows,X64,lumaflow-updater', '--work', '_work')
  $result = Start-Process -FilePath $config -ArgumentList $arguments -WorkingDirectory $directory -Wait -PassThru -NoNewWindow
  if ($result.ExitCode -ne 0) { throw "GitHub runner registration failed with exit code $($result.ExitCode)." }
} finally {
  if ($tokenPtr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenPtr) }
  $plainToken = $null
  Remove-Item Env:ACTIONS_RUNNER_INPUT_TOKEN -ErrorAction SilentlyContinue
}

# Run in the signed-in user's session so LumaFlow can close normally and show
# a user confirmation instead of being killed from Session 0.
$wrapper = Join-Path $directory 'run-hidden.ps1'
Set-Content -LiteralPath $wrapper -Encoding UTF8 -Value @"
Set-Location -LiteralPath '$directory'
Start-Process -WindowStyle Hidden -FilePath 'cmd.exe' -ArgumentList '/d', '/c', ('"$run"') -Wait
"@
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $wrapper + '"')
$trigger = New-ScheduledTaskTrigger -AtLogOn -User ([Security.Principal.WindowsIdentity]::GetCurrent().Name)
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 100 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$taskResult = Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force
Start-ScheduledTask -TaskName $TaskName
Write-Host "Runner registered with label lumaflow-updater. It will start at the next interactive logon."
