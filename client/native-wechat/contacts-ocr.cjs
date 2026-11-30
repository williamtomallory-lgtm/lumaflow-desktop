'use strict'
const key=text=>String(text||'').normalize('NFKC').replace(/\s+/gu,'').trim()
function darkBackground(image, word) {
  const x = Math.max(0, Math.floor(word.x))
  const right = Math.min(image.width, Math.ceil(word.x + word.width))
  const rows = [Math.floor(word.y) - 2, Math.ceil(word.y + word.height) + 1]
  let dark = 0, total = 0
  for (const y of rows) {
    if (y < 0 || y >= image.height) continue
    for (let i = x; i < right; i += 2) {
      const p = (y * image.width + i) * 4
      if (image.data[p + 3] === 0) continue
      const hi = Math.max(image.data[p], image.data[p + 1], image.data[p + 2])
      const lo = Math.min(image.data[p], image.data[p + 1], image.data[p + 2])
      if (hi < 115 && hi - lo < 32) dark++
      total++
    }
  }
  return total > 0 && dark > total * .65
}

function titleInk(image,word){
  const left=Math.max(0,Math.floor(word.x)),top=Math.max(0,Math.floor(word.y)),right=Math.min(image.width,Math.ceil(word.x+word.width)),bottom=Math.min(image.height,Math.ceil(word.y+word.height))
  let dark=0,light=0,white=0,green=0,total=0
  for(let y=top;y<bottom;y+=2)for(let x=left;x<right;x+=2){const i=(y*image.width+x)*4,r=image.data[i],g=image.data[i+1],b=image.data[i+2];total++;if(Math.max(r,g,b)<135)dark++;if(Math.min(r,g,b)>170)light++;if(Math.min(r,g,b)>220)white++;if(g>r*1.35&&g>b*1.15&&g>100)green++}
  if (darkBackground(image, word)) return light >= Math.max(4, total * .025)
  return dark>=Math.max(4,total*.025)||green>total*.25&&white>=Math.max(4,total*.025)
}
function hasTrailingEllipsis(image, word) {
  if (!word) return false
  const em = word.height
  const left = Math.ceil(word.x + word.width)
  const right = Math.min(image.width, left + Math.ceil(em * 2.6))
  const top = Math.max(0, Math.floor(word.y))
  const bottom = Math.min(image.height, Math.ceil(word.y + em * 1.1))
  const dark = darkBackground(image, word)
  const marks = []
  let mark
  for (let x = left; x < right; x++) {
    let first = bottom, last = -1
    for (let y = top; y < bottom; y++) {
      const i = (y * image.width + x) * 4
      const channels = [image.data[i], image.data[i + 1], image.data[i + 2]]
      const ink = dark ? Math.min(...channels) > 135 : Math.max(...channels) < 160
      if (!ink) continue
      first = Math.min(first, y)
      last = y
    }
    if (last === -1) { mark = undefined; continue }
    if (!mark) { mark = { x, end: x, top: first, bottom: last }; marks.push(mark) }
    mark.end = x
    mark.top = Math.min(mark.top, first)
    mark.bottom = Math.max(mark.bottom, last)
  }
  const dot = m => m.top >= top + em * 0.55 && m.bottom - m.top <= em * 0.24 && m.end - m.x <= em * 0.28
  return marks.some((a, i) => {
    const b = marks[i + 1], c = marks[i + 2]
    if (!c || ![a, b, c].every(dot)) return false
    const gap = b.x - a.x
    return gap >= em * 0.16 && gap <= em * 0.55 && Math.abs(c.x - b.x - gap) <= Math.max(1, em * 0.14)
      && Math.max(a.bottom, b.bottom, c.bottom) - Math.min(a.bottom, b.bottom, c.bottom) <= Math.max(1, em * 0.12)
  })
}
function rowsFromOCR(image,lines){
  const width=image.width,height=image.height
  const anchors=[]
  for(const line of lines||[]){
    const words=(line?.words||[]).filter(w=>w&&['x','y','width','height'].every(k=>Number.isFinite(w[k]))&&w.width>0&&w.height>0).sort((a,b)=>a.x-b.x)
    const first=words[0]
    if(!first||first.x<width*.16||first.x>width*.48||first.y<0||first.y>height*.94||!titleInk(image,first))continue
    const nameWords=words.filter(w=>w.x<width*.75&&!/^(?:昨天|星期|周[一二三四五六日天]|\d{1,2}:\d{2}|\d{1,2}\/\d{1,2})/u.test(w.text))
    const title=nameWords.map(w=>w.text).join(' ').replace(/(?<=\p{Script=Han})\s+|\s+(?=\p{Script=Han})/gu,'').trim()
    if(!title||title.length>120||/\.\.\.|…|搜索|折叠置顶|文件传输助手|服务通知|微信支付|订阅号消息/u.test(title))continue
    if(hasTrailingEllipsis(image,nameWords.at(-1)))continue
    if(anchors.some(row=>Math.abs(row.y-first.y)<Math.max(row.height,first.height)*2.6))continue
    anchors.push({title,y:first.y,height:first.height})
  }
  anchors.sort((a,b)=>a.y-b.y)
  const gaps=anchors.slice(1).map((row,i)=>row.y-anchors[i].y).filter(gap=>gap>anchors[0].height*2.8&&gap<anchors[0].height*8).sort((a,b)=>a-b)
  const rowHeight=gaps.length?gaps[Math.floor((gaps.length-1)/2)]:Math.max(60,anchors[0]?.height*4||80)
  const seen=new Set()
  return anchors.filter(row=>{const k=key(row.title);if(seen.has(k))return false;seen.add(k);return true}).slice(0,30).map(row=>{
    const y=Math.max(0,row.y-rowHeight*.25),h=Math.min(rowHeight,height-y)
    const preview=(lines||[]).filter(line=>{
      const first=line?.words?.[0]
      return first&&first.x>=width*.16&&first.y>row.y+row.height*.9&&first.y<y+h*.9
    }).map(line=>(line.text||line.words.map(word=>word.text).join(' ')).replace(/(?<=\p{Script=Han})\s+|\s+(?=\p{Script=Han})/gu,'')).join(' ').slice(0,300)
    return {title:row.title,type:'unknown',source:'local_ocr',duplicate_title:anchors.filter(other=>key(other.title)===key(row.title)).length>1,preview_text:preview,rect:{x:0,y:y/height,width:1,height:h/height}}
  })
}
function mergeRecognizedRows(localRows,modelRows,known=[]){
  localRows=normalizeRows(localRows);modelRows=normalizeRows(modelRows)
  const confirmed=new Map((Array.isArray(known)?known:[]).filter(row=>row&&typeof row.title==='string'&&['private','group'].includes(row.type)).map(row=>[key(row.title),row.type]))
  if(!localRows?.length)return modelRows.filter(row=>row.rect.height<=.18)
  const used=new Set(),result=localRows.map(row=>{
    let match=modelRows.find(other=>!used.has(other)&&key(other.title)===key(row.title))
    if(!match)match=modelRows.filter(other=>{
      const r=other.rect,center=r.y+r.height*.5
      return !used.has(other)&&r.height<=row.rect.height*1.8&&center>=row.rect.y&&center<=row.rect.y+row.rect.height
    }).sort((a,b)=>Math.abs(a.rect.y+a.rect.height*.5-row.rect.y-row.rect.height*.5)-Math.abs(b.rect.y+b.rect.height*.5-row.rect.y-row.rect.height*.5))[0]
    if(match)used.add(match)
    const title=match?.title||row.title
    return {...row,title,type:confirmed.get(key(title))||match?.type||'unknown',verify_name:!match}
  })
  for(const row of modelRows)if(!used.has(row)&&row.rect.height<=.18&&!result.some(other=>Math.max(0,Math.min(row.rect.y+row.rect.height,other.rect.y+other.rect.height)-Math.max(row.rect.y,other.rect.y))>Math.min(row.rect.height,other.rect.height)*.25))result.push(row)
  return result.sort((a,b)=>a.rect.y-b.rect.y)
}
function normalizeRows(value){
  const seen=new Set()
  return (Array.isArray(value)?value:[]).filter(row=>{
    const title=typeof row?.title==='string'?row.title.trim():'',r=row?.rect
    if(!title||title.length>120||seen.has(title)||!r||!['x','y','width','height'].every(k=>Number.isFinite(r[k]))||r.x<0||r.y<0||r.width<=0||r.height<=0||r.x+r.width>1.001||r.y+r.height>1.001)return false
    seen.add(title);return true
  }).slice(0,30).map(row=>({...row,title:row.title.trim(),type:['private','group'].includes(row.type)?row.type:'unknown'}))
}
module.exports={rowsFromOCR,mergeRecognizedRows,normalizeRows,hasTrailingEllipsis}
