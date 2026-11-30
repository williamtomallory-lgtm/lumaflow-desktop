import fs from 'node:fs/promises';
import path from 'node:path';

function replaceOnce(source, before, after) {
  if (source.split(before).length !== 2) throw new Error('Unexpected WeChat runtime patch anchor: ' + before.slice(0, 80));
  return source.replace(before, () => after);
}

export async function installWechatTextRead(root, native) {
  const runtimeFile = path.join(native, 'runtime-engine.cjs');
  const agentFile = path.join(native, 'agent-client.cjs');
  let runtime = await fs.readFile(runtimeFile, 'utf8');
  let agent = await fs.readFile(agentFile, 'utf8');
  if (!runtime.includes("require('./wechat-plain-text.cjs')")) {
    const oldPage = "      if(this.driver.platform==='wechat' && require('./all-unread-reception.cjs').getPolicy())";
    const decision = '      decision = await this.agent.decide(frame.png, auxiliaryEvidence, {';
    const attempt = `      if (this.driver.platform === 'wechat' && context.expectedWechatTitle) {
        try {
          localPage = await require('./wechat-plain-text.cjs').localPage(this.driver, frame, currentLayout, context.expectedWechatTitle)
        } catch {}
        this.ensureActive(revision)
        if (localPage) this.diagnostic('wechat_page_reader source=wechat_plain_text_ocr')
      }
`;
    if (runtime.includes(oldPage)) {
      runtime = replaceOnce(runtime, oldPage, attempt + oldPage.replace('if(', 'if(!localPage && '));
    } else {
      runtime = replaceOnce(runtime, decision, '      let localPage\n' + attempt + decision + '\n      localPage,');
    }
  }
  if (!agent.includes('local_page:')) {
    const anchor = 'body.local_context = { ';
    agent = replaceOnce(agent, anchor, anchor + '...(options.localPage ? { local_page: options.localPage } : {}), ');
  }
  for (const name of ['wechat-header.cjs', 'wechat-plain-text.cjs']) {
    await fs.copyFile(path.join(root, 'client/native-wechat', name), path.join(native, name));
  }
  await fs.writeFile(runtimeFile, runtime);
  await fs.writeFile(agentFile, agent);
}

