'use strict'

// Badge coordinates belong to the complete window; OCR row rectangles belong
// to the sidebar crop. Only an unambiguous overlap provides unread evidence.
async function collectLocalNavigation(frame, region, unread, driver) {
  if (!unread?.visibleTargets?.length || typeof driver.recognizeContactRows !== 'function') return null
  const observed_at = Date.now()
  const rows = await driver.recognizeContactRows(frame, region)
  if (!Array.isArray(rows) || !rows.length || rows.length > 20) return null
  const hits = unread.visibleTargets.map(target => {
    const x = (target.normalizedX - region.x) / region.width
    const y = (target.normalizedY - region.y) / region.height
    const matches = rows.filter(row => row.rect && x >= row.rect.x && x <= row.rect.x + row.rect.width
      && y >= row.rect.y && y <= row.rect.y + row.rect.height)
    return matches.length === 1 ? matches[0] : null
  }).filter(Boolean)
  if (!hits.length) return null
  return { observed_at, rows: rows.map(row => ({ title: row.title, source: row.source,
    title_complete: typeof row.title === 'string' && row.duplicate_title !== true && !/\.\.\.|…/.test(row.title),
    unread: hits.includes(row), preview_text: row.preview_text || '',
    mentioned_self: /@|mentioned you/iu.test(row.preview_text || ''), mention_text: row.preview_text || '', rect: row.rect,
  })) }
}

module.exports = { collectLocalNavigation }
