from pathlib import Path
import ast,hashlib,json,zipfile
root=Path(__file__).resolve().parents[1]
tree=ast.parse((root/'scripts/package-contact-refresh-fix.py').read_text(encoding='utf8'))
baseline=next(ast.literal_eval(node.value) for node in tree.body if isinstance(node,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='names' for t in node.targets))
names=sorted(set(baseline)|{
 'client/ui.mjs','client/contact-picker.css','server/recognition-worker.mjs','server/recognition-worker.test.mjs',
 'scripts/install-workspace-features.mjs','scripts/verify-contact-picker-ui.mjs','scripts/verify-reception-console.mjs',
 'app/resources/app/out/renderer/index.html','app/resources/app/out/renderer/assets/lf-workspace/ui.mjs','app/resources/app/out/renderer/assets/lf-workspace/contact-picker.css',
})
state=json.loads((root/'data/local-state.json').read_text(encoding='utf-8-sig'))
secrets=[(root/'data/local-token.txt').read_text().strip().encode()]+[p['apiKey'].encode() for p in state.get('config',{}).get('providers',[]) if len(p.get('apiKey',''))>=12]
manifest={}
for name in names:
 p=(root/name).resolve();assert p.is_relative_to(root)
 raw=p.read_bytes();assert not any(secret and secret in raw for secret in secrets),name
 manifest[name]=hashlib.sha256(raw).hexdigest()
archive=root/'releases/v0.8.0/LumaFlow-V0.8-contact-ui-fix-20261104.zip'
with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as z:
 for name in names:z.write(root/name,name)
 z.writestr('update-manifest.json',json.dumps(manifest,ensure_ascii=False,indent=2))
 z.writestr('更新说明.txt','适用于已安装 V0.8 的电脑。退出软件、停止本地服务并备份后覆盖同名程序文件。修复添加好友时白色遮罩、读取期间整窗禁用及重复滚动识别，支持停止、关闭时取消、独立滚动、本页搜索和手动确认。本包包含上一份最近聊天刷新修复，不包含用户数据或密钥。')
with zipfile.ZipFile(archive) as z:
 assert z.testzip() is None
 for name,sha in manifest.items():assert hashlib.sha256(z.read(name)).hexdigest()==sha
report={'file':archive.name,'version':'0.8.0','fix':'contact-picker-ui','files':len(manifest),'bytes':archive.stat().st_size,'sha256':hashlib.sha256(archive.read_bytes()).hexdigest(),'credentialScan':'PASS'}
(archive.parent/'contact-ui-package-report.json').write_text(json.dumps(report,indent=2),encoding='utf8')
print(json.dumps(report))