export async function installWechatResponsiveness(root, native, assets) {
  const runtimeFile = path.join(native, 'runtime-engine.cjs');
  let runtime = await fs.readFile(runtimeFile, 'utf8');
  if (!runtime.includes('this.wechatUnreadByFrame')) {
    runtime = replaceOnce(runtime, '  async resolvedUnreadState(frame) {', `  resolvedUnreadState(frame) {
    if (this.driver.platform !== 'wechat') return this.readUnreadState(frame)
    this.wechatUnreadByFrame ||= new WeakMap()
    if (!this.wechatUnreadByFrame.has(frame)) {
      const pending = this.readUnreadState(frame).catch(error => {
        this.wechatUnreadByFrame.delete(frame)
        throw error
      })
      this.wechatUnreadByFrame.set(frame, pending)
    }
    return this.wechatUnreadByFrame.get(frame)
  }

  async readUnreadState(frame) {`);
    runtime = replaceOnce(runtime,
      "      if (this.driver.platform === 'qq') {\n        this.baseline = first",
      "      if (this.driver.platform === 'qq' || this.driver.platform === 'wechat') {\n        this.baseline = first");
    runtime = replaceOnce(runtime,
      "    await delay(this.driver.platform === 'wechat' ? 700 : POLICY.conversationLoadMilliseconds)\n    this.ensureActive(revision)\n    const loaded = await this.driver.capture()\n    const settled = await this.settledWecomConversationFrame(loaded, revision)",
      `    let settled = selected
    if (this.driver.platform !== 'wechat') {
      await delay(POLICY.conversationLoadMilliseconds)
      this.ensureActive(revision)
      settled = await this.settledWecomConversationFrame(await this.driver.capture(), revision)
    }
    this.ensureActive(revision)`);
    runtime = replaceOnce(runtime, "    this.publish({ phase: 'deciding', errorMessage: '' })\n    if (hardComposerMatch)",
      '    if (hardComposerMatch)');
    runtime = replaceOnce(runtime, '    if (this.timing) { this.timing.request_id = timingRequestID;', `    this.publish({ phase: 'deciding', errorMessage: '', generationRequestId: timingRequestID })
    if (this.timing) { this.timing.request_id = timingRequestID;`);
    await fs.writeFile(runtimeFile, runtime);
  }
  if (!runtime.includes('function wechatReplyRegion(')) {
    runtime = replaceOnce(runtime, "      visionCrop: this.driver.platform === 'wecom'\n        ? primaryContentRegion(currentLayout)\n        : undefined,",
      "      visionCrop: this.driver.platform === 'wechat' ? wechatReplyRegion(currentLayout, frame.image)\n        : this.driver.platform === 'wecom' ? primaryContentRegion(currentLayout) : undefined,");
    runtime = replaceOnce(runtime, 'function primaryContentRegion(layout) {', `function wechatReplyRegion(layout, image) {
  const left = Math.min(layout.chat?.x, layout.header?.x ?? layout.chat?.x)
  if (!Number.isFinite(left) || left < .15 || left > .60) return undefined
  const x = Math.max(0, left - 10 * (image.dpiScale || 1) / image.width)
  return { x, y: 0, width: 1 - x, height: 1 }
}

function primaryContentRegion(layout) {`);
    await fs.writeFile(runtimeFile, runtime);
  }
  if (!runtime.includes('expectedWechatTitle: selected.wechatTargetTitle')) {
    runtime = replaceOnce(runtime, "const { selectEligibleUnread } = require('./unread-router.cjs')",
      "const { selectEligibleUnread, titleKey } = require('./unread-router.cjs')");
    runtime = replaceOnce(runtime, '      identityReferenceImage: selected.image\n', '      identityReferenceImage: selected.image,\n      expectedWechatTitle: selected.wechatTargetTitle\n');
    runtime = replaceOnce(runtime, '      conversationMetadata: conversationMetadata(externalID)\n', '      conversationMetadata: conversationMetadata(externalID),\n      expectedWechatTitle: context.expectedWechatTitle\n');
    runtime = replaceOnce(runtime, '    if (isDecisionExpired(decision)) {', `    if (decision.kind === 'reply' && context.expectedWechatTitle && titleKey(decision.conversation) !== titleKey(context.expectedWechatTitle)) {
      this.baseline = frame
      this.publish({ phase: 'scanning', errorMessage: '读到的会话与目标不一致，本轮未回复。' })
      return 'completed'
    }
    if (isDecisionExpired(decision)) {`);
    await fs.writeFile(runtimeFile, runtime);
  }

  const agentFile = path.join(native, 'agent-client.cjs');
  const agent = await fs.readFile(agentFile, 'utf8');
  if (!agent.includes('expected_wechat_title: options.expectedWechatTitle')) {
    const anchor = 'body.local_context = { ';
    await fs.writeFile(agentFile, replaceOnce(agent, anchor, anchor + '...(options.expectedWechatTitle ? { expected_wechat_title: options.expectedWechatTitle } : {}), '));
  }

  const powershellFile = path.join(native, 'powershell-source.cjs');
  let powershell = await fs.readFile(powershellFile, 'utf8');
  if (!powershell.includes('public static Rectangle FindWeChatSearchOutline(')) {
    const focus = await fs.readFile(path.join(root, 'client/native-wechat/search-focus.cs'), 'utf8');
    powershell = replaceOnce(powershell, '    public delegate bool EnumWindowsProc', focus + '\n    public delegate bool EnumWindowsProc');
  }
  const start = powershell.indexOf('function Get-WeChatSearchEdit($window) {');
  const end = powershell.indexOf('function Key-Down(', start);
  if (start < 0 || end <= start) throw new Error('WeChat search actions are missing.');
  const search = await fs.readFile(path.join(root, 'client/native-wechat/search-target.ps1'), 'utf8');
  await fs.writeFile(powershellFile, powershell.slice(0, start) + search.trimEnd() + '\n\n' + powershell.slice(end));
  await installWechatTextRead(root, native);
  for (const name of ['unread-router.cjs', 'contacts-ocr.cjs']) {
    await fs.copyFile(path.join(root, 'client/native-wechat', name), path.join(native, name));
  }
  for (const name of ['reception-chat.css', 'reception-messages.mjs']) {
    await fs.copyFile(path.join(root, 'client', name), path.join(assets, 'lf-workspace', name));
  }
}
