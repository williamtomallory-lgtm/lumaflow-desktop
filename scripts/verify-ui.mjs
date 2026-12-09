import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const { _electron } = require(require.resolve('playwright-core', { paths: [root, path.resolve(root, '../rea-runtime')] }));
await fs.mkdir(path.join(root, 'verification'), { recursive: true });
const env = { ...process.env, YIJIAN_LOCAL_TOKEN: (await fs.readFile(path.join(root, 'data/local-token.txt'), 'utf8')).trim(), LUMAFLOW_TEST_PROFILE: path.join(root, 'verification/ui-polish-profile') };
delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ executablePath: path.join(root, 'app/LumaFlow.exe'), env, timeout: 30000 });
const report = { status: 'FAIL', messagesSent: false, views: [], contrastIssues: [], smallText: [], screenshots: [] }, errors = [];
let page;
function inspect(rootElement) {
  const rgb = value => { const match=value.match(/[\d.]+/g); return match ? match.slice(0,3).map(Number).concat(match.length>3?Number(match[3]):1) : [255,255,255,1]; };
  const over = (fg,bg) => fg.slice(0,3).map((n,i)=>n*fg[3]+bg[i]*(1-fg[3]));
  const lum = c => c.slice(0,3).map(n=>{n/=255;return n<=.04045?n/12.92:((n+.055)/1.055)**2.4}).reduce((sum,n,i)=>sum+n*[.2126,.7152,.0722][i],0);
  const issues=[], small=[], seen=new Set(); let textNodes=0;
  const walker=document.createTreeWalker(rootElement,NodeFilter.SHOW_TEXT);
  while(walker.nextNode()) {
    const text=walker.currentNode, el=text.parentElement;
    if(!text.textContent.trim()||!el||el.closest('script,style,svg,[hidden],[aria-hidden="true"],button:disabled,input:disabled,select:disabled')||!el.getClientRects().length)continue;
    const style=getComputedStyle(el); if(style.visibility==='hidden')continue;
    const selector=el.tagName.toLowerCase()+'.'+String(el.className).split(' ').filter(Boolean).join('.');
    const layers=[];let ancestor=el,opacity=1;
    while(ancestor){const cs=getComputedStyle(ancestor);layers.push(rgb(cs.backgroundColor));opacity*=Number(cs.opacity);ancestor=ancestor.parentElement;}
    let background=[255,255,255];for(const layer of layers.reverse())background=over(layer,background);
    const color=rgb(style.color);color[3]*=opacity;
    const foreground=over(color,background), ratio=(Math.max(lum(foreground),lum(background))+.05)/(Math.min(lum(foreground),lum(background))+.05);
    const size=parseFloat(style.fontSize), weight=parseInt(style.fontWeight)||400;
    const threshold=size>=24||(size>=18.66&&weight>=700)?3:4.5;
    const key=selector+style.color+background.join(',')+style.fontSize;
    if(seen.has(key))continue;seen.add(key);textNodes++;
    if(ratio+.02<threshold)issues.push({selector,parent:String(el.parentElement?.className),grandparent:String(el.parentElement?.parentElement?.className),color:style.color,background:background.map(Math.round),ratio:+ratio.toFixed(2),threshold});
    if(size<11.9)small.push({selector,fontSize:size});
  }
  return {textStyles:textNodes,issues,small,horizontalOverflow:document.documentElement.scrollWidth>innerWidth};
}
try {
  page=await app.firstWindow(); page.setDefaultTimeout(15000); page.on('pageerror',error=>errors.push(error.message));
  const nav=page.locator('.settings-nav'); await nav.getByRole('button',{name:'消息与回复',exact:true}).waitFor();
  assert.equal(await nav.getByRole('button',{name:/关于/}).count(),0);
  assert.equal(await nav.getByRole('button').count(),9);
  assert.equal((await page.evaluate(()=>window.lumaflow.getState())).isRunning,false);
  async function audit(name, locator=page.locator('.lf-unified-page:not([hidden])')) {
    await locator.evaluate(async element=>{await Promise.all(element.getAnimations({subtree:true}).filter(animation=>Number.isFinite(animation.effect?.getTiming().iterations)).map(animation=>animation.finished.catch(()=>{})))});
    const content=await locator.innerText(); assert(!/一见\s*AI|关于 LumaFlow|套餐用量/.test(content),'Legacy UI content in '+name);
    const result=await locator.evaluate(inspect); report.views.push({name,textStyles:result.textStyles,horizontalOverflow:result.horizontalOverflow});
    report.contrastIssues.push(...result.issues.map(item=>({view:name,...item}))); report.smallText.push(...result.small.map(item=>({view:name,...item})));
    assert.equal(result.horizontalOverflow,false,'Horizontal overflow in '+name);
    const filename='ui-polish-'+name+'.png'; await page.screenshot({path:path.join(root,'verification',filename)}); report.screenshots.push(filename);
  }
  const sections=[['chat','消息与回复'],['platform','平台设置'],['agents','Agent'],['knowledge','知识库'],['tasks','任务'],['archive','聊天整理'],['reports','运行数据'],['models','模型与 API'],['settings','设置']];
  for(const [name,label] of sections) {
    if (!await nav.isVisible()) await page.getByRole('button',{name:'展开工作空间侧栏',exact:true}).click();
    await nav.getByRole('button',{name:label,exact:true}).click();
    if(name==='knowledge')await page.locator('.lf-knowledge .lf-document-row, .lf-knowledge .lf-empty:not([role="status"])').first().waitFor();
    if(name==='reports')await page.locator('.lf-report-metric').first().waitFor();
    if(name==='agents')await page.getByRole('button',{name:'开始录屏示教',exact:true}).waitFor();
    if(name==='models') {
      const frame=page.frameLocator('iframe[title="模型与 API 设置"]'); await frame.getByRole('tab',{name:'免费模型池',exact:true}).waitFor();
      assert.equal(await frame.locator('html').evaluate(el=>getComputedStyle(el).getPropertyValue('--lf-accent').trim()),'#286044');
      await frame.locator('body').evaluate(async element=>{await Promise.all(element.getAnimations({subtree:true}).filter(animation=>Number.isFinite(animation.effect?.getTiming().iterations)).map(animation=>animation.finished.catch(()=>{})))});
      const pool=await frame.locator('body').evaluate(inspect); report.contrastIssues.push(...pool.issues.map(item=>({view:'models-pool',...item})));report.smallText.push(...pool.small.map(item=>({view:'models-pool',...item})));
      await frame.getByRole('tab',{name:'自定义 API',exact:true}).click();assert.equal(await frame.locator('#key').inputValue(),'');
      await frame.locator('body').evaluate(async element=>{await Promise.all(element.getAnimations({subtree:true}).filter(animation=>Number.isFinite(animation.effect?.getTiming().iterations)).map(animation=>animation.finished.catch(()=>{})))});
      const api=await frame.locator('body').evaluate(inspect); report.contrastIssues.push(...api.issues.map(item=>({view:'models-api',...item})));report.smallText.push(...api.small.map(item=>({view:'models-api',...item})));
      await page.screenshot({path:path.join(root,'verification/ui-polish-custom-api.png')});
      const model=await frame.locator('#model').inputValue();await frame.locator('#model').fill('');await frame.locator('#save').click();await frame.locator('#model-error').waitFor();
      const validation=await frame.locator('body').evaluate(inspect);report.views.push({name:'models-api-validation',textStyles:validation.textStyles,horizontalOverflow:validation.horizontalOverflow});report.contrastIssues.push(...validation.issues.map(item=>({view:'models-api-validation',...item})));report.smallText.push(...validation.small.map(item=>({view:'models-api-validation',...item})));
      await frame.locator('#model').fill(model);await frame.locator('#discard').click();const confirmation=frame.getByRole('dialog',{name:'放弃未保存的连接修改',exact:true});await confirmation.waitFor();await confirmation.evaluate(async element=>{await Promise.all(element.getAnimations().map(animation=>animation.finished.catch(()=>{})))});
      const confirmStyles=await confirmation.evaluate(inspect);report.views.push({name:'models-api-confirmation',textStyles:confirmStyles.textStyles,horizontalOverflow:confirmStyles.horizontalOverflow});report.contrastIssues.push(...confirmStyles.issues.map(item=>({view:'models-api-confirmation',...item})));report.smallText.push(...confirmStyles.small.map(item=>({view:'models-api-confirmation',...item})));
      await confirmation.getByRole('button',{name:'放弃修改',exact:true}).click();await confirmation.waitFor({state:'hidden'});
    }
    await audit(name); assert.equal(await nav.locator('[aria-current="page"]').count(),1);
  }
  await nav.getByRole('button',{name:'消息与回复',exact:true}).click();await page.getByRole('button',{name:'快速跳转',exact:true}).click();
  const command=page.getByRole('dialog',{name:'快速跳转',exact:true});await command.waitFor();await audit('command-palette',command);await command.getByRole('combobox').fill('__no_page__');await audit('command-empty',command);await page.keyboard.press('Escape');await command.waitFor({state:'hidden'});
  await page.getByRole('button',{name:'展开工作空间侧栏',exact:true}).click();
  await nav.getByRole('button',{name:'知识库',exact:true}).click();
  if(await page.locator('.lf-document-row').count()){await page.locator('.lf-document-row').first().getByRole('button',{name:'移除',exact:true}).click();const remove=page.getByRole('dialog',{name:'移除知识资料',exact:true});await remove.waitFor();await audit('knowledge-confirmation',remove);await page.keyboard.press('Escape');await remove.waitFor({state:'hidden'});}
  await nav.getByRole('button',{name:'运行数据',exact:true}).click();
  const actual=await page.evaluate(()=>window.lumaflow.getReport());
  assert.equal(await page.locator('.lf-report-metric').first().locator('strong').innerText(),actual.report.request_count.toLocaleString('zh-CN'));
  const exported=path.join(root,'verification/LumaFlow-运行数据-UI验收.csv');
  await app.evaluate(({dialog},filename)=>{globalThis.__lfOriginalSave=dialog.showSaveDialog;dialog.showSaveDialog=async(...args)=>{globalThis.__lfSaveOptions=args.at(-1);return {canceled:false,filePath:filename}}},exported);
  await page.getByRole('button',{name:'导出运行数据',exact:true}).click();
  await page.locator('.lf-reports-page [role="status"]').filter({hasText:'运行数据已导出'}).waitFor();
  const options=await app.evaluate(()=>globalThis.__lfSaveOptions);assert.equal(options.defaultPath,'LumaFlow-运行数据.csv');assert.equal(options.title,'导出运行数据');
  const csv=await fs.readFile(exported,'utf8');assert(csv.startsWith('\uFEFF'));assert(csv.includes('模型请求,'+actual.report.request_count));assert(!/一见|套餐|积分/.test(csv));
  await app.evaluate(({dialog})=>{dialog.showSaveDialog=globalThis.__lfOriginalSave}); report.export={defaultName:options.defaultPath,actualCSVVerified:true,oldBrandAbsent:true};
  await nav.getByRole('button',{name:'知识库',exact:true}).click();
  if(await page.locator('.lf-document-row').count()) {
    await page.locator('.lf-document-row').first().getByRole('button',{name:'预览',exact:true}).click();
    const preview=page.getByRole('dialog',{name:'资料预览'});await preview.waitFor();await audit('knowledge-preview',preview);await page.getByRole('button',{name:'关闭资料预览',exact:true}).click();
  } else report.knowledgePreviewSkipped=true;
  await nav.getByRole('button',{name:'Agent',exact:true}).click();
  await page.getByRole('button',{name:'开始录屏示教',exact:true}).click();const setup=page.getByRole('dialog',{name:'录屏示教设置'});await setup.waitFor();await setup.getByLabel('仅记录本页按钮步骤',{exact:true}).check();
  await audit('recording-setup',setup);await page.getByRole('button',{name:'关闭录屏示教设置',exact:true}).click();
  await page.locator('.desktop-agent-row').first().getByRole('button',{name:'设置',exact:true}).click();await page.locator('.agent-auto-grow-textarea').first().waitFor();await audit('agent-editor');
  await nav.getByRole('button',{name:'任务',exact:true}).click();await page.getByRole('button',{name:'新建任务',exact:true}).click();
  const task=page.getByRole('dialog',{name:'新建任务',exact:true});await task.waitFor();await audit('task-editor',task);
  await task.locator('.task-date-time-trigger').click();await task.locator('.task-date-time-panel').waitFor();await audit('task-calendar',task);await task.locator('.task-date-time-done').click();
  await page.keyboard.press('Tab');assert(await task.evaluate(element=>element.contains(document.activeElement)));
  await page.keyboard.press('Escape');await task.waitFor({state:'hidden'});report.taskDialogKeyboardNavigation=true;
  await page.evaluate(()=>window.lumaflow.openSettings('cooperation'));await page.locator('.lf-settings-page').waitFor();assert.equal(await page.getByRole('heading',{name:/关于/}).count(),0);
  // Synthetic conversation state exercises actual chat components; no native command or message is sent.
  await nav.getByRole('button',{name:'消息与回复',exact:true}).click();
  const stoppedState=await page.evaluate(()=>window.lumaflow.getState());
  const syntheticState={...stoppedState,isRunning:true,operationMode:'assisted',pendingReplyAvailable:true,currentConversation:'合成界面验收',latestIncomingMessage:'请介绍一下资料库和回复流程。',composerContents:[{kind:'text',text:'合成草稿：待人工确认，不会发送。'}],timeline:['sent','awaitingConfirmation','failed','partiallySent','discarded'].map((status,index)=>({id:'synthetic-ui-'+index,conversation:'合成界面验收',createdAt:new Date().toISOString(),incomingMessage:'合成来信：请提供产品资料。',incomingMessages:[{id:'synthetic-in-'+index,text:'合成来信：请提供产品资料。',time:'12:30'}],contents:[{kind:'text',text:'合成回复：资料已整理，请人工确认。'},{kind:'file',fileName:'合成产品说明.pdf'}],status}))};
  await app.evaluate(({BrowserWindow},state)=>{const contents=BrowserWindow.getAllWindows()[0].webContents;globalThis.__lfActualSend=contents.send.bind(contents);contents.send=(channel,...args)=>channel==='runtime:state'?undefined:globalThis.__lfActualSend(channel,...args);globalThis.__lfActualSend('runtime:state',state)},syntheticState);
  await page.locator('.exchange-card').first().waitFor();await audit('conversation-states');
  await app.evaluate(({BrowserWindow},state)=>{const contents=BrowserWindow.getAllWindows()[0].webContents;contents.send=globalThis.__lfActualSend;contents.send('runtime:state',state)},stoppedState);
  await page.getByRole('button',{name:'启动',exact:true}).waitFor();
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(980,700));
  for(const [name,label] of [['compact-chat','消息与回复'],['compact-agent','Agent'],['compact-knowledge','知识库'],['compact-reports','运行数据'],['compact-settings','设置']]){await nav.getByRole('button',{name:label,exact:true}).click();await audit(name);}
  const chrome=await nav.evaluate(inspect);report.contrastIssues.push(...chrome.issues.map(item=>({view:'sidebar',...item})));report.smallText.push(...chrome.small.map(item=>({view:'sidebar',...item})));
  // Error and empty-state fixtures affect only this isolated Electron process.
  await app.evaluate(({ipcMain})=>{ipcMain.removeHandler('reports:get');ipcMain.handle('reports:get',()=>({ok:false,message:'合成验收：暂时无法读取运行数据，请重试。'}))});
  await nav.getByRole('button',{name:'运行数据',exact:true}).click();await page.locator('.lf-reports-page [role="alert"]').filter({hasText:'合成验收'}).waitFor();await audit('reports-error');
  await app.evaluate(({ipcMain})=>{ipcMain.removeHandler('reports:get');ipcMain.handle('reports:get',()=>({ok:true,report:{request_count:0,reply_count:0,sent_count:0,no_reply_count:0,failed_count:0,assisted_count:0,edited_count:0,attachment_count:0,average_latency_milliseconds:0,p95_latency_milliseconds:0,platform_requests:{wechat:0,wecom:0,qq:0,whatsapp:0}}}))});
  await page.getByRole('button',{name:'刷新',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.lf-report-metric strong')?.textContent==='0');await audit('reports-empty');
  await app.evaluate(({ipcMain})=>{ipcMain.removeHandler('local:workspace-request');ipcMain.handle('local:workspace-request',()=>({status:true,data:{documents:[],summary:{documents:0,products:0,chunks:0,worksheets:0},matches:[]}}))});
  await nav.getByRole('button',{name:'知识库',exact:true}).click();await page.getByRole('button',{name:'刷新',exact:true}).click();await page.locator('.lf-document-row').first().waitFor({state:'hidden'});await audit('knowledge-empty');
  await app.evaluate(({ipcMain})=>{ipcMain.removeHandler('local:workspace-request');ipcMain.handle('local:workspace-request',()=>({status:false,msg:'合成验收：暂时无法读取知识资料，请重试。'}))});
  await page.getByRole('button',{name:'刷新',exact:true}).click();await page.locator('.lf-knowledge [role="alert"]').filter({hasText:'合成验收'}).waitFor();await audit('knowledge-error');
  report.syntheticErrorAndEmptyStatesVerified=true;
  assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length),1);assert.equal((await page.evaluate(()=>window.lumaflow.getState())).isRunning,false);assert.deepEqual(errors,[]);
  report.consoleErrors=errors;report.singleWindow=true;report.aboutRemoved=true;report.actualMessageLoopStarted=false;
  assert.deepEqual(report.contrastIssues,[],'Visible text contrast issues');assert.deepEqual(report.smallText,[],'Text below minimum size');report.status='PASS';
}catch(error){report.error=error.message;report.consoleErrors=errors;process.exitCode=1;if(page)await page.screenshot({path:path.join(root,'verification/ui-polish-failure.png')}).catch(()=>{});}
finally{await fs.writeFile(path.join(root,'verification/ui-polish.json'),JSON.stringify({...report,verifiedAt:new Date().toISOString()},null,2));console.log(JSON.stringify({status:report.status,views:report.views.length,contrastIssues:report.contrastIssues,smallText:report.smallText,error:report.error,consoleErrors:report.consoleErrors,export:report.export}));await app.close();}
