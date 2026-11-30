const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('E:/DataDocument/ChatGPT/rea-runtime/node_modules/playwright-core');
(async () => {
  const root=__dirname;
  const profile=path.resolve(root,'../../.local-data/function-diagram-tools/chrome-profile');
  const context=await chromium.launchPersistentContext(profile,{headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',viewport:{width:1600,height:1000},deviceScaleFactor:1});
  try{
    const page=await context.newPage();
    await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:white"><div id="map"></div></body></html>');
    await page.addScriptTag({path:path.resolve(root,'../../.local-data/function-diagram-tools/mermaid.min.js')});
    await page.evaluate(()=>mermaid.initialize({startOnLoad:false,securityLevel:'strict',htmlLabels:false,theme:'base',fontFamily:'Microsoft YaHei UI,Microsoft YaHei,Segoe UI,sans-serif',themeVariables:{primaryColor:'#eaf3ed',primaryTextColor:'#20372a',primaryBorderColor:'#90ad9b',lineColor:'#90ad9b',fontSize:'18px'},flowchart:{htmlLabels:false,curve:'linear',nodeSpacing:22,rankSpacing:40,padding:14,useMaxWidth:false},maxTextSize:100000}));
    const maps=JSON.parse(fs.readFileSync(path.join(root,'diagram-data.json'),'utf8'));
    const results=[];
    for(let i=0;i<maps.length;i++){
      const item=maps[i];
      const svg=await page.evaluate(async ({source,id})=>{const result=await mermaid.render(id,source);return result.svg},{source:item.mermaid,id:'map'+i});
      await page.locator('#map').evaluate((el,svg)=>{el.innerHTML=svg},svg);
      const portableSvg=await page.locator('#map svg').evaluate(el=>new XMLSerializer().serializeToString(el));
      fs.writeFileSync(path.join(root,'diagrams',item.slug+'.svg'),portableSvg);
      const size=await page.locator('#map svg').evaluate(el=>{const box=el.viewBox.baseVal;el.style.width=box.width+'px';el.style.height=box.height+'px';return{width:Math.ceil(box.width),height:Math.ceil(box.height)}});
      await page.setViewportSize({width:Math.max(900,Math.min(4096,size.width+32)),height:1000});
      await page.locator('#map svg').screenshot({path:path.join(root,'diagrams',item.slug+'.png')});
      results.push({slug:item.slug,...size,rendered:true});
    }
    fs.writeFileSync(path.join(root,'diagram-render-report.json'),JSON.stringify(results,null,2));
    console.log(JSON.stringify({rendered:results.length,results}));
  }finally{await context.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
