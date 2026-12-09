import { app, BrowserWindow, ipcMain, dialog, desktopCapturer, session, shell } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {createWechatWindowController} from './wechat-window-controller.mjs';

export function installWorkspace({ root, server, token, openWorkspace, release, getNavigation = () => 'chat' }) {
  const sources = new Map(), selections = new Map(), previewJobs = new Map();
  const previewRoutes=new Set(['/local/wechat/frame','/local/wechat/contacts/scroll','/local/wechat/contacts/recognize']);
  const validRequestId=value=>typeof value==='string'&&/^[a-f0-9-]{36}$/i.test(value);
  const wechatWindow=createWechatWindowController({root,stateDirectory:process.env.LUMAFLOW_TEST_PROFILE||path.join(root,'data')});
  let knowledgeAgentId = 0;
  const trusted = sender => {
    try { return path.resolve(fileURLToPath(sender.getURL().split('?')[0])) === path.resolve(root, 'app/resources/app/out/renderer/index.html'); }
    catch { return false; }
  };
  const frameKey = frame => `${frame.processId}:${frame.routingId}`;
  const handle = (name, fn) => ipcMain.handle(name, async (event, payload) => {
    if (!trusted(event.sender)) return { status: false, msg: '此页面无权访问本机资料' };
    try { return await fn(event, payload); }
    catch (error) { return { status: false, msg: error.message || '本机操作失败' }; }
  });
  async function request(route, method = 'GET', body, signal) {
    const url = new URL(route, server);
    if (url.origin !== server || !/^\/local\/(?:knowledge|teaching|inbox|chats|reply-policy|wechat|reception|tasks)(?:\/|$)/.test(url.pathname) || /\.\.|\\/.test(route)) throw new Error('本机接口地址无效');
    // The service selects query depth after receiving the message.
    const requestTimeout = method === 'POST' && /^\/local\/chats\/[a-f0-9-]{36}\/generate$/.test(url.pathname) ? 720000 : 210000;
    return fetch(url, { method, redirect: 'error', headers: { authorization: 'Bearer ' + token, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: signal?AbortSignal.any([signal,AbortSignal.timeout(route==='/local/wechat/contacts/recognize'?8000:40000)]):AbortSignal.timeout(requestTimeout) });
  }
  handle('local:workspace-request', async (_event, { route, method = 'GET', body, requestId } = {}) => {
    if (route === '/local/chats/save-output' && method === 'POST') {
      const name = String(body?.name || '');
      if (name.length > 120 || name !== path.basename(name) || /[<>:"/\\|?*\u0000-\u001f]/u.test(name) ||
          !/\.[a-z0-9]{1,10}$/iu.test(name) || /\.(?:exe|dll|msi|scr|com|lnk|url|reg|vbs|hta|cpl|sys|jar)$/iu.test(name) ||
          /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/iu.test(name)) throw new Error('输出文件名称或格式无效。');
      const base64 = body?.base64;
      if (typeof base64 !== 'string' || !base64.length || base64.length > 40 * 1024 * 1024) throw new Error('输出文件为空或超过保存上限。');
      const bytes = Buffer.from(base64, 'base64');
      if (bytes.toString('base64') !== base64) throw new Error('输出文件内容无效。');
      const chosen = await dialog.showSaveDialog(BrowserWindow.fromWebContents(_event.sender), {
        title: '保存 LumaFlow 结果', defaultPath: path.join(app.getPath('downloads'), name),
        filters: [{ name: '结果文件', extensions: [path.extname(name).slice(1)] }],
      });
      if (chosen.canceled || !chosen.filePath) return { status: true, data: { canceled: true } };
      await fs.writeFile(chosen.filePath, bytes);
      return { status: true, data: { saved: true } };
    }
    if (route === '/local/chats/open-link' && method === 'POST') {
      let url;
      try { url = new URL(body?.url); } catch { throw new Error('链接地址无效。'); }
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('仅支持打开 HTTP 或 HTTPS 链接。');
      await shell.openExternal(url.href);
      return { status: true, data: { opened: true } };
    }
    if (route === '/local/chats/voice-input' && method === 'POST') {
      const sender = _event.sender, window = BrowserWindow.fromWebContents(sender);
      if (process.platform !== 'win32' || !window?.isFocused() || !await sender.executeJavaScript("document.activeElement?.matches('.lc-form textarea') === true")) throw new Error('请先点击聊天输入框。');
      const bytes = window.getNativeWindowHandle(), hwnd = bytes.length >= 8 ? bytes.readBigUInt64LE() : bytes.readUInt32LE();
      const { execFile } = await import('node:child_process');
      await new Promise((resolve,reject) => execFile('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',path.join(root,'app/resources/app/out/main/voice-typing.ps1'),'-WindowHandle',String(hwnd)],{windowsHide:true,timeout:12000},error=>error?reject(new Error('请保持输入框在前台，或按 Windows + H 开始语音输入。')):resolve()));
      return { status:true, data:{ requested:true } };
    }
    if (!['GET', 'POST', 'PUT', 'DELETE'].includes(method)) throw new Error('不支持此操作');
    if(route==='/local/wechat/contacts/cancel'&&method==='POST'){
      if(!validRequestId(body?.request_id))throw Error('读取任务无效。');
      previewJobs.get(_event.sender.id+':'+body.request_id)?.abort();
      return {status:true,data:{cancelled:true}};
    }
    const tracked=method==='POST'&&previewRoutes.has(route)&&requestId!==undefined;
    if(tracked&&!validRequestId(requestId))throw Error('读取任务无效。');
    const key=tracked?_event.sender.id+':'+requestId:null,controller=tracked?new AbortController():null;
    if(key&&previewJobs.has(key))throw Error('该读取任务已在进行。');
    if(key)previewJobs.set(key,controller);
    try {
      const response = await request(String(route || ''), method, body, controller?.signal);
      if (response.ok && method === 'GET' && /^\/local\/knowledge\/\d+\/products\/\d+\/images\/\d+$/.test(route)) {
        const type = response.headers.get('content-type');
        const size = Number(response.headers.get('content-length'));
        if (!/^image\/(?:jpeg|png|gif|webp|avif)$/.test(type) || !Number.isSafeInteger(size) || size < 1 || size > 30 * 1024 * 1024) throw new Error('商品图片的格式或大小无效。');
        const bytes = Buffer.from(await response.arrayBuffer());
        return { status: true, data: { src: `data:${type};base64,${bytes.toString('base64')}` } };
      }
      return await response.json();
    }
    finally{if(key)previewJobs.delete(key);}
  });
  handle('local:workspace-context', () => ({ status: true, data: { knowledgeAgentId } }));
  handle('local:wechat-window',async(_event,payload)=>{
    if(!['get','hide','restore'].includes(payload?.action))throw Error('窗口操作无效。');
    if(payload.action==='hide')await globalThis.lumaEnsureRecoveryTray?.();
    const data=await wechatWindow.run(payload.action);return {status:true,data};
  });
  globalThis.lumaRestoreWechat=()=>wechatWindow.restoreWhenIdle();
  handle('local:initial-navigation', () => ({ status: true, data: { destination: getNavigation() } }));
  handle('local:model-page', () => ({ status: true, data: { url: server + '/local/health?embedded=1#token=' + encodeURIComponent(token) } }));
  handle('local:open-release-page', async () => { await shell.openExternal(release.releasePage); return { status: true }; });
  handle('local:open-knowledge', (_event, agentId) => { knowledgeAgentId = Number(agentId) || 0; openWorkspace('knowledge'); return { status: true }; });
  handle('local:workspace-upload', async (_event, payload) => {
    const bytes = Buffer.from(payload.bytes || new ArrayBuffer(0));
    const teaching = payload.kind === 'teaching';
    const resource = payload.kind === 'resource';
    if (!bytes.length || bytes.length > (teaching ? 25 : 30) * 1024 * 1024) throw new Error(teaching ? '录屏需在25MB以内' : '知识文件需在30MB以内');
    const form = new FormData();
    form.set('agent_id', String(Number(payload.agentId)));
    form.set('file', new Blob([bytes], { type: String(payload.type || 'application/octet-stream') }), path.basename(String(payload.name || 'file')));
    if (teaching) {
      form.set('title', String(payload.title || '操作示教')); form.set('goal', String(payload.goal || ''));
      form.set('duration_ms', String(Number(payload.durationMs) || 0)); form.set('steps', JSON.stringify(payload.steps || []));
    }
    if (resource) { form.set('kind', 'image'); form.set('purpose', 'agent'); form.set('usage_scenario', '仅客户明确准备付款时发送的收款截图'); }
    const response = await fetch(server + (teaching ? '/local/teaching/recordings' : resource ? '/client/yijian/resources/upload' : '/client/yijian/knowledge/upload'), {
      method: 'POST', headers: { authorization: 'Bearer ' + token }, body: form, signal: AbortSignal.timeout(120000), redirect: 'error' });
    return response.json();
  });
  handle('local:workspace-read-video', async (_event, id) => {
    if (!/^[a-f0-9-]{36}$/i.test(String(id))) throw new Error('录屏编号无效');
    const response = await request('/local/teaching/' + id + '/video');
    if (!response.ok) return response.json();
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > 25 * 1024 * 1024) throw new Error('录屏超出读取上限');
    return { status: true, data: { bytes, type: response.headers.get('content-type') } };
  });
  handle('local:workspace-save-file', async (event, payload) => {
    const id = String(payload.id || '');
    const route = payload.kind === 'knowledge' && /^\d+$/.test(id) ? '/local/knowledge/' + id + '/original'
      : /^[a-f0-9-]{36}$/i.test(id) && ['video', 'steps'].includes(payload.kind) ? '/local/teaching/' + id + (payload.kind === 'video' ? '/video' : '/export') : '';
    if (!route) throw new Error('导出文件类型无效');
    const name = path.basename(String(payload.name || 'LumaFlow文件')).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_');
    const chosen = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), { title: '保存原件', defaultPath: path.join(app.getPath('downloads'), name) });
    if (chosen.canceled || !chosen.filePath) return { status: true, data: { canceled: true } };
    const response = await request(route);
    if (!response.ok) return response.json();
    await fs.writeFile(chosen.filePath, Buffer.from(await response.arrayBuffer()));
    return { status: true, data: { saved: true }, msg: '文件已保存' };
  });
  handle('local:teaching-sources', async event => {
    const available = await desktopCapturer.getSources({ types: ['window', 'screen'], thumbnailSize: { width: 320, height: 180 }, fetchWindowIcons: false });
    sources.set(event.sender.id, { ids: new Set(available.map(source => source.id)), expires: Date.now() + 60000 });
    return { status: true, data: { sources: available.map(source => ({ id: source.id, name: source.name, thumbnail: source.thumbnail.toDataURL() })) } };
  });
  handle('local:teaching-select-source', (event, id) => {
    const offered = sources.get(event.sender.id);
    if (!offered || offered.expires < Date.now() || !offered.ids.has(id)) throw new Error('录制来源已失效，请重新选择窗口');
    selections.set(frameKey(event.sender.mainFrame), { id, expires: Date.now() + 15000 });
    return { status: true };
  });
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    const frame = request.frame;
    const key = frame && frameKey(frame); const selection = key && selections.get(key);
    if (key) selections.delete(key);
    if (!frame || frame !== frame.top || !request.videoRequested || request.audioRequested || !request.userGesture || !selection || selection.expires < Date.now()) return callback(null);
    try {
      const available = await desktopCapturer.getSources({ types: ['window', 'screen'], thumbnailSize: { width: 0, height: 0 } });
      const source = available.find(item => item.id === selection.id);
      callback(source ? { video: source } : null);
    } catch { callback(null); }
  });
  app.on('browser-window-created', (_event, window) => {
    const contentsId = window.webContents.id;
    window.webContents.on('destroyed', () => { sources.delete(contentsId);for(const [key,controller] of previewJobs)if(key.startsWith(contentsId+':')){controller.abort();previewJobs.delete(key);} });
    window.webContents.on('will-prevent-unload', event => {
      const choice = dialog.showMessageBoxSync(window, { type: 'question', title: '有未保存的内容', message: '有尚未保存的设置或录屏，关闭可能丢失本次修改。', buttons: ['返回继续', '仍然关闭'], defaultId: 0, cancelId: 0 });
      if (choice === 1) event.preventDefault();
    });
  });
}
