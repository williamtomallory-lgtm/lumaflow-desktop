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
  if (cached && now - cached.at < 1800) return null
  let localNavigation = null
  try { localNavigation = await collectLocalNavigation(frame, region, unread, runtime.driver) } catch {}
  if (localNavigation) { runtime.ensureActive(revision); localNavigation.frame_hash = key }
  const result = await runtime.agent.navigationCandidates(frame.png, { visionCrop: region, localNavigation })
  runtime.ensureActive(revision)
  const candidates = (result?.candidates || []).filter(row => row.unread === true && typeof row.title === 'string' && row.title.trim() && !/\.\.\.|…/.test(row.title)
    && (row.chat_type === 'private' || row.chat_type === 'group' && row.mentioned_self === true))
  runtime.wechatNavigationCache = { key, at: Date.now(), candidates }
  const target = candidates[0]
  if (!target) return null
  if (result.source === 'local_laya') {
    const fresh = await runtime.driver.capture()
    runtime.ensureActive(revision)
    if (result.frame_hash !== key || fresh.image.width !== frame.image.width || fresh.image.height !== frame.image.height || sidebarHash(fresh,region) !== key) {
      runtime.wechatNavigationCache=null
      runtime.publish({errorMessage:'联系人列表已变化，本轮重新识别，未切换会话。'})
      return null
    }
    if (runtime.timing) { runtime.timing.navigation_source = 'local_laya'; runtime.timing.laya_ms = result.latency_ms }
  }
  try { await runtime.driver.openWechatTarget(target.title) }
  catch(error) {
    // Some WeChat 4.x builds do not expose the search edit through UI Automation.
    // This fallback never enters text; its row comes from the already-filtered sidebar image.
    if (!/未能识别微信搜索框|微信搜索框位置或焦点无法核对/.test(String(error?.message)) || typeof runtime.driver.click !== 'function') throw error
    const localRows=await runtime.driver.recognizeContactRows?.(frame,region)||[]
    runtime.ensureActive(revision)
    let rect=localRows.length?localRows.find(row=>titleKey(row.title)===titleKey(target.title))?.rect:target.rect
    if(!rect)rect=unreadAlignedRect(target.rect,localRows,unread,region)
    if(!validRect(rect))throw error
    runtime.ensureActive(revision)
    const fresh = await runtime.driver.capture()
    runtime.ensureActive(revision)
    if (fresh.image.width !== frame.image.width || fresh.image.height !== frame.image.height || sidebarHash(fresh,region) !== key) {
      runtime.wechatNavigationCache=null
      runtime.publish({errorMessage:'联系人列表已变化，本轮重新识别，未切换会话。'})
      return null
    }
    await runtime.driver.click(region.x+region.width*(rect.x+rect.width*.5),region.y+region.height*(rect.y+rect.height*.5))
  }
  runtime.ensureActive(revision)
  const selected = await runtime.driver.capture()
  runtime.ensureActive(revision)
  const selectedLayout=runtime.visual.layout(selected.image),scale=selected.image.dpiScale||1,headerX=selectedLayout.chat?selectedLayout.chat.x+14*scale/selected.image.width:null
  const header=selectedLayout.header||(headerX===null?undefined:{x:headerX,y:34*scale/selected.image.height,width:Math.min(750*scale/selected.image.width,1-70*scale/selected.image.width-headerX),height:42*scale/selected.image.height})
  let title = await runtime.driver.recognizeChatTitle?.(selected, header)
  runtime.ensureActive(revision)
  if (!title) {
    const observed = await runtime.agent.observe(selected.png)
    runtime.ensureActive(revision)
    title = observed?.conversation
  }
  if (!String(title || '').split(/\r?\n/).some(line => titleKey(line) === titleKey(target.title))) {
    runtime.publish({ errorMessage: '搜索结果与待接待会话不一致，本轮未回复。' })
    return null
  }
  if (!runtime.visual.hasComposer(selected.image)) return null
  return selected
}
function validRect(rect) { return rect && ['x','y','width','height'].every(k=>Number.isFinite(rect[k])) && rect.x>=0 && rect.y>=0 && rect.width>=.1 && rect.height>=.015 && rect.height<=.35 && rect.x+rect.width<=1.001 && rect.y+rect.height<=1.001 }
function unreadAlignedRect(rect,rows,unread,region) {
  if(!validRect(rect)||rect.height>.18)return null
  const heights=rows.map(row=>row.rect?.height).filter(value=>Number.isFinite(value)&&value>.02).sort((a,b)=>a-b)
  const typical=heights.length?heights[Math.floor(heights.length/2)]:rect.height
  if(rect.height>typical*1.6)return null
  const hits=(unread?.visibleTargets||[]).map(dot=>({x:(dot.normalizedX-region.x)/region.width,y:(dot.normalizedY-region.y)/region.height}))
    .filter(dot=>dot.x>=rect.x&&dot.x<=rect.x+rect.width&&dot.y>=rect.y-.012&&dot.y<=rect.y+rect.height)
  if(hits.length!==1)return null
  const y=Math.max(rect.y,hits[0].y-.01),height=Math.min(rect.y+rect.height-y,typical*.7)
  const aligned={x:rect.x,y,width:rect.width,height}
  return validRect(aligned)?aligned:null
}
module.exports = { selectEligibleUnread, sidebarHash, titleKey, unreadAlignedRect }
