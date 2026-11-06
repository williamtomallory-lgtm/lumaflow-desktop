$ErrorActionPreference = 'Stop'
$demoRoot = [IO.Path]::GetFullPath($PSScriptRoot).TrimEnd('\')
$ownedExecutables = @(
    (Join-Path $demoRoot 'app\LumaFlow.exe'),
    (Join-Path $demoRoot 'gateway\app\FreeLLMAPI.exe'),
    (Join-Path $demoRoot 'runtime\node.exe')
)
# Only this installed demo's executables may be stopped. Never match by process name.
$processes = @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $ownedExecutables -contains $_.ExecutablePath })
foreach ($process in $processes) {
    $running = Get-Process -Id $process.ProcessId -ErrorAction SilentlyContinue
    if ($running -and $running.MainWindowHandle -ne 0) { $null = $running.CloseMainWindow() }
}
Start-Sleep -Milliseconds 1200
foreach ($process in $processes) {
    $current = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $process.ProcessId) -ErrorAction SilentlyContinue
    if ($current.ExecutablePath -and $ownedExecutables -contains $current.ExecutablePath) {
        Stop-Process -Id $current.ProcessId -ErrorAction SilentlyContinue
    }
}
