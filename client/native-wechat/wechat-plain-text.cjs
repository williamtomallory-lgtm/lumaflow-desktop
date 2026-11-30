'use strict'

const { readWechatHeader } = require('./wechat-header.cjs')

// Keep the fast path to standalone text that can be understood without an image or earlier bubble.
const standalone = /^(?:你好(?:呀)?|您好(?:呀)?|哈喽|(?:请问)?(?:营业时间(?:是什么|是几点|几点到几点)?|几点开门|几点关门|(?:商品|产品)编码[:：]?\s*tzdp\d{3,12}\s*对应的?(?:产品)?型号(?:是)?(?:什么|哪个|多少)))[！!？?。\s]*$/iu

function lineBounds(line) {
  const words = line?.words
  if (!words?.length || words.some(w => ![w.x, w.y, w.width, w.height].every(Number.isFinite))) return null
  return {
    text: String(line.text || '').replace(/(?<=\p{Script=Han})\s+|\s+(?=\p{Script=Han})/gu, '').trim(),
    x: Math.min(...words.map(w => w.x)),
    y: Math.min(...words.map(w => w.y)),
    right: Math.max(...words.map(w => w.x + w.width)),
    bottom: Math.max(...words.map(w => w.y + w.height)),
  }
}

function pixel(image, x, y) {
  const i = (Math.floor(y) * image.width + Math.floor(x)) * 4
  const r = image.data[i], g = image.data[i + 1], b = image.data[i + 2]
  return { hi: Math.max(r, g, b), lo: Math.min(r, g, b) }
}

function latestPlainText(image, lines, scale) {
  const items = lines.map(lineBounds).filter(Boolean).sort((a, b) => a.bottom - b.bottom)
  const last = items.at(-1)
  if (!last || last.bottom > image.height - 9 * scale || last.y < 8 * scale ||
      last.x < 45 * scale || last.x > 115 * scale || last.right > image.width * .72 ||
      !standalone.test(last.text.normalize('NFKC'))) return ''
  // The text has to be inside a neutral inbound bubble and separated from an earlier line.
  const prior = items.at(-2)
  if (prior && last.y - prior.bottom < 16 * scale) return ''
  const y = (last.y + last.bottom) / 2
  const background = pixel(image, image.width * .8, y)
  if (background.hi - background.lo > 15) return ''
  const dark = background.hi < 100
  if (!dark && background.lo < 210) return ''
  let bubble = 0
  for (let dx = 3; dx <= 8; dx++) {
    const { hi, lo } = pixel(image, last.x - dx * scale, y)
    if (hi - lo < 16 && (dark ? lo - background.lo >= 9 && hi < 112
      : background.hi - hi >= 5 && lo > 205)) bubble++
  }
  if (bubble < 4) return ''
  // Detect later visual content the OCR may have missed, including a file card or an outgoing bubble.
  for (let row = Math.ceil(last.bottom + 12 * scale); row < image.height - 3; row += 3) {
    let ink = 0
    for (let x = Math.ceil(12 * scale); x < image.width - 13 * scale; x += 3) {
      const { hi, lo } = pixel(image, x, row)
      if (Math.abs(lo - background.lo) > 30 || hi - lo > 22) ink++
    }
    if (ink > 3) return ''
  }
  return last.text
}

async function localPage(driver, frame, layout, expected) {
  if (!expected || !layout.chat || !layout.composer || typeof driver.invoke !== 'function') return null
  const image = frame.image, scale = image.dpiScale || 1
  const left = Math.round(layout.chat.x * image.width)
  const top = Math.max(Math.round(76 * scale), Math.round(layout.chat.y * image.height))
  const bottom = Math.min(image.height, Math.round(layout.composer.y * image.height))
  if (left < 50 * scale || image.width - left < 220 * scale || bottom - top < 75 * scale) return null
  const { title: heading } = await readWechatHeader(driver, frame, layout, expected)
  if (!heading || /\(\d+\)$/u.test(heading.normalize('NFKC').replace(/\s+/gu, ''))) return null
  const { PNG } = require('pngjs')
  const crop = new PNG({ width: image.width - left, height: bottom - top })
  PNG.bitblt(image, crop, left, top, crop.width, crop.height, 0, 0)
  const result = await driver.invoke({ action: 'ocr-text', imageBase64: PNG.sync.write(crop).toString('base64') })
  const query = latestPlainText(crop, result?.lines || [], scale)
  if (!query) return null
  return { conversation: heading, query, source: 'wechat_plain_text_ocr',
    decision: 'reply', message_context: { conversation_type: 'private', sender_names: [], mentioned_names: [] } }
}

module.exports = { localPage, latestPlainText }
