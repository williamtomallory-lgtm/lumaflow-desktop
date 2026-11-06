import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createLocalServer} from '../server/app-server.mjs';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url);
const {_electron}=require(require.resolve('playwright-core',{paths:[root,path.resolve(root,'../rea-runtime')]}));
const directory=await fs.mkdtemp(path.join(root,'verification/contact-refresh-'));
const image='data:image/svg+xml;base64,'+Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="850"><rect width="300" height="850" fill="#f0f5f1"/><text x="20" y="70">Synthetic contact preview</text></svg>').toString('base64');
const rows=[{title:'合成客户甲',type:'private',rect:{x:0,y:.1,width:1,height:.1}},{title:'合成客户乙',type:'unknown',rect:{x:0,y:.25,width:1,height:.1}}];
let failCapture=false,failModel=false,releaseCapture,waitCapture=false,captures=0;
const service=createLocalServer({dataDirectory:path.join(directory,'data'),port:0,
 recognitionCapture:async()=>{captures++;if(waitCapture)await new Promise(resolve=>{releaseCapture=resolve;});if(failCapture)throw Object.assign(Error('合成测试：微信窗口暂不可读'),{statusCode:400});return {ok:true,image,contacts_image:image,rows};},
 recognitionRecognize:async()=>{if(failModel)throw Error('合成测试：视觉模型不可用');return rows;}});
const report={status:'FAIL',syntheticDataOnly:true,messagesSent:0,checks:[]};let app,page;const errors=[];
const pass=text=>{report.checks.push(text);console.log('PASS: '+text);};
try{
 await service.listen();
 const env={...process.env,LUMAFLOW_TEST_PROFILE:path.join(directory,'profile'),LUMAFLOW_TEST_SERVER:'http://127.0.0.1:'+service.server.address().port,YIJIAN_LOCAL_TOKEN:service.store.token};delete env.ELECTRON_RUN_AS_NODE;
 app=await _electron.launch({executablePath:path.join(root,'app/LumaFlow.exe'),env,timeout:30000});page=await app.firstWindow();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));
 await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];globalThis.__refreshEvents={hide:0,closed:0,rendererGone:0};w.on('hide',()=>globalThis.__refreshEvents.hide++);w.on('closed',()=>globalThis.__refreshEvents.closed++);w.webContents.on('render-process-gone',()=>globalThis.__refreshEvents.rendererGone++);});
 await page.locator('.settings-nav').getByRole('button',{name:'平台设置',exact:true}).click();
 await page.getByRole('button',{name:'从最近聊天添加',exact:true}).click();
 const picker=page.getByRole('dialog',{name:'添加托管好友',exact:true});
 const idle=()=>picker.waitFor().then(()=>page.waitForFunction(()=>document.querySelector('.lf-contact-status')?.dataset.phase==='idle'));
 waitCapture=true;await picker.getByRole('button',{name:'连接并读取最近聊天',exact:true}).click();
 while(!releaseCapture)await new Promise(r=>setTimeout(r,10));
 await new Promise(r=>setTimeout(r,150));
 assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible()),true);
 assert.equal(await app.evaluate(()=>globalThis.__refreshEvents.hide),0);
 waitCapture=false;releaseCapture();await idle();
 await picker.getByRole('button',{name:'选择 合成客户甲',exact:true}).click();await picker.getByText('已选 1 位',{exact:true}).waitFor();
 pass('Slow capture leaves the app and picker visible without a hide/show cycle');
 for(let i=0;i<12;i++){await picker.getByRole('button',{name:'刷新最近聊天',exact:true}).click();await idle();await picker.getByText('已选 1 位',{exact:true}).waitFor();}
 pass('Twelve consecutive refreshes retain the selected contact and the same open dialog');
 const prior=await picker.locator('.lf-recent-image>img').getAttribute('src');failCapture=true;
 await picker.getByRole('button',{name:'刷新最近聊天',exact:true}).click();await idle();await picker.getByRole('alert').filter({hasText:'窗口暂不可读'}).waitFor();
 assert.equal(await picker.locator('.lf-recent-image>img').getAttribute('src'),prior);await picker.getByText('已选 1 位',{exact:true}).waitFor();
 failCapture=false;failModel=true;await picker.getByRole('button',{name:'刷新最近聊天',exact:true}).click();await idle();
 await picker.getByRole('note').filter({hasText:'手动确认'}).waitFor();await picker.getByText('已选 1 位',{exact:true}).waitFor();
 pass('Capture errors preserve the previous preview; unavailable classification preserves local rows and selections');
 await picker.getByRole('button',{name:'向下滚动',exact:true}).click();await idle();await picker.getByRole('button',{name:'向上滚动',exact:true}).click();await idle();
 assert.deepEqual(await app.evaluate(()=>globalThis.__refreshEvents),{hide:0,closed:0,rendererGone:0});assert.deepEqual(errors,[]);
 assert.equal((await page.evaluate(()=>window.lumaflow.getState())).isRunning,false);assert.equal(service.store.state.executions.length,0);
 await page.screenshot({path:path.join(root,'verification/contact-refresh-stable.png')});
 await picker.getByRole('button',{name:'稍后添加',exact:true}).click();await picker.waitFor({state:'hidden'});
 pass('Refresh, error recovery and both scroll controls produce no hidden windows, renderer crashes or sends');
 report.captures=captures;report.status='PASS';
}catch(error){report.error=error.stack;report.consoleErrors=errors;process.exitCode=1;await page?.screenshot({path:path.join(root,'verification/contact-refresh-failure.png')}).catch(()=>{});}
finally{if(app)await app.close();service.server.closeAllConnections();if(service.server.listening)await new Promise(resolve=>service.server.close(resolve));await fs.writeFile(path.join(root,'verification/contact-refresh-report.json'),JSON.stringify({...report,verifiedAt:new Date().toISOString()},null,2));console.log(JSON.stringify(report,null,2));}
