from pathlib import Path
import hashlib
import json
import zipfile

root = Path(__file__).resolve().parents[1]
modules = ['ui.mjs', 'unified-shell.mjs', 'reception-console.mjs', 'knowledge-panel.mjs', 'message-workspace.mjs', 'teaching-panel.mjs', 'runtime-log-panel.mjs']
names = ['client/' + name for name in modules] + ['app/resources/app/out/renderer/assets/lf-workspace/' + name for name in modules]
names += ['branding/v09-polish.css', 'app/resources/app/out/renderer/assets/lumaflow-v09.css', 'release.mjs', 'package.json', 'package-lock.json', 'scripts/build-local.mjs', 'scripts/install-v09-ui.mjs', 'scripts/package-v09-ui.py', 'scripts/verify-v09-ui.mjs', 'docs/v09-release.md', 'DESIGN.md', 'CHANGELOG.md', 'README.md', 'app/resources/app/out/renderer/index.html', 'app/resources/app/out/renderer/assets/release.mjs', 'app/resources/app/package.json', 'app/resources/app/out/main/index.js']
state = json.loads((root / 'data/local-state.json').read_text(encoding='utf-8-sig'))
secrets = [(root / 'data/local-token.txt').read_text().strip().encode()]
secrets += [p['apiKey'].encode() for p in state.get('config', {}).get('providers', []) if len(p.get('apiKey', '')) >= 12]
manifest = {}
for name in sorted(set(names)):
    source = (root / name).resolve()
    assert source.is_relative_to(root)
    raw = source.read_bytes()
    assert not any(secret and secret in raw for secret in secrets), name
    manifest[name] = hashlib.sha256(raw).hexdigest()
directory = root / 'releases/v0.9.0'
directory.mkdir(parents=True, exist_ok=True)
archive = directory / 'LumaFlow-V0.9-UI-update.zip'
with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as z:
    for name in manifest:
        z.write(root / name, name)
    z.writestr('update-manifest.json', json.dumps(manifest, ensure_ascii=False, indent=2))
    z.writestr('更新说明.txt', '适用于已有V0.8的电脑。退出软件并停止其本地服务，备份后覆盖清单中的同名程序文件。本包不含用户数据、密钥、知识原件。V0.9精修界面和交互，名单、人设、聊天记录及现有模型配置保留。')
with zipfile.ZipFile(archive) as z:
    assert z.testzip() is None
    for name, digest in manifest.items():
        assert hashlib.sha256(z.read(name)).hexdigest() == digest
report = {'version': '0.9.0', 'file': archive.name, 'files': len(manifest), 'bytes': archive.stat().st_size, 'sha256': hashlib.sha256(archive.read_bytes()).hexdigest(), 'credentialScan': 'PASS'}
(directory / 'package-report.json').write_text(json.dumps(report, indent=2), encoding='utf8')
print(json.dumps(report))
