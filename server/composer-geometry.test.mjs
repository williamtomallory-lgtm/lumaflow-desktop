import test from 'node:test';
import assert from 'node:assert/strict';
import geometry from '../client/native-wechat/composer-geometry.cjs';
const {findWechatComposerTop}=geometry;
function fixture(){const width=1000,height=1200,data=Buffer.alloc(width*height*4,249);for(let i=3;i<data.length;i+=4)data[i]=255;return {width,height,data};}
function rectangle(image,x,y,width,height,color){for(let top=y;top<y+height;top++)for(let left=x;left<x+width;left++){const i=(top*image.width+left)*4;color.forEach((value,k)=>image.data[i+k]=value);}}
test('a long green reply cannot replace the neutral editor border as the composer top',()=>{
  const image=fixture();rectangle(image,510,800,440,130,[160,235,150]);rectangle(image,420,1020,555,1,[210,210,210]);
  assert.equal(findWechatComposerTop(image,.4,.99),1020/1200);
});
test('message bubbles without an editor frame do not invent a usable input region',()=>{
  const image=fixture();rectangle(image,510,800,440,130,[160,235,150]);rectangle(image,420,1020,400,1,[210,210,210]);
  assert.equal(findWechatComposerTop(image,.4,.99),null);
});
