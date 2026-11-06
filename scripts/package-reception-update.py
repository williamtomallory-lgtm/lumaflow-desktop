"""Package a V0.8 update using the reviewed V0.7 runtime allowlist plus explicit additions."""
from pathlib import Path
import hashlib
import json
import zipfile

root = Path(__file__).resolve().parents[1]
baseline = json.loads((root / 'releases/v0.7.0/manifest.json').read_text(encoding='utf8'))
extras = [
    'server/reply-policy.mjs', 'server/reply-policy.test.mjs', 'server/answer-grounding.mjs', 'server/answer-grounding.test.mjs',
    'app/resources/app/out/renderer/assets/lf-workspace/reply-policy-panel.mjs',
    'client/reply-policy-panel.mjs', 'docs/reception-rag-payment.md', 'docs/v07-agent-background.md', 'CHANGELOG.md',
    'client/native-wechat/draft-guard.cjs', 'client/native-wechat/exposure.cs', 'client/native-wechat/test-exposure.ps1',
    'app/resources/native/win32-local/draft-guard.cjs',
    'server/wechat-routing.mjs', 'server/wechat-routing.test.mjs', 'server/wechat-recognition-service.mjs',
    'server/reception-service.mjs', 'server/reception-service.test.mjs', 'server/wechat-draft-guard.test.mjs',
    'client/reception-console.mjs', 'client/reception-console.css', 'client/wechat-recognition-panel.mjs',
    'app/resources/app/out/renderer/assets/lf-workspace/reception-console.mjs',
    'app/resources/app/out/renderer/assets/lf-workspace/reception-console.css',
    'app/resources/app/out/renderer/assets/lf-workspace/wechat-recognition-panel.mjs',
    'client/native-wechat/recognition-config.cjs', 'client/native-wechat/unread-router.cjs', 'client/native-wechat/search-target.ps1',
    'app/resources/native/win32-local/recognition-config.cjs', 'app/resources/native/win32-local/unread-router.cjs',
    'client/native-wechat/contacts-ocr.cjs', 'app/resources/native/win32-local/contacts-ocr.cjs',
    'scripts/install-wechat-recognition.mjs', 'scripts/wechat-recognition-worker.cjs', 'docs/v07-reception-console.md',
    'server/reception-defaults.mjs', 'server/runtime-journal.mjs', 'server/v08-reception.test.mjs',
    'client/reception-presets.mjs', 'client/runtime-log-main.mjs', 'client/runtime-log-panel.mjs',
    'client/wechat-window-controller.mjs', 'client/wechat-window-panel.mjs', 'client/conversation-merge.mjs',
    'app/resources/app/out/main/runtime-log-main.mjs', 'app/resources/app/out/main/wechat-window-controller.mjs',
    'app/resources/app/out/renderer/assets/lf-workspace/reception-presets.mjs',
    'app/resources/app/out/renderer/assets/lf-workspace/runtime-log-panel.mjs',
    'app/resources/app/out/renderer/assets/lf-workspace/wechat-window-panel.mjs',
    'app/resources/app/out/renderer/assets/lf-workspace/conversation-merge.mjs',
    'client/native-wechat/offscreen.cs', 'client/native-wechat/offscreen.ps1', 'client/native-wechat/test-offscreen.ps1',
    'scripts/install-wechat-offscreen.mjs', 'scripts/wechat-window-worker.cjs', 'docs/v08-release.md', 'README.md',
    'scripts/install-recognition-preview.mjs', 'client/native-wechat/recognition-preview.cs', 'scripts/verify-contact-refresh.mjs',
    'client/contact-picker.css', 'app/resources/app/out/renderer/assets/lf-workspace/contact-picker.css',
    'server/recognition-worker.mjs', 'server/recognition-worker.test.mjs', 'scripts/verify-contact-picker-ui.mjs',
]
names = sorted(set(baseline) | set(extras))
out = root / 'releases/v0.8.0'
out.mkdir(parents=True, exist_ok=True)
manifest = {}
sensitive_values = []
token_file = root / 'data/local-token.txt'
if token_file.exists():
    sensitive_values.append(token_file.read_text(encoding='utf8').strip().encode())
