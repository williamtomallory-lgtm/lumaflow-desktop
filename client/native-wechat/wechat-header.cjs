'use strict'

const titleKey = value => String(value ?? '').normalize('NFKC').replace(/\s+/gu, '').replace(/\(\d+\)$/u, '')

function headerRegion(image, layout) {
  if (layout.header) return layout.header
  const { width, height, dpiScale = 1 } = image
  if (!layout.chat || width < 320 * dpiScale || height < 220 * dpiScale) return undefined
  const left = Math.max(.15, layout.chat.x - 76 * dpiScale / width)
  const right = 1 - 86 * dpiScale / width
  const top = Math.min(32 * dpiScale / height, .04)
  const bottom = Math.min(70 * dpiScale / height, top + .077)
  if (right - left < .12 || bottom <= top) return undefined
  return { x: left, y: top, width: right - left, height: bottom - top }
}

async function readWechatHeader(driver, frame, layout, expected) {
  const region = headerRegion(frame.image, layout)
  if (!region || typeof driver.recognizeChatTitle !== 'function') return { title: '', hadText: false }
  const text = await driver.recognizeChatTitle(frame, region)
  const lines = String(text ?? '').split(/\r?\n/u).map(line => line.trim()).filter(Boolean)
  const title = !expected && lines.length !== 1 ? '' : lines.find(line => line.length <= 120 && !/…|\.{2,}/u.test(line)
    && (!expected || titleKey(line) === titleKey(expected))) || ''
  return { title, hadText: lines.length > 0 }
}

module.exports = { readWechatHeader, headerRegion, titleKey }
