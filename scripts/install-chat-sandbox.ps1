param([string]$PipPython)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$runtime = Join-Path $root 'runtime/code-sandbox'
$wasmDir = Join-Path $runtime 'cpython'
$Python = Join-Path $root 'runtime/laya-python/python.exe'
if (!(Test-Path -LiteralPath $Python)) { throw '请先安装 LumaFlow 桌面版的 Python 运行组件。' }
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
if (!(Test-Path -LiteralPath (Join-Path $wasmDir 'python.wasm')) -or
    !(Test-Path -LiteralPath (Join-Path $wasmDir 'lib/python3.15'))) {
    $archive = Join-Path $runtime 'cpython-3.15.2-download.zip'
    try {
        Invoke-WebRequest -Uri 'https://github.com/brettcannon/cpython-wasi-build/releases/download/v3.15.2/python-3.15.2-wasi_sdk-33.zip' -OutFile $archive -TimeoutSec 60
        if ((Get-FileHash -LiteralPath $archive).Hash -ne 'B8A63559C56760BBDC310DEDB74FD69D10BCBAFAE26B705BEA0AD353AD256888') {
            throw 'CPython WASI 下载完整性校验失败。'
        }
        Expand-Archive -LiteralPath $archive -DestinationPath $wasmDir -Force
    } finally {
        if (Test-Path -LiteralPath $archive) { Remove-Item -LiteralPath $archive }
    }
}
if (!$PipPython) {
    $PipPython = $Python
    & $PipPython -m pip --version *> $null
    if ($LASTEXITCODE -ne 0) { $PipPython = (Get-Command python -CommandType Application).Source }
}
$engine = Join-Path $runtime 'engine'
if (!(Test-Path -LiteralPath (Join-Path $engine 'wasmtime-51.0.0.dist-info'))) {
    & $PipPython -m pip install --only-binary=:all: --no-deps --disable-pip-version-check --target $engine 'wasmtime==51.0.0'
    if ($LASTEXITCODE -ne 0) { throw 'Wasmtime 安装失败。' }
}
'print(6 * 7)' | & $Python -I -B (Join-Path $root 'server/chat-sandbox-python.py')
if ($LASTEXITCODE -ne 0) { throw 'Python 虚拟环境自检失败。' }
