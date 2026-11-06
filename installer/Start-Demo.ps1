param([switch]$NoWindow, [switch]$SkipModelSetup)
$ErrorActionPreference = 'Stop'
$demoRoot = $PSScriptRoot
$logRoot = Join-Path $demoRoot 'logs'
New-Item -ItemType Directory -Force -Path $logRoot | Out-Null
$launchLock = [Threading.Mutex]::new($false, 'Local\LumaFlowDemoV06Launcher')
if (-not $launchLock.WaitOne(0)) { exit 0 }
try {
    $nodePath = Join-Path $demoRoot 'runtime\node.exe'
    if (-not (Test-Path -LiteralPath $nodePath)) { throw '运行文件缺失，请重新安装 LumaFlow 客户演示版。' }
    $statePath = Join-Path $demoRoot 'data\local-state.json'
    if (-not (Test-Path -LiteralPath $statePath)) {
        New-Item -ItemType Directory -Force -Path (Join-Path $demoRoot 'data') | Out-Null
        foreach ($folder in @('files', 'imports')) {
            Copy-Item -LiteralPath (Join-Path $demoRoot ('seed-data\' + $folder)) -Destination (Join-Path $demoRoot 'data') -Recurse -Force
        }
        Copy-Item -LiteralPath (Join-Path $demoRoot 'seed-data\local-state.json') -Destination $statePath
    }
    $gatewayUrl = 'http://127.0.0.1:31435'
    $serviceUrl = 'http://127.0.0.1:18765'
    $gatewayReady = $false
    try { $gatewayReady = (Invoke-RestMethod ($gatewayUrl + '/api/auth/status') -TimeoutSec 2).desktop -eq $true } catch {}
    if (-not $gatewayReady) {
        $gatewayProcess = Start-Process -FilePath (Join-Path $demoRoot 'gateway\app\FreeLLMAPI.exe') -WorkingDirectory (Join-Path $demoRoot 'gateway\app') -WindowStyle Hidden -PassThru
        $gatewayDeadline = [DateTime]::UtcNow.AddSeconds(50)
        do {
            Start-Sleep -Milliseconds 400
            try { $gatewayReady = (Invoke-RestMethod ($gatewayUrl + '/api/auth/status') -TimeoutSec 2).desktop -eq $true } catch {}
        } until ($gatewayReady -or [DateTime]::UtcNow -gt $gatewayDeadline)
    }
    if (-not $gatewayReady) { throw '模型服务尚未就绪。请稍后重新打开演示版，或查看 logs 文件夹。' }
    $serviceReady = $false
    try { $health = Invoke-RestMethod ($serviceUrl + '/local/health') -TimeoutSec 2; $serviceReady = $health.data.edition -eq 'customer-demo' -and $health.data.version -eq '0.6.0' } catch {}
    if (-not $serviceReady) {
        $serviceProcess = Start-Process -FilePath $nodePath -ArgumentList @('"' + (Join-Path $demoRoot 'server\app-server.mjs') + '"') -WorkingDirectory $demoRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logRoot 'server-output.log') -RedirectStandardError (Join-Path $logRoot 'server-error.log') -PassThru
        $serviceDeadline = [DateTime]::UtcNow.AddSeconds(20)
        do {
            Start-Sleep -Milliseconds 250
            try { $health = Invoke-RestMethod ($serviceUrl + '/local/health') -TimeoutSec 2; $serviceReady = $health.data.edition -eq 'customer-demo' -and $health.data.version -eq '0.6.0' } catch {}
        } until ($serviceReady -or [DateTime]::UtcNow -gt $serviceDeadline)
    }
    if (-not $serviceReady) { throw '演示服务启动失败，请检查 logs 文件夹。你的原有工作版本未被修改。' }
    if (-not $SkipModelSetup) {
        & $nodePath (Join-Path $demoRoot 'scripts\configure-gateway.mjs') *> (Join-Path $logRoot 'model-setup.log')
        # Knowledge browsing must remain available when upstream model setup is temporarily offline.
        if ($LASTEXITCODE -ne 0) { '模型配置暂未完成；可先浏览知识库，联网后在模型与 API 页面配置。' | Add-Content -LiteralPath (Join-Path $logRoot 'model-setup.log') -Encoding utf8 }
    }
    if (-not $NoWindow) {
        $env:YIJIAN_LOCAL_TOKEN = (Get-Content -LiteralPath (Join-Path $demoRoot 'data\local-token.txt') -Raw).Trim()
        $env:YIJIAN_API_SERVER_URL = $serviceUrl
        Start-Process -FilePath (Join-Path $demoRoot 'app\LumaFlow.exe') -WorkingDirectory (Join-Path $demoRoot 'app') | Out-Null
    }
} catch {
    $_.Exception.Message | Out-File -LiteralPath (Join-Path $logRoot 'startup-error.log') -Encoding utf8
    if (-not $NoWindow) {
        Add-Type -AssemblyName PresentationFramework
        [Windows.MessageBox]::Show($_.Exception.Message, 'LumaFlow 客户演示版', 'OK', 'Warning') | Out-Null
    }
    exit 1
} finally {
    $launchLock.ReleaseMutex()
    $launchLock.Dispose()
}
