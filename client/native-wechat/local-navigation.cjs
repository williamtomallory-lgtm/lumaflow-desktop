'use strict'

// Badge coordinates belong to the complete window; OCR row rectangles belong
// to the sidebar crop. Only an unambiguous overlap provides unread evidence.
async function collectLocalNavigation(frame, region, unread, driver) {
  if (!unread?.visibleTargets?.length || typeof driver.recognizeContactRows !== 'function') return null
  const observed_at = Date.now()
  const recognized = await driver.recognizeContactRows(frame, region)
  if (!Array.isArray(recognized) || recognized.length > 20) return null
  const rows = [...recognized]
  const hits = []
  for (const target of unread.visibleTargets) {
    const x = (target.normalizedX - region.x) / region.width
    const y = (target.normalizedY - region.y) / region.height
    const matches = rows.filter(row => row.rect && x >= row.rect.x && x <= row.rect.x + row.rect.width
      && y >= row.rect.y && y <= row.rect.y + row.rect.height)
    if (matches.length === 1) {
      hits.push(matches[0])
      continue
    }
    if (matches.length || rows.length >= 20 || x < 0 || x > 1 || y < 0 || y > 1 ||
        typeof driver.recognizeUnreadTitle !== 'function') continue
    const title = await driver.recognizeUnreadTitle(frame, region, target)
    if (!title || title.length > 120 || /\.\.\.|…|\r|\n/u.test(title)) continue
    const rowHeight = Math.max(0.016, 48 * (frame.image.dpiScale || 1) / (frame.image.height * region.height))
    const top = Math.max(0, y - rowHeight / 4)
    const row = { title, source: 'local_ocr', rect: { x: 0, y: top, width: 1, height: Math.min(rowHeight, 1 - top) } }
    rows.push(row)
    hits.push(row)
  }
  if (!hits.length) return null
  return { observed_at, rows: rows.map(row => ({ title: row.title, source: row.source,
    title_complete: typeof row.title === 'string' && row.duplicate_title !== true && !/\.\.\.|…/.test(row.title),
    unread: hits.includes(row), preview_text: row.preview_text || '',
    mentioned_self: /@|mentioned you/iu.test(row.preview_text || ''), mention_text: row.preview_text || '', rect: row.rect,
  })) }
}

module.exports = { collectLocalNavigation }
