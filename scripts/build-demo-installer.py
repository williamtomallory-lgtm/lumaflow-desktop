"""Build a customer demo from a released runtime and an allowlisted business-data seed.

Never copy browser profiles, gateway credentials, chat history or the source data directory wholesale.
The compiler and Python wheels are build-time inputs under the ignored installer-tools directory.
"""
from pathlib import Path
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import zipfile
import stat
from datetime import datetime, timezone

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--stage', type=Path, default=root / '.local-data/installer-payload-v06')
parser.add_argument('--prepare-only', action='store_true')
args = parser.parse_args()
stage = args.stage.resolve()
if stage == root or root not in stage.parents or '.local-data' not in stage.parts:
    raise RuntimeError('Build staging must stay within this project .local-data directory')
stage.mkdir(parents=True, exist_ok=True)
tools = root / '.local-data/installer-tools'
delivery = root / 'releases/customer-demo-v0.6.0'
delivery.mkdir(parents=True, exist_ok=True)
release_dir = root / 'releases/v0.6.0'
manifest = json.loads((release_dir / 'RUNTIME-MANIFEST.json').read_text(encoding='utf8'))
runtime = release_dir / 'LumaFlow-v0.6.0-win-x64.zip'
digest = lambda data: hashlib.sha256(data).hexdigest()
released_files = {}

def write(relative, content, bom=False):
    target = stage / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(content, encoding='utf-8-sig' if bom else 'utf8')

with zipfile.ZipFile(runtime) as archive:
    for record in manifest['files']:
        relative = Path(record['path'])
        if relative.is_absolute() or '..' in relative.parts:
            raise RuntimeError('Unsafe runtime member')
        data = archive.read(record['path'])
        if digest(data) != record['sha256']:
            raise RuntimeError('Released runtime checksum mismatch: ' + record['path'])
        target = stage / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        released_files[record['path']] = (target.stat().st_mtime_ns, record)
print('Released runtime verified and staged', flush=True)
subprocess.run([str(stage / 'runtime/node.exe'), str(root / 'scripts/install-wechat-delivery.mjs'),
                str(stage / 'app/resources/native/win32-local')], check=True)
for panel in ['client/background-panel.mjs', 'app/resources/app/out/renderer/assets/lf-workspace/background-panel.mjs']:
    shutil.copyfile(root / 'client/background-panel.mjs', stage / panel)

# Isolate ports consistently across backend, local pages, native bridge and built renderer.
# The released work version remains unchanged; all adaptations are confined to staging.
for folder in ['server', 'client', 'scripts', 'app/resources/app/out', 'app/resources/native/win32-local']:
    for file in (stage / folder).rglob('*'):
        if file.is_file() and file.suffix in {'.mjs', '.js', '.cjs', '.html', '.ps1'}:
            source = file.read_text(encoding='utf-8-sig')
            changed = source.replace('127.0.0.1:18745', '127.0.0.1:18765').replace('127.0.0.1:31415', '127.0.0.1:31435')
            if changed != source:
                file.write_text(changed, encoding='utf-8-sig' if file.suffix == '.ps1' else 'utf8')
server_file = stage / 'server/app-server.mjs'
server_source = server_file.read_text(encoding='utf8')
assert server_source.count('const PORT = 18745;') == 1
server_source = server_source.replace('const PORT = 18745;', 'const PORT = 18765;')
old_python = "executeFile('D:\\\\Anaconda\\\\python.exe',"
assert server_source.count(old_python) == 1, 'Document extraction contract changed'
server_source = server_source.replace(old_python, "executeFile(path.join(rootDirectory, 'runtime', 'python', 'python.exe'),")
server_source = server_source.replace("product: release.product, version: release.version, local_only: true", "product: release.product, version: release.version, edition: 'customer-demo', local_only: true")
server_file.write_text(server_source, encoding='utf8')
main_file = stage / 'app/resources/app/out/main/index.js'
source = main_file.read_text(encoding='utf8')
source = source.replace("app.setName('LumaFlow');", "app.setName('LumaFlow 客户演示版');")
source = source.replace("app.setAppUserModelId('local.lumaflow.desktop');", "app.setAppUserModelId('local.lumaflow.demo');")
main_file.write_text(source, encoding='utf8')

