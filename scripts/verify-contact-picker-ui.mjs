import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createLocalServer} from '../server/app-server.mjs';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url);
const {_electron}=require(require.resolve('playwright-core',{paths:[root,path.resolve(root,'../rea-runtime')]}));
const directory=await fs.mkdtemp(path.join(root,'verification/contact-picker-ui-'));
const rows=Array.from({length:10},(_,i)=>({title:'合成客户'+String(i+1).padStart(2,'0'),type:'unknown',rect:{x:0,y:.015+i*.097,width:1,height:.09}}));
const image='data:image/svg+xml;base64,'+Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="1300"><rect width="320" height="1300" fill="#f1f4f2"/>'+rows.map((row,i)=>'<rect x="0" y="'+i*126+'" width="320" height="122" fill="'+(i%2?'#f6f8f7':'#fff')+'"/><rect x="16" y="'+(i*126+22)+'" width="48" height="48" rx="10" fill="#87ae97"/><text x="78" y="'+(i*126+44)+'" font-size="16" fill="#294f37">'+row.title+'</text><text x="78" y="'+(i*126+71)+'" font-size="12" fill="#899b8f">点击选择并核对会话类型</text>').join('')+'</svg>').toString('base64');
let slowCapture=false,slowModel=true,captureAborted=0,modelAborted=0,modelResolve;
const trace=[];
const waitUntilCancelled=(signal,onAbort)=>new Promise((resolve,reject)=>{const abort=()=>{onAbort();reject(Object.assign(Error('合成读取已停止'),{statusCode:400}));};signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();});
const service=createLocalServer({dataDirectory:path.join(directory,'data'),port:0,
 recognitionCapture:async(direction,signal)=>{trace.push(direction||'capture');if(slowCapture)await waitUntilCancelled(signal,()=>captureAborted++);return {ok:true,image,contacts_image:image,rows};},
 recognitionRecognize:async({signal})=>{if(!slowModel)return rows.map(row=>({...row,type:'group'}));return new Promise((resolve,reject)=>{modelResolve=resolve;const abort=()=>{modelAborted++;reject(Object.assign(Error('合成类型识别已停止'),{statusCode:400}));};signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();});}});
