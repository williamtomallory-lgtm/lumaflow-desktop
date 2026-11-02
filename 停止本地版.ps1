$localStopRoot = $PSScriptRoot
$localAppExecutable = Join-Path $localStopRoot 'app\LumaFlow.exe'
$localAppProcesses = @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq $localAppExecutable })
foreach ($localAppProcess in $localAppProcesses) { Stop-Process -Id $localAppProcess.ProcessId -Force -ErrorAction SilentlyContinue }
$localServerProcesses = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -like ('*' + (Join-Path $localStopRoot 'server\app-server.mjs') + '*') })
foreach ($localServerProcess in $localServerProcesses) { Stop-Process -Id $localServerProcess.ProcessId -Force -ErrorAction SilentlyContinue }
