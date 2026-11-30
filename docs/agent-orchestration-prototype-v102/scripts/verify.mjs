import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require=createRequire(import.meta.url);
const {chromium}=require('E:/DataDocument/ChatGPT/rea-runtime/node_modules/playwright-core');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const base='http://127.0.0.1:18765';
await fs.mkdir(path.join(root,'screenshots'),{recursive:true});
const browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
const report={date:'2026-11-11',baseline:'V1.0.2',scope:'standalone synthetic prototypes only',realWeChatOperations:false,realMessagesSent:false,results:[]};
function inspect(){
  const rgb=v=>{const x=v.match(/[\d.]+/g);return x?x.slice(0,3).map(Number).concat(x.length>3?+x[3]:1):[255,255,255,1]};
  const over=(fg,bg)=>fg.slice(0,3).map((v,i)=>v*fg[3]+bg[i]*(1-fg[3]));
  const lum=c=>c.slice(0,3).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4}).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);
  const contrast=[],small=[],seen=new Set(),walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
  while(walker.nextNode()){
    const n=walker.currentNode,e=n.parentElement;
    if(!n.textContent.trim()||!e||e.closest('script,style,svg,[hidden],[aria-hidden="true"],button:disabled,input:disabled,select:disabled')||!e.getClientRects().length)continue;
    const s=getComputedStyle(e);if(s.visibility==='hidden'||Number(s.opacity)===0)continue;
    let p=e,bg=[255,255,255],layers=[],opacity=1;
    while(p){const ps=getComputedStyle(p);layers.push(rgb(ps.backgroundColor));opacity*=Number(ps.opacity);p=p.parentElement}
    for(const c of layers.reverse())bg=over(c,bg);
    const color=rgb(s.color);color[3]*=opacity;const fg=over(color,bg),ratio=(Math.max(lum(fg),lum(bg))+.05)/(Math.min(lum(fg),lum(bg))+.05);
    const size=parseFloat(s.fontSize),weight=parseInt(s.fontWeight)||400,threshold=size>=24||(size>=18.66&&weight>=700)?3:4.5;
    const key=e.tagName+e.className+s.color+s.fontSize+bg.join();if(seen.has(key))continue;seen.add(key);
    const item={text:n.textContent.trim().slice(0,45),element:e.tagName+'.'+e.className,fontSize:size,ratio:+ratio.toFixed(2),threshold};
    if(ratio+.03<threshold)contrast.push(item);if(size<11.9)small.push(item);
  }
  return {horizontalOverflow:document.documentElement.scrollWidth>innerWidth+1,contrast,smallText:small,brokenImages:[...document.images].filter(i=>!i.complete||i.naturalWidth===0).map(i=>i.src.slice(0,100)),textLength:document.body.innerText.length};
}
try{
for(const number of [1,2,3]){
  const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1,reducedMotion:'reduce'});
  const errors=[],network=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(!r.url().startsWith(base)&&!r.url().startsWith('data:'))network.push(r.url())});
  await page.route('**/*',route=>route.request().url().startsWith(base)||route.request().url().startsWith('data:')?route.continue():route.abort());
  await page.goto(`${base}/design-demos/dir-${number}.html`,{waitUntil:'load'});
  await page.screenshot({path:path.join(root,`screenshots/dir-${number}-desktop.png`)});
  await page.screenshot({path:path.join(root,`screenshots/dir-${number}-full.png`),fullPage:true});
  const checks=[{view:'desktop-initial',...await page.evaluate(inspect)}];
  const nav=await page.locator('nav [data-page],.sidebar [data-page]').evaluateAll(elements=>[...new Set(elements.map(e=>e.dataset.page))]);
  for(const destination of nav){
    const item=page.locator(`[data-page="${destination}"]`).filter({visible:true}).first();
    if(!await item.count())continue;
    await item.click();checks.push({view:`page-${destination}`,...await page.evaluate(inspect)});
  }
  await page.goto(`${base}/design-demos/dir-${number}.html`);
  await page.setViewportSize({width:1024,height:768});checks.push({view:'compact-initial',...await page.evaluate(inspect)});
  await page.screenshot({path:path.join(root,`screenshots/dir-${number}-compact.png`)});
  await page.setViewportSize({width:375,height:812});checks.push({view:'mobile-initial',...await page.evaluate(inspect)});
  await page.screenshot({path:path.join(root,`screenshots/dir-${number}-mobile.png`),fullPage:true});
  report.results.push({prototype:number,title:await page.title(),navigation:nav,errors,externalRequests:network,checks});
  await page.close();
}
const page=await browser.newPage({viewport:{width:1440,height:900}});
await page.goto(base+'/');await page.screenshot({path:path.join(root,'screenshots/comparison.png'),fullPage:true});
await page.goto(base+'/plan.html');await page.screenshot({path:path.join(root,'screenshots/plan-desktop.png')});
await page.setViewportSize({width:375,height:812});await page.screenshot({path:path.join(root,'screenshots/plan-mobile.png')});
await page.close();
report.status=report.results.every(r=>!r.errors.length&&!r.externalRequests.length&&r.checks.every(c=>!c.horizontalOverflow&&!c.brokenImages.length&&!c.smallText.length&&!c.contrast.length))?'PASS':'NEEDS_REVIEW';
await fs.writeFile(path.join(root,'verification.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify({status:report.status,results:report.results.map(r=>({prototype:r.prototype,navigation:r.navigation,errors:r.errors,externalRequests:r.externalRequests,checks:r.checks.map(c=>({view:c.view,overflow:c.horizontalOverflow,brokenImages:c.brokenImages.length,smallText:c.smallText,contrast:c.contrast}))}))},null,2));
}finally{await browser.close()}