python_root = stage / 'runtime/python'
python_root.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(tools / 'python-embed.zip') as archive:
    archive.extractall(python_root)
pth = next(python_root.glob('python*._pth'))
pth.write_text('python313.zip\n.\nLib/site-packages\nimport site\n', encoding='utf8')
site = python_root / 'Lib/site-packages'
site.mkdir(parents=True, exist_ok=True)
wheels = []
for wheel in sorted((tools / 'wheels').glob('*.whl')):
    with zipfile.ZipFile(wheel) as archive:
        archive.extractall(site)
    wheels.append({'file': wheel.name, 'sha256': digest(wheel.read_bytes())})
subprocess.run([str(python_root / 'python.exe'), '-I', '-c', 'import openpyxl,defusedxml,pypdf; print("Portable document runtime ready")'], check=True)

node = stage / 'runtime/node.exe'
environment = {**os.environ, 'LUMAFLOW_ASAR_MODULE': (root.parent / 'rea-runtime/node_modules/@electron/asar/lib/asar.js').as_uri()}
subprocess.run([str(node), str(root / 'installer/patch-demo-gateway.mjs'), str(stage)], env=environment, check=True)

original = json.loads((root / 'data/local-state.json').read_text(encoding='utf8'))
# Create a fresh state using the real application schema, rather than copying private state.
subprocess.run([str(node), '--input-type=module', '-e', "import {createStore} from './server/store.mjs';createStore('./seed-data');"], cwd=stage, check=True)
state_path = stage / 'seed-data/local-state.json'
seed = json.loads(state_path.read_text(encoding='utf8'))
seed['profile']['display_name'] = '演示用户'
seed['profile']['company_name'] = 'LumaFlow 客户演示'
seed['agents'][0]['name'] = '产品咨询助理'
seed['knowledge'] = original['knowledge']
seed['nextId'] = max([seed['nextId']] + [item['id'] + 1 for item in seed['knowledge']])
for collection in ['requests', 'executions', 'memories', 'tasks', 'debugEvents', 'resources']:
    seed[collection] = []
seed['localChats'] = []
seed['conversationLabels'] = {}
seed['archive'] = {key: [] for key in ['sessions', 'files', 'versions', 'records', 'messages', 'runs']}
for rule in seed['rules']:
    rule.update(reply_mode='allowlist', allow_titles=[], deny_titles=[], self_names=[], group_self_names=[], group_reply_enabled=False)
seed['config']['providers'][0]['apiKey'] = ''
state_path.write_text(json.dumps(seed, ensure_ascii=False, indent=2), encoding='utf8')
# Tokens and client profiles are generated on the customer's computer, never in the seed.
(stage / 'seed-data/local-token.txt').unlink()
for folder in ['files', 'imports']:
    def copy_business(source, destination):
        destination = Path(destination)
        if destination.exists():
            if digest(Path(source).read_bytes()) == digest(destination.read_bytes()):
                return str(destination)
            destination.chmod(stat.S_IWRITE | stat.S_IREAD)
        return shutil.copyfile(source, destination)
    shutil.copytree(root / 'data' / folder, stage / 'seed-data' / folder, dirs_exist_ok=True, copy_function=copy_business)
for document in seed['knowledge']:
    stored = stage / 'seed-data/files' / document['storage_name']
    assert stored.is_file() and digest(stored.read_bytes()) == document['sha256']

for script in ['Start-Demo.ps1', 'Stop-Demo.ps1']:
    shutil.copyfile(root / 'installer' / script, stage / script)
for name in ['启动LumaFlow.ps1', '启动本地版.ps1', '启动免费模型网关.ps1']:
    write(name, "$ErrorActionPreference = 'Stop'\n& (Join-Path $PSScriptRoot 'Start-Demo.ps1')\n", bom=True)
