$ErrorActionPreference = 'Stop'
$localAppRoot = $PSScriptRoot
New-Item -ItemType Directory -Force -Path (Join-Path $localAppRoot 'logs') | Out-Null
if (Test-Path -LiteralPath (Join-Path $localAppRoot 'data\build-in-progress.json')) { throw 'LumaFlow 正在更新，请稍后再次启动。' }
$localNode = $env:LUMAFLOW_NODE
if (-not $localNode -and (Test-Path -LiteralPath (Join-Path $localAppRoot 'runtime\node.exe'))) { $localNode = Join-Path $localAppRoot 'runtime\node.exe' }
if (-not $localNode) {
    $localNodeCommand = Get-Command node -ErrorAction SilentlyContinue
    if ($localNodeCommand) { $localNode = $localNodeCommand.Source }
    else { $localNode = Join-Path (Split-Path $localAppRoot -Parent) 'rea-runtime\node-v24.22.2-win-x64\node.exe' }
}
if (-not (Test-Path -LiteralPath $localNode)) { throw '请安装 Node.js 24，或通过 LUMAFLOW_NODE 设置 Node 路径。' }
$localServerUrl = 'http://127.0.0.1:18745/local/health'
if (Test-Path -LiteralPath (Join-Path $localAppRoot '.local-data\our-free-model\source\packages\standalone\service.mjs')) {
    $ofmScript = Join-Path $localAppRoot 'scripts\our-free-model.mjs'
    & $localNode $ofmScript status 2>$null
    if ($LASTEXITCODE -ne 0) {
        Start-Process -FilePath $localNode -ArgumentList @('"' + $ofmScript + '"', 'start') -WorkingDirectory $localAppRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $localAppRoot 'logs\our-free-model-output.log') -RedirectStandardError (Join-Path $localAppRoot 'logs\our-free-model-error.log') | Out-Null
    }
}
& (Join-Path $localAppRoot '启动免费模型网关.ps1')
$localServerRunning = $false
try {
    $localHealth = Invoke-RestMethod -Uri $localServerUrl -TimeoutSec 2
    $localServerRunning = $localHealth.status -eq $true -and $localHealth.data.local_only -eq $true -and $localHealth.data.service -eq 'YiJian Local'
} catch {}
if (-not $localServerRunning) {
    Start-Process -FilePath $localNode -ArgumentList @('"' + (Join-Path $localAppRoot 'server\app-server.mjs') + '"') -WorkingDirectory $localAppRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $localAppRoot 'logs\server-output.log') -RedirectStandardError (Join-Path $localAppRoot 'logs\server-error.log') | Out-Null
    $localStartDeadline = [DateTime]::UtcNow.AddSeconds(15)
    do {
        Start-Sleep -Milliseconds 300
        try { $localHealth = Invoke-RestMethod -Uri $localServerUrl -TimeoutSec 2; $localServerRunning = $localHealth.status -eq $true -and $localHealth.data.local_only -eq $true -and $localHealth.data.service -eq 'YiJian Local' } catch {}
    } until ($localServerRunning -or [DateTime]::UtcNow -gt $localStartDeadline)
}
if (-not $localServerRunning) { throw ('本地服务未能启动，请查看 ' + (Join-Path $localAppRoot 'logs') + '。') }
& $localNode (Join-Path $localAppRoot 'scripts\configure-gateway.mjs') | Out-Null
if ($LASTEXITCODE -ne 0) { throw '云端模型网关连接失败，请查看模型设置。' }
$env:YIJIAN_LOCAL_TOKEN = (Get-Content -LiteralPath (Join-Path $localAppRoot 'data\local-token.txt') -Raw).Trim()
$env:YIJIAN_API_SERVER_URL = 'http://127.0.0.1:18745'
Start-Process -FilePath (Join-Path $localAppRoot 'app\LumaFlow.exe') -WorkingDirectory (Join-Path $localAppRoot 'app') | Out-Null
