'use strict'
const crypto = require('node:crypto')

function valid(frame) {
  const image = frame?.image
  return frame?.window?.handle && image && Number.isInteger(image.width) && Number.isInteger(image.height) && image.width > 0 && image.height > 0 && image.data?.length === image.width * image.height * 4
}
function rectangle(image, region) {
  if (!region || !['x', 'y', 'width', 'height'].every(key => Number.isFinite(region[key]))) return null
  const x = Math.max(0, Math.floor(region.x * image.width)), y = Math.max(0, Math.floor(region.y * image.height))
  const right = Math.min(image.width, Math.ceil((region.x + region.width) * image.width)), bottom = Math.min(image.height, Math.ceil((region.y + region.height) * image.height))
  return right - x >= 8 && bottom - y >= 4 ? { x, y, width: right - x, height: bottom - y } : null
}
function updateRegion(hash, image, rect) {
  hash.update(JSON.stringify(rect))
  const bytes = Buffer.from(image.data.buffer, image.data.byteOffset, image.data.byteLength)
  for (let y = rect.y; y < rect.y + rect.height; y++) hash.update(bytes.subarray((y * image.width + rect.x) * 4, (y * image.width + rect.x + rect.width) * 4))
}
// This key is only a window-local motion scope. A truncated title is NOT a
// contact identity and is never sent as conversation_external_id or a send proof.
function localMotionSceneKey(frame, layout, visit = 0) {
  if (!valid(frame) || !layout?.chat) return null
  const image = frame.image, scale = Number(image.dpiScale) || 1
  const header = rectangle(image, layout.header || { x: layout.chat.x, y: 34 * scale / image.height, width: Math.min(layout.chat.width, 750 * scale / image.width), height: 42 * scale / image.height })
  if (!header) return null
  const hash = crypto.createHash('sha256')
  hash.update(JSON.stringify(['wechat-window-motion-v1', String(frame.window.handle), image.width, image.height, visit]))
  updateRegion(hash, image, header)
  return 'wechat-window-motion:' + hash.digest('hex')
}
function observationKey(frame, layout, visit = 0) {
  const scene = localMotionSceneKey(frame, layout, visit)
  if (!scene) return null
  const region = rectangle(frame.image, layout.messages || layout.chat)
  if (!region) return null
  const hash = crypto.createHash('sha256').update(scene)
  updateRegion(hash, frame.image, region)
  return hash.digest('hex')
}
module.exports = { localMotionSceneKey, observationKey }