write('停止本地版.ps1', "$ErrorActionPreference = 'Stop'\n& (Join-Path $PSScriptRoot 'Stop-Demo.ps1')\n", bom=True)
# Replace import bookkeeping with a portable business manifest; retain the business files verbatim.
for original_manifest in (stage / 'seed-data/imports').glob('*/manifest.json'):
    original_manifest.chmod(stat.S_IWRITE | stat.S_IREAD)
    original_manifest.write_text(json.dumps({'product': 'LumaFlow', 'edition': 'customer-demo', 'knowledge': [
        {'name': item['file_name'], 'sha256': item['sha256']} for item in seed['knowledge']]}, ensure_ascii=False, indent=2), encoding='utf8')
write('Start-Demo.vbs', '''Option Explicit
Dim shell, fso, base, command
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
base = fso.GetParentFolderName(WScript.ScriptFullName)
command = "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File " & Chr(34) & base & "\\Start-Demo.ps1" & Chr(34)
shell.Run command, 0, False
''')
write('安装前请读.txt', '''LumaFlow 客户演示版 V0.6

Windows 10 / 11，64 位。运行环境已内置，无需安装 Node.js、Python 或本地大模型。

包括：完整产品资料库、三个业务 Excel 原件、原有产品图片和本地检索索引。
不包括：个人 API 密钥、浏览器登录、真实聊天、录屏、旧账号绑定和接待名单。

新数据保存在客户电脑的安装目录 data 文件夹内。演示版使用独立目录和端口。
程序更新保留客户已有数据；卸载默认保留 data 和 logs，需自行备份或删除。

浏览已导入资料无需联网。AI 回复需要网络，免费渠道是否可用取决于服务商；也可配置自己的 API Key。
微信接待需要客户自行登录微信、设置接待范围并启动。初始为人工辅助，不会自动向外发消息。
历史报价仅用于演示和核对，不代表当前售价。原 Excel 的内容与文件名按原样保留。
''', bom=True)
guide = '''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>LumaFlow · 演示指南</title>
<style>body{font:16px/1.8 "Microsoft YaHei UI","Segoe UI",sans-serif;color:#1d2a23;background:#f7f9f8;margin:0}main{max-width:850px;margin:48px auto;padding:40px;background:white;border:1px solid #dce4df;border-radius:16px}h1{font-size:30px;line-height:1.3}h2{font-size:20px;margin-top:32px}a{color:#286044}li{margin:12px 0}.tag{color:#286044;background:#e7f1eb;padding:6px 12px;border-radius:20px}code{font-family:Consolas,monospace;background:#f2f5f3;padding:2px 6px}</style>
<main><span class="tag">客户演示版 · V0.6</span><h1>把对话与工作，放在一起。</h1><p>安装后打开桌面上的“LumaFlow 客户演示版 V0.6”。首次启动会准备模型服务，请稍等片刻。</p>
<h2>建议按这个顺序演示</h2><ol><li><strong>知识库：</strong>查看 1,887 条产品资料和三个 Excel，打开原件核对来源。</li><li><strong>模型与 API：</strong>查看免费渠道状态，或配置客户自己的 API。使用“连接测试”确认文字与视觉能力。</li><li><strong>消息与回复：</strong>首页保持简洁；“对话记录”中可以新建、编辑、重命名和删除独立对话。</li><li><strong>微信接待：</strong>客户自行登录微信，在平台设置里选接待对象。首次使用人工辅助，先检查草稿再发送。</li><li><strong>后台托管：</strong>启动后可最小化 LumaFlow 或放入托盘。微信主窗口需完整露在屏幕上，电脑保持唤醒。</li><li><strong>聊天整理：</strong>接待记录按客户和群聊整理，信息不足时显示待识别，可手工调整并删除本地记录。</li></ol>
<h2>数据保存在哪里</h2><p>本演示版的新聊天、上传资料、模型配置都保存在安装目录的 <code>data</code> 中，运行日志在 <code>logs</code> 中。不会传回开发者的电脑。使用云端模型时，相关请求会发往你选择的模型服务商。</p><p>需要迁移时，先关闭演示版和模型服务，再备份整个安装目录。卸载默认保留 data 和 logs；删除前请先备份。内置业务资料是历史快照，不会自动更新外部网站。</p>
<h2>演示边界</h2><p>初始没有真实聊天、个人密钥或旧微信绑定。知识库可离线浏览；AI 回复及免费渠道需要网络，额度和可用性由服务商决定。报价资料保留原始年份，报价前需人工核对。</p></main></html>'''
write('演示指南.html', guide)

