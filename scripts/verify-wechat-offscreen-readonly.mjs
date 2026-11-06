import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const root=path.resolve(import.meta.dirname,'..'),require=createRequire(import.meta.url);
const directory=await fs.mkdtemp(path.join(root,'verification/real-offscreen-'));
process.env.NODE_PATH=path.join(root,'app/resources/app/node_modules');require('node:module').Module._initPaths();
process.env.LUMAFLOW_WECHAT_OFFSCREEN_STATE=path.join(directory,'window-state.json');process.env.LUMAFLOW_RECOGNITION_PROBE='1';
const {WindowsDriver}=require('../app/resources/native/win32-local/windows-driver.cjs'),ps=require('../app/resources/native/win32-local/powershell-source.cjs');
const driver=new WindowsDriver('wechat'),prefix=ps.slice(0,ps.lastIndexOf('if ($Persistent) {')),beforeFile=path.join(directory,'before.json'),probeFile=path.join(directory,'placement.ps1');
const execute=promisify(execFile),shell='C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const report={status:'FAIL',actualWechat:true,readOnly:true,messagesSent:0,checks:[]};let search=false,prior;
try{
  await fs.writeFile(probeFile,'\uFEFF'+prefix+`
$candidate=@(Get-TargetWindowCandidates @('Weixin','WeChat') | Where-Object {$_.Visible -and $_.ClassName -notmatch 'Tray|Shadow|SystemMessage'} | Sort-Object @{Expression={Get-WindowScore $_};Descending=$true} | Select-Object -First 1)
if(-not $candidate.Count){throw '未找到微信主窗口。'}
[ordered]@{handle=[string]$candidate[0].Handle;processId=$candidate[0].ProcessId;minimized=$candidate[0].Minimized;foreground=[string][YiJianWin32]::GetForegroundWindow()} | ConvertTo-Json -Compress | Set-Content -LiteralPath '${beforeFile}' -Encoding UTF8
`);
  await execute(shell,['-NoProfile','-NonInteractive','-STA','-ExecutionPolicy','Bypass','-File',probeFile],{windowsHide:true,timeout:15000});prior=JSON.parse((await fs.readFile(beforeFile,'utf8')).replace(/^\uFEFF/,''));
  driver.lastHandle=prior.handle;const hidden=await driver.invoke({action:'wechat-window-hide'});if(!hidden.hidden)throw Error('微信未进入登记的离屏区域。');report.checks.push('Actual WeChat moved completely outside the monitors with a saved recovery rectangle');
  const before=await driver.capture();if(before.window.captureMethod!=='PrintWindow')throw Error('离屏状态未使用窗口自身截图。');await fs.writeFile(path.join(directory,'before-private.png'),before.png);
  report.width=before.image.width;report.height=before.image.height;report.checks.push('PrintWindow reads the complete non-minimized offscreen WeChat window');
  await driver.key('search');search=true;await new Promise(resolve=>setTimeout(resolve,250));const after=await driver.capture();let changed=0;for(let i=0;i<Math.min(before.image.data.length,after.image.data.length);i+=4)if(Math.abs(before.image.data[i]-after.image.data[i])+Math.abs(before.image.data[i+1]-after.image.data[i+1])+Math.abs(before.image.data[i+2]-after.image.data[i+2])>60)changed++;
  if(changed<100)throw Error('离屏画面未显示搜索状态变化，请恢复微信后使用普通托管。');report.changedPixels=changed;
  if(!(await driver.invoke({action:'wechat-window-status'})).hidden)throw Error('微信在焦点检查时离开登记的离屏位置。');
  await driver.key('escape');search=false;report.checks.push('Read-only search/escape changes the offscreen render while focus and managed position remain verified');report.status='PASS';
}catch(error){report.error=error.message;process.exitCode=1;}
finally{
  if(search)await driver.key('escape').catch(()=>{});
  try{const restored=await driver.invoke({action:'wechat-window-restore'});report.restored=restored.restored===true;if(!report.restored)throw Error('恢复未确认');report.checks.push('Actual WeChat restored after the read-only probe');}catch(error){report.restoreError=error.message;report.status='FAIL';process.exitCode=1;}
  driver.cancelPending();
  if(prior){await fs.writeFile(probeFile,'\uFEFF'+prefix+`
$window=Get-WindowInfo ([IntPtr]::new(${BigInt(prior.handle)}))
if($null -ne $window -and $window.ProcessId -eq ${Number(prior.processId)}){${prior.minimized?'[void][YiJianWin32]::ShowWindowAsync($window.Handle,6)':''}}
[void][YiJianWin32]::SetForegroundWindow([IntPtr]::new(${BigInt(prior.foreground)}))
`);await execute(shell,['-NoProfile','-NonInteractive','-STA','-ExecutionPolicy','Bypass','-File',probeFile],{windowsHide:true,timeout:15000}).catch(()=>{});}
  await fs.writeFile(path.join(root,'verification/real-wechat-offscreen-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}
