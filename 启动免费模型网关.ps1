$ErrorActionPreference = 'Stop'
$gatewayAppRoot = $PSScriptRoot
$gatewayReady = $false
try {
    $gatewayStatus = Invoke-RestMethod -Uri 'http://127.0.0.1:31415/api/auth/status' -TimeoutSec 2
    $gatewayReady = $gatewayStatus.desktop -eq $true
} catch {}
if (-not $gatewayReady) {
    Start-Process -FilePath (Join-Path $gatewayAppRoot 'gateway\app\FreeLLMAPI.exe') -WorkingDirectory (Join-Path $gatewayAppRoot 'gateway\app') -WindowStyle Hidden | Out-Null
    $gatewayDeadline = [DateTime]::UtcNow.AddSeconds(20)
    do {
        Start-Sleep -Milliseconds 400
        try { $gatewayStatus = Invoke-RestMethod -Uri 'http://127.0.0.1:31415/api/auth/status' -TimeoutSec 2; $gatewayReady = $gatewayStatus.desktop -eq $true } catch {}
    } until ($gatewayReady -or [DateTime]::UtcNow -gt $gatewayDeadline)
}
if (-not $gatewayReady) { throw '免费模型网关未能启动，请检查 FreeLLMAPI 窗口。' }