secret_values = []
for provider in original['config']['providers']:
    if len(provider.get('apiKey', '')) >= 12:
        secret_values.append(provider['apiKey'].encode())
secret_values.append((root / 'data/local-token.txt').read_bytes().strip())
violations = []
files = []
for file in sorted(stage.rglob('*')):
    if not file.is_file():
        continue
    relative = file.relative_to(stage).as_posix()
    if relative == 'DEMO-MANIFEST.json':
        continue
    if file.is_symlink():
        raise RuntimeError('Unexpected symlink')
    known = released_files.get(relative)
    if known and file.stat().st_mtime_ns == known[0] and file.stat().st_size == known[1]['bytes']:
        # These exact bytes were verified against the pinned released runtime while staging.
        # Only new/changed files and all business seed files need another credential scan.
        files.append(known[1])
        continue
    content = file.read_bytes()
    if any(value in content for value in secret_values):
        violations.append(relative)
    if relative.startswith('seed-data/') and any(part in {'client', 'backups', 'archive-files', 'teaching', 'gateway-profile'} for part in file.relative_to(stage).parts):
        violations.append(relative)
    files.append({'path': relative, 'bytes': len(content), 'sha256': digest(content)})
assert not violations, 'Demo privacy audit failed: ' + ', '.join(violations)
catalog = json.loads((stage / 'seed-data/files' / seed['knowledge'][0]['storage_name']).read_text(encoding='utf8'))
summary = {'product': 'LumaFlow', 'edition': 'customer-demo', 'version': '0.6.0',
           'baseSourceCommit': manifest['sourceCommit'], 'createdAt': datetime.now(timezone.utc).isoformat(),
           'knowledgeDocuments': len(seed['knowledge']), 'products': len(catalog['products']), 'productImages': len(catalog['images']),
           'excelOriginals': sum(item['file_name'].endswith('.xlsx') for item in seed['knowledge']),
           'personalKeysIncluded': False, 'realChatsIncluded': False, 'recordingsIncluded': False, 'browserSessionsIncluded': False,
           'allOriginalKnowledgeHashesVerified': True, 'personalCredentialAudit': 'PASS',
           'customerDataLocation': 'installation-directory/data', 'servicePort': 18765, 'modelServicePort': 31435,
           'runtimeFiles': len(files), 'uncompressedBytes': sum(item['bytes'] for item in files),
           'pythonVersion': (tools / 'python-version.txt').read_text().strip(), 'pythonWheels': wheels}
write('DEMO-MANIFEST.json', json.dumps({**summary, 'files': files}, ensure_ascii=False, indent=2))
(delivery / '打包核对.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf8')
if not args.prepare_only:
    subprocess.run([str(tools / 'inno/ISCC.exe'), '/Qp', '/DPayloadDir=' + str(stage), '/DOutputDir=' + str(delivery), str(root / 'installer/LumaFlow-Demo.iss')], check=True)
    setup = delivery / 'LumaFlow-V0.6-Customer-Demo-Setup.exe'
    summary.update(installer=setup.name, installerBytes=setup.stat().st_size, installerSha256=digest(setup.read_bytes()))
    (delivery / 'SHA256SUMS.txt').write_text(summary['installerSha256'] + '  ' + setup.name + '\n', encoding='utf8')
    (delivery / '打包核对.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf8')
print(json.dumps(summary, ensure_ascii=False))
