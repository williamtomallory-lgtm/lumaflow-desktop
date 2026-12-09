import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installWechatResponsiveness } from './install-wechat-responsiveness.mjs';

const once = (text, before, after) => {
  if (text.split(before).length !== 2) throw Error('Reception patch anchor changed: ' + before.slice(0, 90));
  return text.replace(before, () => after);
};
export async function installReceptionRepair(root, unpacked = path.join(root, 'app/resources/app')) {
  const native = path.join(root, 'app/resources/native/win32-local');
  let ps = await fs.readFile(path.join(native, 'powershell-source.cjs'), 'utf8');
  if (!ps.includes('public static string CaptureIssue(')) {
    ps = once(ps, '    public static string FullExposureIssue(IntPtr target) {', `    public static string CaptureIssue(IntPtr target) {
        if (!IsWindow(target) || !IsWindowVisible(target) || IsIconic(target)) return "窗口已隐藏或最小化";
        int cloaked;
        if (GetForegroundWindow() == IntPtr.Zero || DwmGetWindowAttribute(target, 14, out cloaked, 4) != 0 || cloaked != 0) return "窗口不在当前可用桌面";
        Rectangle frame;
        return VisibleRectangle(target, out frame) ? "" : "无法读取窗口边界";
    }

    public static string FullExposureIssue(IntPtr target) {`);
    ps = once(ps, '[bool]$keyboard = $false) {\n    if ((Get-PlatformLabel', '[bool]$keyboard = $false, [bool]$readOnly = $false) {\n    if ((Get-PlatformLabel');
    ps = once(ps, '    $reason = [YiJianWin32]::ExposureIssue($window.Handle)', '    $reason = if ($readOnly) { [YiJianWin32]::CaptureIssue($window.Handle) } else { [YiJianWin32]::ExposureIssue($window.Handle) }');
    ps = once(ps, 'function Focus-TargetWindow($window, $names) {\n    Assert-WeChatExposed $window $names', 'function Focus-TargetWindow($window, $names) {\n    Assert-WeChatExposed $window $names $false $true');
    ps = once(ps, '    if ($null -eq $fresh) { throw "$($platformLabel)窗口在操作前已关闭。" }\n    return $fresh', '    if ($null -eq $fresh) { throw "$($platformLabel)窗口在操作前已关闭。" }\n    Assert-WeChatExposed $fresh $names $true\n    return $fresh');
    ps = once(ps, 'if (-not $recognitionPreview) { Assert-WeChatExposed $window $names }', 'if (-not $recognitionPreview) { Assert-WeChatExposed $window $names $false $true }');
    await fs.writeFile(path.join(native, 'powershell-source.cjs'), ps);
  }
  if(ps.includes('if ($readOnly) { [YiJianWin32]::CaptureIssue')) {
    ps=once(ps,'if ($readOnly) { [YiJianWin32]::CaptureIssue','if ($readOnly -or $keyboard) { [YiJianWin32]::CaptureIssue');
    await fs.writeFile(path.join(native,'powershell-source.cjs'),ps);
  }
  let runtime = await fs.readFile(path.join(native, 'runtime-engine.cjs'), 'utf8');
  if (!runtime.includes('  deleteHistoryMessage(entryID, part) {')) {
    runtime = once(runtime, '  addTimeline(entry) {', `  deleteHistoryMessage(entryID, part) {
    require('./runtime-history.cjs').deleteHistoryMessage(this, entryID, part)
  }

  addTimeline(entry) {`);
    runtime = once(runtime, '    const composerDiagnostics = this.visual.composerDiagnostics?.(first.image) || null', `    // A busy or animated current group must not starve another eligible unread chat.
    if (this.driver.platform === 'wechat' && hasUnread) {
      const preferred = await this.selectOneUnread(first, revision)
      this.ensureActive(revision)
      if (preferred) return this.routeUnreadCandidate(first, revision, hasUnread, preferred)
    }
    const composerDiagnostics = this.visual.composerDiagnostics?.(first.image) || null`);
    runtime = once(runtime, '  async routeUnreadCandidate(first, revision, hasUnread) {', '  async routeUnreadCandidate(first, revision, hasUnread, preferred = null) {');
    runtime = once(runtime, '      selected = await this.selectOneUnread(first, revision)', '      selected = preferred || await this.selectOneUnread(first, revision)');
    runtime = once(runtime, "    if (decision.kind !== 'reply') {\n      this.baseline", `    if (decision.kind !== 'reply') {
      if (decision.incomingSummary && decision.incomingSummary.trim()) this.addTimeline({
        id: crypto.randomUUID(), ...(decision.requestID ? { serverRequestId: decision.requestID } : {}),
        conversation: decision.conversation || '当前会话', incomingMessage: decision.incomingSummary,
        contents: [], status: 'skipped', createdAt: new Date().toISOString()
      })
      this.baseline`);
    await fs.writeFile(path.join(native, 'runtime-engine.cjs'), runtime);
  }
  if(!runtime.includes('wechatStartupObservationPending')) {
    runtime=once(runtime,'    this.wechatServiceFolderAttempted = false\n    const revision = ++this.runRevision',"    this.wechatServiceFolderAttempted = false\n    this.wechatStartupObservationPending = this.driver.platform === 'wechat'\n    const revision = ++this.runRevision");
    runtime=once(runtime,'      if (preferred) return this.routeUnreadCandidate(first, revision, hasUnread, preferred)',"      if (preferred) { this.wechatStartupObservationPending = false; return this.routeUnreadCandidate(first, revision, hasUnread, preferred) }");
    runtime=once(runtime,'    const composerDiagnostics = this.visual.composerDiagnostics?.(first.image) || null',`    if (this.wechatStartupObservationPending && this.visual.hasComposer(first.image)) {
      this.wechatStartupObservationPending = false
      return this.processConversation(first, revision, { identityReferenceImage: first.image })
    }
    const composerDiagnostics = this.visual.composerDiagnostics?.(first.image) || null`);
    await fs.writeFile(path.join(native,'runtime-engine.cjs'),runtime);
  }
  if(!runtime.includes("require('./observation-guard.cjs')")) {
    runtime=once(runtime,"'use strict'\n","'use strict'\nconst { localMotionSceneKey, observationKey } = require('./observation-guard.cjs')\n");
    runtime=once(runtime,'        const scanCircuitKey = agentCircuitKey(this.driver.platform, scanExternalID)',"        const scanCircuitKey = agentCircuitKey(this.driver.platform, scanExternalID) || (this.driver.platform === 'wechat' ? localMotionSceneKey(first, layout, this.wechatMotionVisit || 0) : null)");
    runtime=once(runtime,'    this.publish({ phase: \'deciding\', errorMessage: \'\' })',`    if (this.driver.platform === 'wechat' && !context.previousPng) {
      this.wechatMotionVisit = (this.wechatMotionVisit || 0) + 1
      this.clearMotionFilter()
    }
    const observedKey = this.driver.platform === 'wechat' ? observationKey(frame, currentLayout, this.wechatMotionVisit || 0) : null
    if (context.previousPng && observedKey && observedKey === this.wechatLastNoReplyObservation) {
      this.baseline = frame
      this.publish({ phase: 'scanning', errorMessage: '' })
      this.diagnostic('wechat_observation_unchanged model_skipped=true history_added=false')
      return 'completed'
    }
    this.publish({ phase: 'deciding', errorMessage: '' })`);
    runtime=once(runtime,'    const motionCircuitKey = agentCircuitKey(this.driver.platform, externalID)',"    const identityCircuitKey = agentCircuitKey(this.driver.platform, externalID)\n    const motionCircuitKey = identityCircuitKey || (this.driver.platform === 'wechat' ? localMotionSceneKey(frame, currentLayout, this.wechatMotionVisit || 0) : null)");
    runtime=once(runtime,'this.agentRequestFuse.registerAttempt(motionCircuitKey)','this.agentRequestFuse.registerAttempt(identityCircuitKey)');
    runtime=once(runtime,"    if (decision.kind !== 'reply') {\n      if (decision.incomingSummary", "    if (decision.kind !== 'reply') {\n      if (observedKey) this.wechatLastNoReplyObservation = observedKey\n      if (decision.incomingSummary");
    runtime=once(runtime,"    if (this.driver.platform === 'wechat') return selectEligibleUnread(this, beforeFrame, revision)",`    if (this.driver.platform === 'wechat') {
      const unread = this.visual.unreadState?.(beforeFrame.image) || {}
      if (unread.hasGlobalIndicator || unread.visibleTargets?.length || unread.ambiguousVisibleTargets?.length || unread.ambiguousGlobalSignalRegions?.length) this.publish({ phase: 'selecting' })
      return selectEligibleUnread(this, beforeFrame, revision)
    }`);
    runtime=once(runtime,'    if (chatDifference >= scanThreshold && currentPageHasComposer) {',"    if (chatDifference >= scanThreshold && currentPageHasComposer) {\n      if (this.driver.platform === 'wechat') this.publish({ phase: 'selecting' })");
    runtime=once(runtime,"      if (outcome === 'idle' || outcome === 'failed') {\n        await delay", "      if (outcome === 'idle' || outcome === 'failed') {\n        if (this.state.isRunning && this.state.phase === 'selecting') this.publish({ phase: 'scanning' })\n        await delay");
    await fs.writeFile(path.join(native,'runtime-engine.cjs'),runtime);
  }
  if(runtime.includes('      const unread = this.visual.unreadState(beforeFrame.image)\n      if (unread.hasGlobalIndicator')) {
    runtime=once(runtime,'      const unread = this.visual.unreadState(beforeFrame.image)\n      if (unread.hasGlobalIndicator','      const unread = this.visual.unreadState?.(beforeFrame.image) || {}\n      if (unread.hasGlobalIndicator');
    await fs.writeFile(path.join(native,'runtime-engine.cjs'),runtime);
  }
  if(!runtime.includes('wechat_observed_animation_only')) {
    runtime=once(runtime,'          const effectiveDifference = motionIsTransient(motion.analysis, scanThreshold)',`          // A previously observed no-reply scene does not need another model
          // request merely to learn its first moving sticker. Persistent pixels
          // (including new text inside that sticker's area) still release it.
          if (this.driver.platform === 'wechat' && scanCircuitKey &&
              this.wechatLastNoReplyObservation &&
              observationKey(previous, referenceLayout, this.wechatMotionVisit || 0) === this.wechatLastNoReplyObservation &&
              localMotionSceneKey(previous, referenceLayout, this.wechatMotionVisit || 0) === localMotionSceneKey(first, layout, this.wechatMotionVisit || 0) &&
              motionIsTransient(motion.analysis, scanThreshold) &&
              this.armMotionProfile(scanCircuitKey, motion.analysis.motionRegions, messageRegion)) {
            this.baseline = motion.frame
            this.wechatLastNoReplyObservation = observationKey(motion.frame, this.visual.layout(motion.frame.image), this.wechatMotionVisit || 0)
            this.diagnostic('wechat_observed_animation_only model_skipped=true history_added=false')
            if (hasUnread) return this.routeUnreadCandidate(motion.frame, revision, hasUnread)
            return 'idle'
          }
          const effectiveDifference = motionIsTransient(motion.analysis, scanThreshold)`);
    await fs.writeFile(path.join(native,'runtime-engine.cjs'),runtime);
  }
  await fs.copyFile(path.join(root,'client/native-wechat/observation-guard.cjs'),path.join(native,'observation-guard.cjs'));
  if(!runtime.includes('syncVisibleMessages:')) {
    runtime=once(runtime,'      requestID: timingRequestID,',`      requestID: timingRequestID,
      syncVisibleMessages: this.driver.platform === 'wechat' && (!context.previousPng || context.identityReferenceImage && localMotionSceneKey({ ...frame, image: context.identityReferenceImage }, this.visual.layout(context.identityReferenceImage), 0) !== localMotionSceneKey(frame, currentLayout, 0)),
      visibleSnapshotID: this.driver.platform === 'wechat' ? observationKey(frame, currentLayout, 0) : undefined,`);
    await fs.writeFile(path.join(native,'runtime-engine.cjs'),runtime);
  }
  const agentClientPath=path.join(native,'agent-client.cjs');
  let agentClient=await fs.readFile(agentClientPath,'utf8');
  if(!agentClient.includes('sync_visible_messages')) {
    agentClient=once(agentClient,'body.local_context = { operation_mode:',"body.local_context = { ...(options.syncVisibleMessages && /^[a-f0-9]{64}$/i.test(options.visibleSnapshotID || '') ? { sync_visible_messages: true, visible_snapshot_id: options.visibleSnapshotID } : {}), operation_mode:");
    await fs.writeFile(agentClientPath,agentClient);
  }
  await fs.copyFile(path.join(root, 'client/native-wechat/runtime-history.cjs'), path.join(native, 'runtime-history.cjs'));
  await fs.copyFile(path.join(root,'client/native-wechat/unread-router.cjs'),path.join(native,'unread-router.cjs'));
  await fs.copyFile(path.join(root,'client/native-wechat/composer-geometry.cjs'),path.join(native,'composer-geometry.cjs'));
  const visualPath=path.join(native,'visual-state.cjs');
  let visual=await fs.readFile(visualPath,'utf8');
  if(!visual.includes("require('./composer-geometry.cjs')")) {
    visual=once(visual,"'use strict'\n","'use strict'\nconst { findWechatComposerTop } = require('./composer-geometry.cjs')\n");
    visual=once(visual,'function wechatComposerTop(image, chatLeft, conversationRight, fallback) {',`function wechatComposerTop(image, chatLeft, conversationRight, fallback) {
  const neutralEditorFrame = findWechatComposerTop(image, chatLeft, conversationRight)
  if (neutralEditorFrame !== null) return neutralEditorFrame`);
    await fs.writeFile(visualPath,visual);
  }
  const decisionPath=path.join(native,'decision.cjs');
  let decision=await fs.readFile(decisionPath,'utf8');
  if(decision.includes('return noReply(conversation, incomingSummary)'))decision=once(decision,'return noReply(conversation, incomingSummary)',"return { ...noReply(conversation, incomingSummary), requestID: text(value.request_id ?? value.requestID) }");
  decision=decision.replace('text(value?.incoming_summary ?? value?.incomingSummary).slice(0, 300)','text(value?.incoming_summary ?? value?.incomingSummary).slice(0, 8000)');
  await fs.writeFile(decisionPath,decision);
  let bridge = await fs.readFile(path.join(native, 'bridge.cjs'), 'utf8');
  if (!bridge.includes("case 'delete_history_message':")) {
    bridge = once(bridge, "      case 'discard_reply':", "      case 'delete_history_message':\n        engine.deleteHistoryMessage(command.entryID, command.part)\n        break\n      case 'discard_reply':");
    await fs.writeFile(path.join(native, 'bridge.cjs'), bridge);
  }
  let timeline = await fs.readFile(path.join(native, 'timeline-store.cjs'), 'utf8');
  if (!timeline.includes('hiddenIncoming: entry.hiddenIncoming')) {
    timeline = once(timeline, "    id: String(entry.id || ''),", "    id: String(entry.id || ''),\n    hiddenIncoming: entry.hiddenIncoming === true, hiddenReply: entry.hiddenReply === true,");
    await fs.writeFile(path.join(native, 'timeline-store.cjs'), timeline);
  }
  const mainPath = path.join(unpacked, 'out/main/index.js');
  let main = await fs.readFile(mainPath, 'utf8');
  if (!main.includes('case "deleteHistoryMessage":')) {
    main = once(main, '        case "discardReply":\n          await this.adapter.discardReply();', `        case "deleteHistoryMessage":
          if (typeof this.adapter.command !== 'function') throw new Error('当前平台暂不支持单条消息删除。');
          await this.adapter.command('delete_history_message', {entryID: command.entryID, part: command.part});
          break;
        case "discardReply":
          await this.adapter.discardReply();`);
    await fs.writeFile(mainPath, main);
  }
  if(!main.includes('case "refreshHistory":')) {
    main=once(main,'        case "deleteHistoryMessage":',"        case \"refreshHistory\":\n          if(typeof this.adapter.command === 'function') await this.adapter.command('get_state');\n          break;\n        case \"deleteHistoryMessage\":");
    await fs.writeFile(mainPath,main);
  }
  const assets = path.join(unpacked, 'out/renderer/assets');
  for (const name of ['workspace.mjs', 'workspace.css', 'reception-messages.mjs', 'reception-chat.css', 'message-workspace.mjs']) await fs.copyFile(path.join(root, 'client', name), path.join(assets, 'lf-workspace', name));
  const rendererPath = path.join(assets, 'index-DJYYLcm8.js');
  let renderer = await fs.readFile(rendererPath, 'utf8');
  if (!renderer.includes('lumaFeatures().ReceptionMessageCard')) {
    const start = renderer.indexOf('function TimelineCard('), end = renderer.indexOf('function ReplyContents(', start);
    if (start < 0 || end < start) throw Error('Timeline component boundary changed');
    renderer = renderer.slice(0, start) + `function TimelineCard({entry}) {
  return jsxRuntimeExports.jsx(lumaFeatures().ReceptionMessageCard,{entry,renderContents:contents=>jsxRuntimeExports.jsx(ReplyContents,{contents})});
}
` + renderer.slice(end);
    await fs.writeFile(rendererPath, renderer);
  }
  if(!renderer.includes('lumaFeatures().AgentGenerationStatus')) {
    const at=renderer.indexOf('className: "timeline"');
    const start=renderer.lastIndexOf('/* @__PURE__ */ jsxRuntimeExports.jsx(',at),end=renderer.indexOf('\n    ] }),',at);
    if(at<0||start<0||end<at)throw Error('Runtime progress timeline boundary changed');
    renderer=renderer.slice(0,start)+`jsxRuntimeExports.jsxs("section",{ref:timelineRef,className:"timeline","aria-live":"polite",children:[
      state.timeline.length ? state.timeline.map(entry=>jsxRuntimeExports.jsx(TimelineCard,{entry},entry.id)) : jsxRuntimeExports.jsx(LumaChatWelcome,{state}),
      jsxRuntimeExports.jsx(lumaFeatures().AgentGenerationStatus,{state})
    ]})`+renderer.slice(end);
    await fs.writeFile(rendererPath,renderer);
  }
  if(!renderer.includes('// luma-load-history')) {
    renderer=once(renderer,'  const timelineRef = reactExports.useRef(null);',`  // luma-load-history: load persisted messages without starting the receiver.
  reactExports.useEffect(()=>{if(account.authenticated)void window.lumaflow.command({type:'refreshHistory'}).catch(()=>{});},[account.authenticated]);
  const timelineRef = reactExports.useRef(null);`);
    await fs.writeFile(rendererPath,renderer);
  }
  if(!renderer.includes('lumaFeatures().ReceptionTimeline')) {
    renderer=once(renderer,'state.timeline.length ? state.timeline.map(entry=>jsxRuntimeExports.jsx(TimelineCard,{entry},entry.id)) : jsxRuntimeExports.jsx(LumaChatWelcome,{state}),',
      'state.timeline.length ? jsxRuntimeExports.jsx(lumaFeatures().ReceptionTimeline,{entries:state.timeline,renderContents:contents=>jsxRuntimeExports.jsx(ReplyContents,{contents})}) : jsxRuntimeExports.jsx(LumaChatWelcome,{state}),');
    renderer=once(renderer,'  }, [state.timeline]);','  }, [state.timeline,state.phase]);');
    await fs.writeFile(rendererPath,renderer);
  }
  if (!renderer.includes('lumaFeatures().ReceptionModelPicker')) {
    renderer=once(renderer,"  const [runtimeAction, setRuntimeAction] = reactExports.useState(null);","  const [receptionModelSaving,setReceptionModelSaving] = reactExports.useState(false);\n  const [runtimeAction, setRuntimeAction] = reactExports.useState(null);");
    renderer=once(renderer,"disabled: runtimeAction !== null || proactiveTaskBlocksAutoReply || !state.isRunning && permissionStartBlocked,","disabled: runtimeAction !== null || proactiveTaskBlocksAutoReply || !state.isRunning && (permissionStartBlocked || receptionModelSaving),");
    renderer=once(renderer,"              /* @__PURE__ */ jsxRuntimeExports.jsxs(\"div\", { className: \"mode-picker-wrap\", ref: modePickerRef, children: [","              state.platform === \"wechat\" ? jsxRuntimeExports.jsx(lumaFeatures().ReceptionModelPicker,{disabled:state.isRunning || runtimeAction !== null,onSaving:setReceptionModelSaving}) : null,\n              /* @__PURE__ */ jsxRuntimeExports.jsxs(\"div\", { className: \"mode-picker-wrap\", ref: modePickerRef, children: [");
    await fs.writeFile(rendererPath,renderer);
  }
  await installWechatResponsiveness(root, native, assets);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await installReceptionRepair(path.resolve(import.meta.dirname, '..'));
