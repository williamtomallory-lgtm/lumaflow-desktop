'use strict'
const fs = require('node:fs')
const path = require('node:path')
function loadRecognition() {
  try {
    const file = process.env.LUMAFLOW_RECOGNITION_CONFIG || path.resolve(__dirname, '../../../../data/wechat-recognition.json')
    const config = JSON.parse(fs.readFileSync(file, 'utf8'))
    return config && config.window && config.regions ? config : null
  } catch { return null }
}
function applyRegions(layout, image, config) {
  if (!config) return layout
  if (image.width !== config.window.width || image.height !== config.window.height) throw Error('微信窗口尺寸已变化，请停止托管后重新连接并识别。')
  const r = config.regions
  return { ...layout, conversationList: r.contacts, header: r.header, chat: r.messages, latestMessages: r.messages, composer: r.composer,
    composerInput: { x: r.composer.x + r.composer.width * .02, y: r.composer.y + r.composer.height * .1, width: r.composer.width * .96, height: r.composer.height * .8 } }
}
function assertBinding(result, config) {
  if (config && (String(result.handle) !== String(config.window.handle) || Number(result.processId) !== Number(config.window.processId))) throw Error('微信窗口已变化，请停止托管后重新连接并识别。')
}
module.exports = { loadRecognition, applyRegions, assertBinding }