state_file = root / 'data/local-state.json'
if state_file.exists():
    state = json.loads(state_file.read_text(encoding='utf8'))
    sensitive_values.extend(p['apiKey'].encode() for p in state.get('config', {}).get('providers', []) if len(p.get('apiKey', '')) >= 12)
for name in names:
    relative = Path(name)
    if relative.is_absolute() or '..' in relative.parts or relative.parts[0] not in {'server', 'client', 'app', 'scripts', 'docs', 'release.mjs', 'package.json', 'package-lock.json', 'CHANGELOG.md', 'README.md'}:
        raise ValueError('Unexpected update path: ' + name)
    source = (root / relative).resolve()
    if root not in source.parents:
        raise ValueError('Update source escaped project')
    content = source.read_bytes()
    if any(value and value in content for value in sensitive_values):
        raise ValueError('Private credential found in update artifact: ' + name)
    manifest[name] = hashlib.sha256(content).hexdigest()
archive = out / 'LumaFlow-V0.8-update-20261104.zip'
instructions = '''LumaFlow V0.8 接待与离屏优化更新包（2026-11-04）

适用于已经安装 V0.7 的电脑，不是首次安装包。
保存工作后，退出 LumaFlow，并停止本机 LumaFlow 服务；保留原目录备份。
核对 update-manifest.json 后，将同名目录和文件覆盖至现有 LumaFlow 根目录，再用原启动脚本打开。
此包不含 data、gateway、聊天记录、浏览器配置或任何访问密钥，不会替你配置收款账户。
Agent → 设置 → 回复风格 → 接待身份与收款设置：填写商家、身份和口吻，上传真实收款图，保存后启用。
本次升级至 V0.8 / 0.8.0，保留现有数据与自定义口吻，默认回复模式为 Agent 接管，不自动启动接待。
默认屏蔽名单升级时补齐一次，之后可以编辑。平台设置提供12种可编辑口吻。
右上角“隐藏微信”支持保存位置后移入离屏区域；可从主窗口或托盘恢复。正常退出会停止接待并恢复微信。
LumaFlow 本窗口可另外收起到托盘。未使用离屏功能时，微信仍须顶部露出一部分且非最小化。
实时日志与日志屏支持搜索、异常筛选、暂停和跟随；运行事件独立存储，清空显示保留历史记录。
聊天整理 → 打开会话 → 合并会话：选择相容会话及保留的名称，确认后合并，保留全部原始记录与发送回执。
平台设置 → 接待名单 → 从最近聊天添加：可点击截图、滚动翻页、多选或手动输入，确认后加入托管。
群聊仅在启用并明确 @ 本账号时接待；普通群红点不切换。请填写本账号微信或群昵称。
本次包含新的微信画面读取组件，必须完整覆盖更新包文件后再启动。
详细行为见 docs/v08-release.md；其余知识检索、付款截图和好友选择功能继续保留。
'''
with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as z:
    for name in names:
        z.write(root / name, name)
    z.writestr('update-manifest.json', json.dumps(manifest, ensure_ascii=False, indent=2))
    z.writestr('更新说明.txt', instructions)
with zipfile.ZipFile(archive) as z:
    assert z.testzip() is None
    for name, expected in manifest.items():
        assert hashlib.sha256(z.read(name)).hexdigest() == expected, name
(out / 'manifest.json').write_text(json.dumps(manifest, indent=2), encoding='utf8')
report = {'archive': archive.name, 'version': '0.8.0', 'files': len(manifest), 'bytes': archive.stat().st_size, 'sha256': hashlib.sha256(archive.read_bytes()).hexdigest(), 'privateDataIncluded': False, 'credentialScan': 'PASS', 'deployedRemotely': False}
(out / 'package-report.json').write_text(json.dumps(report, indent=2), encoding='utf8')
print(json.dumps(report, indent=2))
