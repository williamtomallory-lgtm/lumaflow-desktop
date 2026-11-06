'use strict'
const normalize = value => String(value || '').normalize('NFKC').replace(/\s+/gu, '').trim()
const hasMedia = value => /\[(?:图片|文件|语音|表情|视频|image|file|voice|sticker)\]/iu.test(value)

function samePendingText(decision, observation) {
  return observation?.decision === 'reply'
    && observation.message_context?.conversation_type === 'private'
    && normalize(observation.conversation) === normalize(decision.conversation)
    && normalize(decision.incomingSummary).length > 0
    && !hasMedia(decision.incomingSummary) && !hasMedia(observation.query)
    && normalize(decision.incomingSummary) === normalize(observation.query)
}

async function verifyWechatDraft(runtime, decision, reference, candidate, revision, headerFingerprint) {
  const failed = (reason, metrics = {}) => ({ current: false, frame: candidate, reason, metrics })
  if (runtime.driver.platform !== 'wechat' || typeof runtime.agent.observe !== 'function') return failed('chat_changed')
  const sameWindow = (a, b) => a?.image?.width === b?.image?.width && a?.image?.height === b?.image?.height
    && Boolean(a?.window?.handle) && a.window.handle === b?.window?.handle
    && headerFingerprint(a.image, runtime.visual.layout(a.image), 'wechat') === headerFingerprint(b.image, runtime.visual.layout(b.image), 'wechat')
    && Boolean(headerFingerprint(a.image, runtime.visual.layout(a.image), 'wechat'))
  if (!sameWindow(reference, candidate)) return failed('conversation_changed')
  try {
    const observation = await runtime.agent.observe(candidate.png)
    runtime.ensureActive(revision)
    if (!samePendingText(decision, observation)) return failed('chat_changed')
    const stable = await runtime.driver.capture()
    runtime.ensureActive(revision)
    if (!sameWindow(candidate, stable) || !runtime.visual.hasComposer(stable.image)) return failed('conversation_changed')
    const layout = runtime.visual.layout(stable.image)
    const region = layout.latestMessages || layout.messages
    const difference = runtime.visual.difference(candidate.image, stable.image, region)
    if (!region || !Number.isFinite(difference) || difference >= 0.002) return failed('chat_changed', { verification_difference_ppm: Math.round(difference * 1e6) })
    return { current: true, frame: stable, reason: 'visual_change_only', metrics: { semantic_recheck: true, verification_difference_ppm: Math.round(difference * 1e6) } }
  } catch (error) {
    runtime.ensureActive(revision)
    return failed('verification_unavailable')
  }
}

const reasonLabels = {
  chat_changed: '生成回复时，聊天区出现了新消息或内容变化，旧草稿未发送，等待重新理解。',
  conversation_changed: '生成回复时，微信会话或窗口发生变化，旧草稿未发送。',
  verification_unavailable: '画面发生变化后未能重新确认来信，旧草稿未发送。',
  manual_discard: '这条草稿已由你手动丢弃，未发送。',
}
module.exports = { samePendingText, verifyWechatDraft, reasonLabels }
