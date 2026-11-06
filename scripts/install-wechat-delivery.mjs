import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installWechatRecognition } from './install-wechat-recognition.mjs';

// The Windows bridge is materialized from the versioned runtime at build time.
// Verify each anchor so an incompatible upstream bridge fails the build.
function replaceOnce(source, before, after) {
  if (source.includes(after) && !source.includes(before)) return source;
  if (source.split(before).length !== 2) throw new Error('Unexpected Windows bridge at ' + before.slice(0, 80));
  return source.replace(before, () => after);
}

export async function installWechatDelivery(directory) {
  const psPath = path.join(directory, 'powershell-source.cjs');
  const driverPath = path.join(directory, 'windows-driver.cjs');
  const driver = replaceOnce(await fs.readFile(driverPath, 'utf8'),
    "path.join(directory, 'windows-driver.ps1')",
    "path.join(directory, 'windows-driver-' + crypto.createHash('sha256').update(powershellSource).digest('hex').slice(0, 16) + '.ps1')");
  let ps = await fs.readFile(psPath, 'utf8');
  if (!ps.includes('function Assert-WeChatExposed(')) {
    const exposure = await fs.readFile(new URL('../client/native-wechat/exposure.cs', import.meta.url), 'utf8');
    ps = replaceOnce(ps, '    public delegate bool EnumWindowsProc', exposure + '\n    public delegate bool EnumWindowsProc');
    ps = replaceOnce(ps, '-ReferencedAssemblies System.Drawing,System\n', '-ReferencedAssemblies System.Drawing,System,System.Windows.Forms\n');
    const focus = 'function Focus-TargetWindow($window, $names) {';
    ps = replaceOnce(ps, focus, `function Assert-WeChatExposed($window, $names, [bool]$keyboard = $false) {
    if ((Get-PlatformLabel $names) -ne '微信') { return }
    $reason = [YiJianWin32]::ExposureIssue($window.Handle)
    if ($reason) { throw "微信未完整露出（$reason），请展开微信并移开遮挡的窗口。" }
    if ($keyboard -and [YiJianWin32]::GetForegroundWindow() -ne $window.Handle) {
        throw '微信已失去输入焦点，请重新确认会话。'
    }
}
` + focus + '\n    Assert-WeChatExposed $window $names');
    ps = replaceOnce(ps, "    'capture' {\n        $platformLabel", "    'capture' {\n        Assert-WeChatExposed $window $names\n        $platformLabel");
    ps = replaceOnce(ps, 'function Press-Key([byte]$key, [bool]$control) {', 'function Press-Key([byte]$key, [bool]$control) {\n    Assert-WeChatExposed $window $names $true');
    ps = replaceOnce(ps, 'function Press-WeChatUnreadShortcut($window) {\n    Start-Sleep -Milliseconds 90', 'function Press-WeChatUnreadShortcut($window) {\n    Start-Sleep -Milliseconds 90\n    Assert-WeChatExposed $window $names $true');
    ps = replaceOnce(ps, '        Start-Sleep -Milliseconds 45\n        [YiJianWin32]::mouse_event',
      '        Start-Sleep -Milliseconds 45\n        try { Assert-WeChatExposed $window $names $true } catch {\n            if ($hasOldCursor) { [void][YiJianWin32]::SetCursorPos($oldCursor.X, $oldCursor.Y) }; throw\n        }\n        [YiJianWin32]::mouse_event');
  }
  ps = ps.replaceAll('微信未完整露出（$reason），请展开微信并移开遮挡的窗口。', '微信窗口不可用于托管（$reason），请让顶部露出一部分，并保持非最小化。');
  ps = replaceOnce(ps, "            $captureMethod = 'CopyFromScreen'", `            if ((Get-PlatformLabel $names) -eq '微信' -and [YiJianWin32]::FullExposureIssue($window.Handle)) {
                $graphics.Dispose(); $bitmap.Dispose()
                throw '微信后台截图失败，本轮未读取其他窗口；请暂时展开微信重试。'
            }
            $captureMethod = 'CopyFromScreen'`);
  ps = replaceOnce(ps, '        try { Assert-WeChatExposed $window $names $true } catch {', `        try {
            Assert-WeChatExposed $window $names $true
            if ((Get-PlatformLabel $names) -eq '微信' -and -not [YiJianWin32]::OwnsInputPoint($window.Handle,$targetX,$targetY)) {
                throw '微信输入位置被其他窗口遮挡，本轮未点击。'
            }
        } catch {`);
  const runtimePath = path.join(directory, 'runtime-engine.cjs');
  let runtime = await fs.readFile(runtimePath, 'utf8');
  runtime = replaceOnce(runtime, 'await delay(POLICY.idleWaitMilliseconds)', "await delay(this.driver.platform === 'wechat' ? 800 : POLICY.idleWaitMilliseconds)");
  runtime = replaceOnce(runtime, 'await delay(POLICY.conversationLoadMilliseconds)', "await delay(this.driver.platform === 'wechat' ? 700 : POLICY.conversationLoadMilliseconds)");
  if (!runtime.includes("require('./draft-guard.cjs')")) runtime = replaceOnce(runtime, "'use strict'\n", "'use strict'\nconst { verifyWechatDraft, reasonLabels } = require('./draft-guard.cjs')\n");
  runtime = replaceOnce(runtime, '    if (!executionGuard.current) {', `    if (!executionGuard.current && this.driver.platform === 'wechat') {
      try {
        const verified = await verifyWechatDraft(this, decision, frame, executionGuard.frame, revision, headerVisualFingerprint)
        executionGuard = { ...executionGuard, ...verified, metrics: { ...executionGuard.metrics, ...verified.metrics } }
      } catch (error) { resources.cleanup(); throw error }
    }
    if (!executionGuard.current) {`);
  runtime = replaceOnce(runtime, "      this.updateTimeline(timelineID, { status: 'discarded' })", `      this.updateTimeline(timelineID, { status: 'discarded', statusReason: reasonLabels[executionGuard.reason] || reasonLabels.chat_changed, statusReasonCode: executionGuard.reason || 'chat_changed', guardMetrics: executionGuard.metrics || {} })`);
  runtime = replaceOnce(runtime, "    this.updateTimeline(this.pending.timelineID, { status: 'discarded' })", "    this.updateTimeline(this.pending.timelineID, { status: 'discarded', statusReason: reasonLabels.manual_discard, statusReasonCode: 'manual_discard' })");
  runtime = replaceOnce(runtime, "        this.updateTimeline(pending.timelineID, { status: 'discarded' })", "        this.updateTimeline(pending.timelineID, { status: 'discarded', statusReason: reasonLabels.chat_changed, statusReasonCode: 'chat_changed' })");
  runtime = replaceOnce(runtime, '    return { frame: current, current: currentDecision }', `    return { frame: current, current: currentDecision, reason: currentDecision ? '' : 'chat_changed', metrics: { difference_ppm: Math.round(difference * 1e6), samples: sampleCount, persistent_ppm: persistentDifference === null ? null : Math.round(persistentDifference * 1e6) } }`);
  runtime = replaceOnce(runtime, '      requestID: timingRequestID,', '      requestID: timingRequestID,\n      operationMode: this.state.operationMode,');
  const timelinePath = path.join(directory, 'timeline-store.cjs');
  let timeline = await fs.readFile(timelinePath, 'utf8');
  timeline = replaceOnce(timeline, '    contents,\n    status,', `    ...(entry.statusReason ? { statusReason: String(entry.statusReason).slice(0, 500), statusReasonCode: String(entry.statusReasonCode || '').slice(0, 80) } : {}),
    ...(entry.guardMetrics && typeof entry.guardMetrics === 'object' ? { guardMetrics: Object.fromEntries(Object.entries(entry.guardMetrics).filter(([key, value]) => /^[a-z_]+$/.test(key) && (value === null || typeof value === 'boolean' || Number.isFinite(value)))) } : {}),
    contents,
    status,`);
  const agentPath = path.join(directory, 'agent-client.cjs');
  let agent = await fs.readFile(agentPath, 'utf8');
  agent = replaceOnce(agent, "  async decide(png, auxiliaryEvidence = '', options = {}) {", "  observe(png) { return this.decide(png, '', { observationOnly: true }) }\n\n  async decide(png, auxiliaryEvidence = '', options = {}) {");
  agent = replaceOnce(agent, '      : chatBody(config.model, dataURL, previousDataURL, contract, userText)\n    const controller', "      : chatBody(config.model, dataURL, previousDataURL, contract, userText)\n    body.local_context = { operation_mode: options.operationMode === 'assisted' ? 'assisted' : 'agent', ...(options.observationOnly ? { observation_only: true } : {}) }\n    const controller");
  agent = replaceOnce(agent, '    const timeout = setTimeout(() => controller.abort(), 240_000)', '    const timeout = setTimeout(() => controller.abort(), options.observationOnly ? 15_000 : 240_000)');
  agent = replaceOnce(agent, '      const output = responses', `      if (options.observationOnly) {
        const observation = envelope.local_observation
        if (!observation || !['reply', 'no_reply'].includes(observation.decision) || typeof observation.query !== 'string' || typeof observation.conversation !== 'string') throw new Error('未能重新确认当前微信来信。')
        return observation
      }
      const output = responses`);
  const mouseFallback = '    const list = this.visual.layout(current.image).conversationList';
  const keyboardOnly = "    if (this.driver.platform === 'wechat') return null";
  if (!runtime.includes(keyboardOnly + '\n' + mouseFallback)) {
    runtime = replaceOnce(runtime, mouseFallback, keyboardOnly + '\n' + mouseFallback);
  }
  runtime = replaceOnce(runtime,
    "    const replies = String(text ?? '').slice(0, 20_000).split('\\n---\\n').map((item) => item.trim()).filter(Boolean)",
    `    const draft = String(text ?? '')
    const wechat = this.driver.platform === 'wechat'
    if (wechat && draft.length > 20_000) throw new Error('回复超过 20,000 个字符，请缩短后再发送。')
    const singleMessage = wechat && this.pending.contents.filter(item => item.source.kind === 'text').length <= 1
    const parts = singleMessage ? [draft] : draft.slice(0, 20_000).split('\\n---\\n')
    const replies = parts.filter(part => part.trim()).map(part => wechat ? part : part.trim())`);
  runtime = replaceOnce(runtime, 'await this.driver.paste(prepared.source.text.trim())',
    "await this.driver.paste(this.driver.platform === 'wechat' ? prepared.source.text : prepared.source.text.trim())");

  const taskPath = path.join(directory, 'proactive-task-runner.cjs');
  let tasks = await fs.readFile(taskPath, 'utf8');
  tasks = replaceOnce(tasks, 'normalizeContent(item, configurationRoot))', 'normalizeContent(item, configurationRoot, platform))');
  tasks = replaceOnce(tasks, 'function normalizeContent(item, configurationRoot) {', 'function normalizeContent(item, configurationRoot, platform) {');
  tasks = replaceOnce(tasks, "const text = String(item.text || '').trim()\n    if (!text || item.verified_local_file)",
    "const value = String(item.text || '')\n    const text = platform === 'wechat' ? value : value.trim()\n    if (!text.trim() || item.verified_local_file)");
  const errorMap = "  if (message.includes('可信目录'))";
  if (!tasks.includes("message.includes('微信未完整露出')")) {
    tasks = replaceOnce(tasks, errorMap,
      "  if (message.includes('微信未完整露出')) return '微信未完整露出，请移开遮挡后核对任务进度再重试。'\n" + errorMap);
  }
  await fs.writeFile(psPath, ps);
  await fs.writeFile(driverPath, driver);
  await fs.writeFile(runtimePath, runtime);
  await fs.writeFile(taskPath, tasks);
  await fs.writeFile(timelinePath, timeline);
  await fs.writeFile(agentPath, agent);
  await fs.copyFile(new URL('../client/native-wechat/draft-guard.cjs', import.meta.url), path.join(directory, 'draft-guard.cjs'));
  await installWechatRecognition(directory);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await installWechatDelivery(path.resolve(process.argv[2]));
}