const report={status:'FAIL',syntheticDataOnly:true,messagesSent:0,checks:[]};let app,page;const errors=[];
const pass=text=>{report.checks.push(text);console.log('PASS: '+text);};
try{
 await service.listen();const env={...process.env,LUMAFLOW_TEST_PROFILE:path.join(directory,'profile'),LUMAFLOW_TEST_SERVER:'http://127.0.0.1:'+service.server.address().port,YIJIAN_LOCAL_TOKEN:service.store.token};delete env.ELECTRON_RUN_AS_NODE;
 app=await _electron.launch({executablePath:path.join(root,'app/LumaFlow.exe'),env,timeout:30000});page=await app.firstWindow();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));
 await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.setContentSize(1200,900);globalThis.__pickerEvents={hide:0,closed:0,gone:0};w.on('hide',()=>globalThis.__pickerEvents.hide++);w.on('closed',()=>globalThis.__pickerEvents.closed++);w.webContents.on('render-process-gone',()=>globalThis.__pickerEvents.gone++);});
 await page.locator('.settings-nav').getByRole('button',{name:'平台设置',exact:true}).click();await page.getByRole('button',{name:'从最近聊天添加',exact:true}).click();
 const picker=page.getByRole('dialog',{name:'添加托管好友',exact:true});
 await picker.getByRole('button',{name:'连接并读取最近聊天',exact:true}).click();
 await picker.locator('.lf-contact-status[data-phase=classifying]').waitFor();
 assert.equal(await picker.locator('.lf-contact-scanning').count(),0);
 assert.equal(await picker.locator('.lf-recent-image>img').evaluate(el=>getComputedStyle(el).opacity),'1');
 await picker.getByLabel('合成客户01会话类型',{exact:true}).selectOption('private');await picker.getByRole('button',{name:'选择 合成客户01',exact:true}).click();
 await picker.getByLabel('手动输入微信备注或昵称').fill('手动客户');await picker.getByRole('button',{name:'加入待选',exact:true}).click();await picker.getByText('已选 2 位',{exact:true}).waitFor();
 assert.equal(await picker.getByRole('button',{name:'关闭添加托管好友',exact:true}).isEnabled(),true);
 assert.equal(await picker.getByRole('button',{name:'确认加入托管',exact:true}).isEnabled(),true);
 await page.screenshot({path:path.join(root,'verification/contact-picker-progress.png')});
 pass('Classification has no white overlay; manual input, selection, confirmation and closing remain available');
 const captured=trace.length;await picker.locator('.lf-recent-scroll').hover();await page.mouse.wheel(0,550);await page.waitForTimeout(300);
 assert.equal(trace.length,captured);assert(await picker.locator('.lf-recent-scroll').evaluate(el=>el.scrollTop>0));
 await picker.getByLabel('搜索本页会话').fill('客户03');assert.equal(await picker.locator('.lf-contact-row').count(),1);await picker.getByText('已选 2 位',{exact:true}).waitFor();await picker.getByLabel('搜索本页会话').fill('');
 pass('Preview wheel scrolling and list search work locally without starting another capture');
 await picker.getByRole('button',{name:'停止类型识别',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.lf-contact-status')?.dataset.phase==='idle');
 await new Promise(async(resolve,reject)=>{for(let i=0;i<100;i++){if(modelAborted){resolve();return;}await new Promise(r=>setTimeout(r,20));}reject(Error('Classification did not abort'));});
 slowModel=false;await picker.getByRole('button',{name:'刷新最近聊天',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.lf-contact-status')?.dataset.phase==='idle');
 assert.equal(await picker.getByLabel('合成客户01会话类型',{exact:true}).inputValue(),'private');
 await picker.getByText('已选 2 位',{exact:true}).waitFor();
 pass('Stopping classification aborts its request, and later results preserve manually confirmed types');
 slowCapture=true;await picker.getByRole('button',{name:'刷新最近聊天',exact:true}).click();await picker.locator('.lf-contact-status[data-phase=capturing]').waitFor();
 assert.equal(await picker.getByLabel('手动输入微信备注或昵称').isEnabled(),true);
 assert.equal(await picker.getByRole('button',{name:'关闭添加托管好友',exact:true}).isEnabled(),true);
 await picker.getByRole('button',{name:'停止读取',exact:true}).click();
 for(let i=0;i<100&&!captureAborted;i++)await new Promise(r=>setTimeout(r,20));assert.equal(captureAborted,1);
 await picker.getByText('已选 2 位',{exact:true}).waitFor();slowCapture=false;
 pass('Stopping a slow capture cancels the backend read while retaining the preview and selected contacts');
 for(const [width,height] of [[1200,900],[1024,780],[800,700]]){
  await app.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows()[0].setContentSize(...size),[width,height]);await page.waitForTimeout(100);
  const rects=await picker.evaluate(el=>{const d=el.getBoundingClientRect(),footer=el.querySelector('.lf-modal-footer').getBoundingClientRect(),body=el.querySelector('.lf-modal-body');return {inside:d.left>=0&&d.right<=innerWidth+1&&d.top>=0&&d.bottom<=innerHeight+1,footerVisible:footer.bottom<=innerHeight&&footer.top>=0,horizontalOverflow:body.scrollWidth>body.clientWidth,bodyScroll:body.scrollHeight>body.clientHeight+1};});
  assert.deepEqual(rects,{inside:true,footerVisible:true,horizontalOverflow:false,bodyScroll:false});
  await page.screenshot({path:path.join(root,'verification/contact-picker-'+width+'.png')});
 }
 pass('Header and footer stay visible at three desktop sizes with two independent panes and no outer scroll');
 await picker.getByRole('button',{name:'确认加入托管',exact:true}).click();await picker.waitFor({state:'hidden'});
 assert.deepEqual(service.store.state.rules[0].allow_titles,['合成客户01','手动客户']);assert.equal(service.store.state.executions.length,0);
 slowCapture=true;await page.getByRole('button',{name:'从最近聊天添加',exact:true}).click();await picker.getByRole('button',{name:'连接并读取最近聊天',exact:true}).click();await picker.locator('.lf-contact-status[data-phase=capturing]').waitFor();
 await picker.getByRole('button',{name:'关闭添加托管好友',exact:true}).click();await picker.waitFor({state:'hidden'});
 for(let i=0;i<100&&captureAborted<2;i++)await new Promise(r=>setTimeout(r,20));assert.equal(captureAborted,2);
 pass('Closing the dialog during a slow read cancels that read and leaves the main workspace usable');
 assert.deepEqual(await app.evaluate(()=>globalThis.__pickerEvents),{hide:0,closed:0,gone:0});assert.deepEqual(errors,[]);
 report.captureAborted=captureAborted;report.modelAborted=modelAborted;report.status='PASS';
}catch(error){report.error=error.stack;report.consoleErrors=errors;process.exitCode=1;await page?.screenshot({path:path.join(root,'verification/contact-picker-ui-failure.png')}).catch(()=>{});}
finally{modelResolve?.([]);if(app)await app.close();service.server.closeAllConnections();if(service.server.listening)await new Promise(resolve=>service.server.close(resolve));await fs.writeFile(path.join(root,'verification/contact-picker-ui-report.json'),JSON.stringify({...report,verifiedAt:new Date().toISOString()},null,2));console.log(JSON.stringify(report,null,2));}
