param([string]$Python = 'python')
$ErrorActionPreference = 'Stop'
$layaRoot = Split-Path $PSScriptRoot -Parent
$layaPython = Join-Path $layaRoot 'runtime\laya-python\python.exe'
$env:USE_TF = '0'
$env:USE_FLAX = '0'
$env:PYTHONUTF8 = '1'
# Python and every package are stored inside this project. The setup interpreter
# is only used to bootstrap pip; normal LumaFlow operation never uses it.
& $Python (Join-Path $PSScriptRoot 'prepare-laya-runtime.py')
if ($LASTEXITCODE -ne 0) { throw '项目内置 Python 创建或校验失败。' }
& $Python -m pip --python $layaPython install --index-url https://download.pytorch.org/whl/cu128 'torch==2.10.0+cu128'
if ($LASTEXITCODE -ne 0) { throw '项目内置 PyTorch 安装失败。' }
& $Python -m pip --python $layaPython install --only-binary=:all: 'laya==0.4.27' 'transformers==5.22.2' 'huggingface_hub==2.4.0' 'safetensors==0.8.0' 'tokenizers==0.23.3'
if ($LASTEXITCODE -ne 0) { throw '官方 Laya 安装失败。' }
& $Python -m pip --python $layaPython check
if ($LASTEXITCODE -ne 0) { throw '项目内置模型依赖检查失败。' }
& $Python (Join-Path $PSScriptRoot 'download-laya.py')
if ($LASTEXITCODE -ne 0) { throw '官方中文模型下载或校验失败。' }
& (Join-Path $layaRoot 'runtime\node.exe') (Join-Path $PSScriptRoot 'install-laya-navigation.mjs') (Join-Path $layaRoot 'app\resources\native\win32-local')
if ($LASTEXITCODE -ne 0) { throw '微信聊天选择模块接入失败。' }
Write-Output 'Laya 已安装。重启 LumaFlow 后会在后台预热；模型就绪后自动使用本地判断。'
