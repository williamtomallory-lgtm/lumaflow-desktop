const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('E:/DataDocument/ChatGPT/rea-runtime/node_modules/playwright-core');
const assert=require('node:assert/strict');
(async()=>{
 const root=__dirname, results=[],errors=[],external=[];
 const context=await chromium.launchPersistentContext(path.resolve(root,'../../.local-data/function-diagram-tools/verify-profile'),{headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',viewport:{width:1440,height:1000},deviceScaleFactor:1});
 const record=(variant,check)=>results.push({variant,check,pass:true});
 try{
  for(const [i,variant] of ['a','b','c'].entries()){
   const page=await context.newPage();page.on('pageerror',error=>errors.push({variant,error:error.message}));page.on('request',request=>{if(/^https?:/i.test(request.url()))external.push(request.url())});
   const url=pathToFileURL(path.join(root,'design-demos',`dir-${i+1}.html`)).href;
   await page.goto(url);await page.locator('.next-preview-notice').waitFor();
   await page.screenshot({path:path.join(root,'screenshots',`direction-${variant}.png`),fullPage:true});
   const selector=variant==='a'?'#nav':variant==='b'?'#navigation':'#main-nav';
   const nav=await page.locator(selector+' [data-page]').evaluateAll(nodes=>nodes.map(node=>node.dataset.page));
   assert.equal(nav.length,10);
   for(const target of nav){const button=page.locator(selector+` [data-page="${target}"]`);await button.click();assert.equal(await button.getAttribute('aria-current'),'page',target);assert.ok((await page.locator(variant==='a'?'#page':variant==='b'?'#content':'#page-root').innerText()).trim().length>30,target);}
   record(variant,'全部 10 个页面可点击导航');
   await page.goto(url+'?page=platform');
   const click=async action=>page.locator(`[data-next-action="${action}"]`).click();
   await click('sync-start');await page.getByText('请先点击“检测本机账号”，确认来源后再同步。',{exact:true}).waitFor();record(variant,'未检测账号时阻止开始');
   await click('detect');await page.locator('#np-account').selectOption('demo-b');await click('sync-start');await page.getByText(/演示账号 B 尚未登录，本次没有写入历史/).waitFor();record(variant,'未登录账号给出失败原因');
   await page.locator('#np-account').selectOption('demo-a');await click('simulate-space');await page.getByText(/临时副本所在盘空间不足/).waitFor();record(variant,'空间不足异常分支');
   await click('sync-start');await click('sync-cancel');await page.getByText('本次同步已取消。之前成功归档的数据保留。',{exact:true}).waitFor();record(variant,'同步可以取消');
   await click('sync-start');await page.locator('[data-next-action="view-contacts"]').waitFor();record(variant,'全量同步完成并展示结果');
   await page.screenshot({path:path.join(root,'screenshots',`sync-${variant}.png`),fullPage:true});
   await click('sync-start');await page.getByText(/新增 0 条，复用 28 条，没有重复导入/).waitFor();record(variant,'重复同步合并去重');
   await click('view-contacts');await page.locator('#np-contact-search').fill('同名客户');assert.equal(await page.locator('.np-person').count(),2);record(variant,'同名联系人按来源身份分列');
   await page.locator('#np-contact-search').fill('');await page.locator('[data-next-action="person"][data-value="demo-12"]').click();await page.getByText('该联系人在本机快照中没有历史消息。',{exact:true}).waitFor();record(variant,'无历史联系人空状态');
   await page.locator('[data-next-action="person"][data-value="demo-01"]').click();await page.getByText('[图片：原件尚未核验]',{exact:true}).waitFor();record(variant,'媒体原件状态明确');
   await page.screenshot({path:path.join(root,'screenshots',`history-${variant}.png`),fullPage:true});
   await click('select-task-person');await click('create-task');await click('save-task');await page.getByText('请填写名称、内容、时间，并核对对象。',{exact:true}).waitFor();await page.locator('#np-task-reviewed').check();await click('save-task');assert.equal(await page.locator('.np-task-row').count(),1);await click('toggle-task');await page.getByText(/已暂停/).first().waitFor();await click('toggle-task');await click('delete-task');assert.equal(await page.locator('.np-task-row').count(),0);record(variant,'选择身份建任务、校验、暂停恢复删除');
   await page.locator(selector+' [data-page="organize"]').click();await page.locator('[data-next-action="archive-tab"][data-value="memory"]').click();await click('memory-confirm');await page.getByText('已人工确认（演示）',{exact:true}).waitFor();await click('memory-invalidate');await page.getByText('已标记失效（演示）',{exact:true}).waitFor();record(variant,'记忆确认和失效分支');
   await page.locator(selector+' [data-page="knowledge"]').click();await page.locator(variant==='a'?'[data-knowledge="memory"]':'[data-action="knowledge-tab"][data-tab="memory"]').click();await page.getByText('已标记失效（演示）',{exact:true}).waitFor();record(variant,'知识库记忆入口指向同一管理页，状态保留');
   await page.locator(selector+` [data-page="${variant==='a'?'platform':'platforms'}"]`).click();await page.locator('[data-next-action="platform-tab"][data-value="scope"]').click();await click('pick-allow');await page.locator('input[name="np-picked"][value="demo-03"]').check();await click('apply-allow');await click('save-scope');assert.match(await page.locator('#np-allow').inputValue(),/demo-03/);record(variant,'从同步通讯录选择并保存明确接待身份');
   await page.locator('[data-next-action="platform-tab"][data-value="test"]').click();await click('test-reply');await page.getByText('测试回复（演示）',{exact:true}).waitFor();record(variant,'回复测试有可见结果');
   for(const width of [980,375]){
    await page.setViewportSize({width,height:812});await page.goto(url+'?page=platform');
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);assert.equal(overflow,false,`${variant} ${width} 页面不应横向溢出`);
    await page.screenshot({path:path.join(root,'screenshots',`sync-${variant}-${width}.png`),fullPage:true});
    await page.locator('[data-next-action="simulate-space"]').scrollIntoViewIfNeeded();assert.ok(await page.locator('[data-next-action="simulate-space"]').isVisible());const rect=await page.locator('[data-next-action="simulate-space"]').boundingBox();assert.ok(rect.y>=34&&rect.y+rect.height<=813,`${variant} ${width} 操作必须在固定提示条之下并处于屏内`);record(variant,`${width}px 布局无整页横向溢出，底部操作可达`);
   }
   await page.close();await context.setDefaultTimeout(10000);
  }
  const page=await context.newPage();page.on('pageerror',e=>errors.push({variant:'viewer',error:e.message}));await page.setViewportSize({width:1440,height:1000});await page.goto(pathToFileURL(path.join(root,'index.html')).href);
  for(let i=0;i<12;i++){await page.locator('#map-nav button').nth(i).click();await page.locator('#diagram').evaluate(img=>img.complete?Promise.resolve():new Promise(resolve=>img.onload=resolve));assert.ok(await page.locator('#diagram').evaluate(img=>img.naturalWidth>0));}
  await page.locator('#zoom-in').click();await page.locator('#zoom-out').click();await page.locator('#zoom-fit').click();record('viewer','12 张功能图与缩放按钮正常');
  await page.locator('#map-nav button').nth(1).click();await page.screenshot({path:path.join(root,'screenshots','function-map-viewer.png'),fullPage:true});
  await page.setViewportSize({width:375,height:812});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);record('viewer','375px 查看器无整页横向溢出');
  assert.equal(errors.length,0,JSON.stringify(errors));assert.equal(external.length,0,JSON.stringify(external));
  fs.writeFileSync(path.join(root,'verification.json'),JSON.stringify({checkedAt:new Date().toISOString(),status:'PASS',checks:results,consoleErrors:errors,externalRequests:external,usesSyntheticData:true,installedApplicationUpdated:false,productionServiceRestarted:false},null,2));
  console.log(JSON.stringify({status:'PASS',checks:results.length,consoleErrors:errors,externalRequests:external}));
 }catch(error){fs.writeFileSync(path.join(root,'verification.json'),JSON.stringify({status:'FAIL',error:error.message,checks:results,consoleErrors:errors,externalRequests:external},null,2));throw error}
 finally{await context.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
