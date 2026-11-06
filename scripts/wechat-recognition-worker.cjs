'use strict'
const path = require('node:path')
const fs = require('node:fs')
const {PNG} = require('pngjs')
const root = path.resolve(__dirname, '..'), bridge = path.join(root,'app/resources/native/win32-local')
const { WindowsDriver } = require(path.join(bridge,'windows-driver.cjs'))
const { VisualState } = require(path.join(bridge,'visual-state.cjs'))
const { rowsFromOCR } = require(path.join(bridge,'contacts-ocr.cjs'))
const driver = new WindowsDriver('wechat')
let cancelled=false
const cancel=()=>{cancelled=true;driver.cancelPending()}
const onMessage=message=>{if(message?.type==='cancel')cancel()}
process.on('message',onMessage)
const deadline = setTimeout(cancel, 30000)
deadline.unref()
;(async () => {
  try {
    let frame = await driver.capture(); const visual = new VisualState('wechat')
    if(cancelled)throw Error('读取已停止。')
    const layout = (visual.automaticLayout ? visual.automaticLayout(frame.image) : visual.detectedLayout(frame.image)).layout
    const scale = frame.image.dpiScale || 1
    const headerLeft=layout.chat.x+14*scale/frame.image.width;
    const header = { x: headerLeft, y: 34*scale/frame.image.height, width: Math.min(750*scale/frame.image.width,1-70*scale/frame.image.width-headerLeft), height: 42*scale/frame.image.height }
    const messages = { ...layout.chat, y: Math.max(layout.chat.y,header.y+header.height), height: layout.composer.y-Math.max(layout.chat.y,header.y+header.height) }
    let regions={ contacts:layout.conversationList,header,messages,composer:layout.composer };
    try { const saved=JSON.parse(fs.readFileSync(process.env.LUMAFLOW_RECOGNITION_CONFIG || path.join(root,'data/wechat-recognition.json'),'utf8'));if(saved.window.handle===frame.window.handle&&saved.window.processId===frame.window.processId&&saved.window.width===frame.image.width&&saved.window.height===frame.image.height)regions=saved.regions; }catch{}
    if(['up','down'].includes(process.argv[2])) {
      const region=regions.contacts;
      await driver.invoke({action:'wechat-scroll-list',previewOnly:true,direction:process.argv[2],normalizedX:region.x+region.width*.55,normalizedY:region.y+region.height*.55});
      frame=await driver.capture();
    }
    const r=regions.contacts,x=Math.floor(r.x*frame.image.width),y=Math.floor(r.y*frame.image.height),width=Math.min(frame.image.width-x,Math.ceil(r.width*frame.image.width)),height=Math.min(frame.image.height-y,Math.ceil(r.height*frame.image.height)),crop=new PNG({width,height});
    PNG.bitblt(frame.image,crop,x,y,width,height,0,0);
    const cropPNG=PNG.sync.write(crop),ocr=await driver.invoke({action:'ocr-text',imageBase64:cropPNG.toString('base64')}).catch(()=>({lines:[]}));
    const rows=rowsFromOCR(crop,ocr.lines);
    if(cancelled)throw Error('读取已停止。')
    console.log(JSON.stringify({ ok: true, image: 'data:image/png;base64,'+frame.png.toString('base64'),contacts_image:'data:image/png;base64,'+cropPNG.toString('base64'),rows, window: { handle: frame.window.handle, processId:frame.window.processId,width:frame.image.width,height:frame.image.height }, regions }))
  } catch(e) { console.log(JSON.stringify({ok:false,error:e.message})) }
  finally { clearTimeout(deadline);driver.cancelPending();process.off('message',onMessage);if(process.connected)process.disconnect() }
})()
