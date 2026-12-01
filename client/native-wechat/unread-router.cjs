'use strict'
const crypto = require('node:crypto')
const { collectLocalNavigation } = require('./local-navigation.cjs')
const titleKey = value => String(value || '').normalize('NFKC').trim().replace(/\s+/gu, '').replace(/\(\d+\)$/u, '')
function sidebarHash(frame, region) {
  const image = frame.image, hash = crypto.createHash('sha256')
  const left = Math.max(0, Math.floor(region.x * image.width)), right = Math.min(image.width, Math.ceil((region.x + region.width) * image.width))
  const top = Math.max(0, Math.floor(region.y * image.height)), bottom = Math.min(image.height, Math.ceil((region.y + region.height) * image.height))
  const data = Buffer.isBuffer(image.data) ? image.data : Buffer.from(image.data)
  for (let y = top; y < bottom; y++) hash.update(data.subarray((y * image.width + left) * 4, (y * image.width + right) * 4))
  return hash.digest('hex')
}
async function selectEligibleUnread(runtime, frame, revision) {
  if (typeof runtime.agent.navigationCandidates !== 'function' || typeof runtime.driver.openWechatTarget !== 'function') return null
  const region = runtime.visual.layout(frame.image).conversationList
  const key = sidebarHash(frame, region), now = Date.now(), cached = runtime.wechatNavigationCache
  const unread = await runtime.resolvedUnreadState?.(frame)
  const previousKey = runtime.baseline?.image && runtime.baseline.image.width === frame.image.width && runtime.baseline.image.height === frame.image.height ? sidebarHash(runtime.baseline, region) : null
  if (unread && !unread.hasGlobalIndicator && !(unread.visibleTargets?.length) && previousKey === key) return null
  if (cached && cached.key === key && now - cached.at < 15000 && !cached.candidates.length) return null
  if (cached?.key === key && now - cached.lastAttemptAt < 1500) return null
  let entry = cached?.key === key && now - cached.at < 10000 ? cached : null
  if (!entry) {
    let localNavigation = null
    try { localNavigation = await collectLocalNavigation(frame, region, unread, runtime.driver) } catch {}
    runtime.ensureActive(revision)
    if (localNavigation) localNavigation.frame_hash = key
    const started = performance.now()
    const result = await runtime.agent.navigationCandidates(frame.png, { visionCrop: region, localNavigation })
    runtime.ensureActive(revision)
    if (runtime.timing) runtime.timing.navigation_decision_ms = Math.round(performance.now() - started)
    const candidates = (result?.candidates || []).filter(row => row.unread === true && typeof row.title === 'string' && row.title.trim() && !/\.\.\.|…/.test(row.title)
      && (row.chat_type === 'private' || row.chat_type === 'group' && row.mentioned_self === true))
    entry = { key, at: Date.now(), candidates, source: result?.source, frameHash: result?.frame_hash, latencyMs: result?.latency_ms }
    runtime.wechatNavigationCache = entry
  }
  const target = entry.candidates[0]
  if (!target) return null
  const local = ['local_ocr', 'local_laya'].includes(entry.source)
  const fresh = await runtime.driver.capture()
  runtime.ensureActive(revision)
  if ((local && entry.frameHash !== key) || fresh.image.width !== frame.image.width || fresh.image.height !== frame.image.height || sidebarHash(fresh,region) !== key) {
    runtime.wechatNavigationCache=null
    runtime.publish({errorMessage:'联系人列表已变化，本轮重新识别，未切换会话。'})
    return null
  }
  if (local && runtime.timing) { runtime.timing.navigation_source = entry.source; runtime.timing.laya_ms = entry.latencyMs || 0 }
  entry.lastAttemptAt = Date.now()
  const keyboardStarted = performance.now()
  try { await runtime.driver.openWechatTarget(target.title) }
  catch(error) {
    runtime.ensureActive(revision)
    if (!/未能识别微信搜索框|微信搜索框位置或焦点无法核对/.test(String(error?.message))) throw error
    runtime.publish({ errorMessage: '微信搜索焦点未通过核对，本轮未切换会话。' })
    return null
  } finally {
    if (runtime.timing) runtime.timing.navigation_keyboard_ms = Math.round(performance.now() - keyboardStarted)
  }
  runtime.ensureActive(revision)
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 75))
    runtime.ensureActive(revision)
    const selected = await runtime.driver.capture()
    runtime.ensureActive(revision)
    if (!runtime.visual.hasComposer(selected.image)) continue
    const selectedLayout=runtime.visual.layout(selected.image),scale=selected.image.dpiScale||1,headerX=selectedLayout.chat?selectedLayout.chat.x+14*scale/selected.image.width:null
    const header=selectedLayout.header||(headerX===null?undefined:{x:headerX,y:34*scale/selected.image.height,width:Math.min(750*scale/selected.image.width,1-70*scale/selected.image.width-headerX),height:42*scale/selected.image.height})
    const title = await runtime.driver.recognizeChatTitle?.(selected, header)
    runtime.ensureActive(revision)
    if (!title || String(title).split(/\r?\n/).some(line => titleKey(line) === titleKey(target.title))) {
      selected.wechatTargetTitle = target.title
      return selected
    }
  }
  runtime.publish({ errorMessage: '搜索结果与待接待会话不一致，本轮未回复。' })
  return null
}
module.exports = { selectEligibleUnread, sidebarHash, titleKey }
