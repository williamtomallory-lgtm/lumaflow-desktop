import fs from 'node:fs/promises';
import path from 'node:path';
import { rootDirectory } from './store.mjs';
import { randomUUID } from 'node:crypto';
import { extractRecentChats } from './model-adapter.mjs';
import contactsOCR from '../client/native-wechat/contacts-ocr.cjs';
import {runRecognitionWorker} from './recognition-worker.mjs';
const fail = message => Object.assign(new Error(message), { statusCode: 400 });
export function validateRecognition(value) {
  const w = value?.window, regions = {};
  if (!w || !/^\d{1,20}$/u.test(String(w.handle)) || !Number.isSafeInteger(w.processId) || w.processId < 1 || !Number.isInteger(w.width) || w.width < 360 || w.width > 10000 || !Number.isInteger(w.height) || w.height < 480 || w.height > 10000) throw fail('请先连接并识别有效的微信主窗口。');
  for (const name of ['contacts','header','messages','composer']) {
    const r = value.regions?.[name];
    if (!r || !['x','y','width','height'].every(k => Number.isFinite(r[k])) || r.x < 0 || r.y < 0 || r.width < .02 || r.height < .015 || r.x+r.width > 1.001 || r.y+r.height > 1.001) throw fail('请在微信截图范围内框选完整识别区。');
    regions[name] = Object.fromEntries(['x','y','width','height'].map(k => [k,r[k]]));
  }
  if (regions.contacts.x+regions.contacts.width > regions.messages.x+.025 || regions.header.y+regions.header.height > regions.messages.y+.025 || regions.messages.y+regions.messages.height > regions.composer.y+.025) throw fail('请按左侧联系人、右侧标题、消息区和输入区的位置框选，避免区域交叠。');
  if(value.chats!==undefined&&!Array.isArray(value.chats))throw fail('会话类型须为列表。');
  if(regions.header.width*w.width<80||regions.header.height*w.height<24)throw fail('标题识别区过小，请包含完整标题文字。');
  const chats = (value.chats || []).map(row => {
    if (!row || typeof row.title !== 'string' || !row.title.trim() || row.title.length > 120 || !['private','group'].includes(row.type)) throw fail('接待对象名称和类型无效。');
    return { title: row.title.trim(), type: row.type };
  });
  if (chats.length > 200) throw fail('最多保存200个会话类型。');
  return { window: { handle: String(w.handle), processId: w.processId, width: w.width, height: w.height }, regions, chats, revision: Date.now() };
}
export function createRecognitionService({ store, capture, recognize=extractRecentChats, recognitionTimeoutMs=6000 } = {}) {
  const file = path.join(store.dataDirectory, 'wechat-recognition.json');
  async function read() { try { return JSON.parse(await fs.readFile(file,'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } }
  const frames=new Map();let busy=false;
  const takeFrame = capture || ((direction,signal) => runRecognitionWorker({root:rootDirectory,configPath:file,direction,signal}));
  return { read, async handle({ pathname, method, body={},signal }) {
    if (pathname === '/local/wechat/recognition' && method === 'GET') return { config: await read() };
    if (pathname === '/local/wechat/recognition' && method === 'PUT') { const config = validateRecognition(body); await fs.writeFile(file+'.tmp',JSON.stringify(config),{mode:0o600}); await fs.rename(file+'.tmp',file); return {config}; }
    if (['/local/wechat/frame','/local/wechat/contacts/scroll'].includes(pathname) && method === 'POST') {
      if(busy)throw Object.assign(fail('正在读取微信画面，请稍候。'),{statusCode:409});
      if(pathname.endsWith('/scroll')&&!['up','down'].includes(body.direction))throw fail('滚动方向无效。');
      signal?.throwIfAborted();
      busy=true;try{const captured=await takeFrame(body.direction,signal);signal?.throwIfAborted();const frame={...captured,rows:contactsOCR.normalizeRows(captured.rows)};const id=randomUUID();frames.set(id,{...frame,created:Date.now()});if(frames.size>4)frames.delete(frames.keys().next().value);return {...frame,frame_id:id};}finally{busy=false;}
    }
    if(pathname==='/local/wechat/contacts/recognize'&&method==='POST') {
      const frame=frames.get(body.frame_id);if(!frame||Date.now()-frame.created>120000)throw fail('画面已过期，请刷新最近聊天。');
      const provider=store.state.config.providers.find(x=>x.id===store.state.config.selectedProviderId);
      let modelRows=[],warning='',timer;
      const controller=new AbortController(),combined=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
      try{
        combined.throwIfAborted();
        const timeout=new Promise((_resolve,reject)=>{timer=setTimeout(()=>{controller.abort();reject(fail('类型识别超时，可手动确认会话类型。'));},recognitionTimeoutMs);});
        modelRows=await Promise.race([recognize({image:frame.contacts_image,config:{...store.state.config,provider},signal:combined}),timeout]);
      }catch(e){if(!frame.rows?.length)throw e;warning='智能类型识别暂不可用，可手动确认会话类型。';}
      finally{clearTimeout(timer);}
      const rows=contactsOCR.mergeRecognizedRows(frame.rows||[],modelRows,store.state.receptionChatTypes||[]);return {rows,warning,frame_id:body.frame_id};
    }
    if(pathname==='/local/wechat/contacts/commit'&&method==='POST') {
      if(!Array.isArray(body.contacts)||!body.contacts.length||body.contacts.length>100)throw fail('请选择1至100位好友。');
      const contacts=body.contacts.map(row=>{if(!row||typeof row.title!=='string'||!row.title.trim()||row.title.length>120||!/^(private|group)$/.test(row.type)||['微信团队','服务通知','订阅号消息','微信支付','文件传输助手'].includes(row.title.trim()))throw fail('请核对好友完整名称及私聊/群聊类型。');return {title:row.title.trim(),type:row.type};});
      const rule=store.state.rules.find(x=>x.platform==='wechat');if(!rule)throw fail('微信接待规则未配置。');
      const previousRule=structuredClone(rule),previousTypes=store.state.receptionChatTypes;
      rule.allow_titles=[...new Set([...(rule.allow_titles||[]),...contacts.map(x=>x.title)])];rule.updated_at=Date.now()/1000;
      const types=new Map((store.state.receptionChatTypes||[]).map(x=>[x.title,x]));for(const contact of contacts)types.set(contact.title,contact);store.state.receptionChatTypes=[...types.values()].slice(-1000);
      try{store.save();}catch(e){Object.assign(rule,previousRule);store.state.receptionChatTypes=previousTypes;throw e;}
      return {rule,added:contacts.length};
    }
    throw Object.assign(fail('识别接口不存在。'),{statusCode:404});
  } };
}
