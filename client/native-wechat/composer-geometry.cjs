'use strict'
const frameCache=new WeakMap()

// WeChat 4.x draws a rounded, neutral editor frame. A green message bubble may
// be a stronger horizontal edge, so require the neutral line plus blank padding
// directly inside the editor instead of choosing the strongest edge on screen.
function findWechatComposerTop(image, chatLeft, conversationRight) {
  const cached=frameCache.get(image)
  if(cached&&cached.left===chatLeft&&cached.right===conversationRight)return cached.top
  const left=Math.ceil(chatLeft*image.width+18),right=Math.floor(conversationRight*image.width-18)
  if(right-left<180)return null
  const pixel=(x,y)=>{const i=(y*image.width+x)*4;return [image.data[i],image.data[i+1],image.data[i+2]]}
  const bright=c=>Math.min(...c)>=245&&Math.max(...c)-Math.min(...c)<=8
  const candidates=[]
  for(let y=Math.floor(image.height*.30);y<Math.floor(image.height*.93);y++){
    let border=0,padding=0,total=0
    for(let x=left;x<=right;x+=8){
      const c=pixel(x,y),above=pixel(x,y-2),inside=pixel(x,Math.min(image.height-1,y+10))
      if(Math.max(...c)-Math.min(...c)<=10&&Math.min(...c)>=160&&Math.max(...c)<=244
        &&Math.min(...above)-Math.min(...c)>=3&&Math.min(...inside)-Math.min(...c)>=3)border++
      if(bright(inside))padding++
      total++
    }
    if(border/total>=.72&&padding/total>=.85)candidates.push({y,coverage:border/total})
  }
  candidates.sort((a,b)=>b.coverage-a.coverage||b.y-a.y)
  const top=candidates.length?candidates[0].y/image.height:null
  frameCache.set(image,{left:chatLeft,right:conversationRight,top})
  return top
}
module.exports={findWechatComposerTop}
