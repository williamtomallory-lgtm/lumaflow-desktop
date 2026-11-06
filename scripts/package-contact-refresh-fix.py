from pathlib import Path
import hashlib,json,zipfile
root=Path(__file__).resolve().parents[1]
names=[
 'client/main-workspace.mjs','client/wechat-recognition-panel.mjs','client/native-wechat/contacts-ocr.cjs','client/native-wechat/recognition-preview.cs',
 'server/wechat-recognition-service.mjs','server/reception-service.test.mjs',
 'scripts/install-recognition-preview.mjs','scripts/install-wechat-recognition.mjs','scripts/wechat-recognition-worker.cjs','scripts/verify-contact-refresh.mjs',
 'app/resources/app/out/main/lumaflow-workspace.mjs','app/resources/app/out/renderer/assets/lf-workspace/wechat-recognition-panel.mjs',
 'app/resources/native/win32-local/contacts-ocr.cjs','app/resources/native/win32-local/windows-driver.cjs','app/resources/native/win32-local/powershell-source.cjs',
 'docs/v08-release.md','CHANGELOG.md',
]
state=json.loads((root/'data/local-state.json').read_text(encoding='utf-8-sig'))
secrets=[(root/'data/local-token.txt').read_text().strip().encode()]+[p['apiKey'].encode() for p in state.get('config',{}).get('providers',[]) if len(p.get('apiKey',''))>=12]
manifest={}
for name in names:
 p=(root/name).resolve();assert p.is_relative_to(root)
 raw=p.read_bytes();assert not any(secret and secret in raw for secret in secrets),name
 manifest[name]=hashlib.sha256(raw).hexdigest()
archive=root/'releases/v0.8.0/LumaFlow-V0.8-refresh-fix-20261104.zip'
with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as z:
 for name in names:z.write(root/name,name)
 z.writestr('update-manifest.json',json.dumps(manifest,ensure_ascii=False,indent=2))
 z.writestr('更新说明.txt','适用于已安装 V0.8 的电脑。退出 LumaFlow 并停止其本地服务，备份原目录后按清单覆盖同名程序文件，再用原入口打开。修复刷新最近聊天期间主窗口隐藏、切窗及异常列表问题；不包含用户数据和密钥。')
with zipfile.ZipFile(archive) as z:
 assert z.testzip() is None
 for name,sha in manifest.items():assert hashlib.sha256(z.read(name)).hexdigest()==sha
report={'file':archive.name,'version':'0.8.0','fix':'contact-refresh','files':len(manifest),'bytes':archive.stat().st_size,'sha256':hashlib.sha256(archive.read_bytes()).hexdigest(),'credentialScan':'PASS'}
(archive.parent/'contact-refresh-package-report.json').write_text(json.dumps(report,indent=2),encoding='utf8')
print(json.dumps(report))
