'use strict'
const {PNG}=require('pngjs')
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const {readWechatHeader}=require('./wechat-header.cjs')
const duration=/^(?:[）)〉»›❯]+\s*)?(?:[1-9]|[1-5]\d|60)\s*(?:["″”〃秒]|''|’’|′′)$/u
function bounds(line) {
  if(!line.words?.length)return null
  return {text:String(line.text||'').trim(),x:Math.min(...line.words.map(w=>w.x)),right:Math.max(...line.words.map(w=>w.x+w.width)),y:Math.min(...line.words.map(w=>w.y)),bottom:Math.max(...line.words.map(w=>w.y+w.height))}
}
async function scan(driver,frame,layout){
  const im=frame.image, left=Math.round(layout.chat.x*im.width),top=Math.max(Math.round(76*(im.dpiScale||1)),Math.round(layout.chat.y*im.height))
  const width=im.width-left,height=Math.round(layout.composer.y*im.height)-top
  if(width<180||height<60)return []
  const crop=new PNG({width,height});PNG.bitblt(im,crop,left,top,width,height,0,0)
  const data=await driver.invoke({action:'ocr-text',imageBase64:PNG.sync.write(crop).toString('base64')})
  return (data.lines||[]).map(bounds).filter(Boolean).sort((a,b)=>a.y-b.y).map(r=>({...r,x:r.x+left,right:r.right+left,y:r.y+top,bottom:r.bottom+top}))
}
function candidates(rows,frame,layout){
  const x=frame.image.width*layout.chat.x, width=frame.image.width-x,s=frame.image.dpiScale||1
  return rows.filter(r=>duration.test(r.text.normalize('NFKC')) && r.x>x+30*s && r.right<x+width*.49).slice(-6)
}
async function prepare(rt,frame,rev,layout,expected){
  const driver=rt.driver, ensure=()=>rt.ensureActive(rev)
  let rows=await scan(driver,frame,layout);ensure()
  let voices=candidates(rows,frame,layout)
  if(!voices.length)return frame
  const {title}=await readWechatHeader(driver,frame,layout,expected);ensure()
  if(!title)throw Error('语音所在会话无法确认。')
  const fs=require('node:fs'),path=require('node:path')
  const {titleKey}=require('./wechat-header.cjs')
  const state=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../../../data/local-state.json'),'utf8').replace(/^\uFEFF/u,''))
  const rule=state.rules?.find(row=>row.platform==='wechat')
  const key=titleKey(title)
  if(!rule || ['微信团队','服务通知','文件传输助手','微信支付','腾讯新闻',...(rule.deny_titles||[])].some(t=>titleKey(t)===key) || (rule.reply_mode!=='all' && !(rule.allow_titles||[]).some(t=>titleKey(t)===key)))return frame
  const done=new Set()
  for(let count=0;count<6;count++){
    const signature=r=>r.text+':'+Math.round(r.y/4)
    const item=voices.find(r=>!done.has(signature(r)))
    if(!item)break
    done.add(signature(item))
    const before=rows.map(r=>r.text).join('\n')
    const result=await driver.invoke({action:'wechat-voice-transcribe',expectedHandle:String(frame.window.handle),normalizedX:(item.x+item.right)/2/frame.image.width,normalizedY:(item.y+item.bottom)/2/frame.image.height});ensure()
    if(!result.chosen)continue
    let changed=false
    for(let n=0;n<8;n++){
      await pause(n?450:650);const next=await driver.capture();ensure()
      if(String(next.window.handle)!==String(frame.window.handle) || next.image.width!==frame.image.width || next.image.height!==frame.image.height || !(await readWechatHeader(driver,next,layout,title)).title)throw Error('转文字时微信会话已变化。')
      rows=await scan(driver,next,layout);ensure()
      if(rows.map(r=>r.text).join('\n')!==before && !rows.some(r=>/正在转|转换中|转文字中/.test(r.text))){frame=next;changed=true;break}
    }
    if(!changed)throw Error('微信语音转写尚未显示，请稍后重读。')
    voices=candidates(rows,frame,layout)
  }
  return frame
}
module.exports={prepare,candidates}
