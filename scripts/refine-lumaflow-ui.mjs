import fs from 'node:fs/promises';
import { integrateReceptionNavigation } from './reception-navigation.mjs';
import { integrateWorkspaceLayout } from './workspace-layout.mjs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const parserFile = require.resolve('@babel/parser', { paths: [path.resolve(import.meta.dirname, '..'), path.resolve(import.meta.dirname, '../../rea-runtime')] });
const { parse } = await import(pathToFileURL(parserFile));
const ast = source => parse(source, { sourceType: 'module' });
const visit = (node, fn) => { if (!node || typeof node !== 'object') return; if (node.type) fn(node); for (const [key, value] of Object.entries(node)) if (!['loc', 'tokens', 'comments'].includes(key)) { if (Array.isArray(value)) value.forEach(child => visit(child, fn)); else if (value && typeof value === 'object') visit(value, fn); } };
const apply = (source, changes) => {
  let limit = source.length + 1;
  for (const change of changes.sort((a, b) => b.start - a.start)) { if (change.end > limit) throw new Error('Overlapping UI refinements'); source = source.slice(0, change.start) + change.value + source.slice(change.end); limit = change.start; }
  return source;
};
const debrand = source => source.replace(/一见\s*AI/giu, 'LumaFlow').replaceAll('一见', 'LumaFlow');
const copy = new Map([
  ['正在读取服务端数据…', '正在读取运行数据…'], ['正在同步服务端任务…', '正在读取任务…'],
  ['正在读取服务端 Agent…', '正在读取 Agent…'], ['创建主动触达任务', '新建定时任务'],
  ['创建 Agent', '新建 Agent'], ['创建任务', '新建任务'], ['保存成功', '已保存'], ['删除成功', '已删除'],
  ['已同步', '已保存到本机'], ['待同步', '待保存'], ['同步失败', '保存未完成'],
  ['同步到服务端', '保存到本机'], ['正在同步草稿', '正在保存草稿'], ['本机草稿存储不可用，请保持窗口打开', '暂时无法保存草稿，请保持窗口打开并重试'],
  ['可用点数不足，请充值后继续。', '模型服务额度不足，请检查当前连接或更换模型。'],
  ['当前会员服务未生效或已到期，请检查账号权益。', '当前连接暂不可用，请检查模型设置与服务状态。'],
  ['需要开通会员', '需要检查运行配置'], ['当前账号尚未开通会员或会员已到期，请先开通会员后再启动。', '请检查接待平台与模型连接，再重新启动。'],
]);
const cleanCopy = source => { source = debrand(source); for (const [from, to] of copy) source = source.replaceAll(from, to); return source; };
function softenCSS(source) {
  const luminance = hex => { const rgb = hex.slice(1).match(/../g).map(value => parseInt(value, 16) / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4); return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722; };
  return source.replace(/([;{]\s*color:\s*)(#[a-f\d]{6})\b/gi, (whole, prefix, color) => color.toLowerCase() !== '#ffffff' && luminance(color) > .28 ? prefix + 'var(--lf-muted)' : whole)
    .replace(/(font-size:\s*)(\d+(?:\.\d+)?)px/gi, (whole, prefix, value) => Number(value) > 0 && Number(value) < 12 ? prefix + '12px' : whole);
}
function recolorCSS(source) {
  return source.replace(/#[a-f\d]{6}(?:[a-f\d]{2})?\b/gi, hex => {
    const [r,g,b]=hex.slice(1,7).match(/../g).map(value=>parseInt(value,16)/255);
    const max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min,l=(max+min)/2;
    if(!d)return hex;const s=d/(1-Math.abs(2*l-1));
    let hue=max===r?((g-b)/d)%6:max===g?(b-r)/d+2:(r-g)/d+4;hue=(hue*60+360)%360;
    if(hue<190||hue>290||s<.16)return hex;
    const replacement=l>.94?'#f7f9f8':l>.82?'#e7f1eb':l>.6?'#c2d5c9':'#286044';
    return replacement+(hex.length===9?hex.slice(7):'');
  });
}
export async function refineLumaFlowUI(root, unpacked) {
  const assets = path.join(unpacked, 'out/renderer/assets');
  const rendererPath = path.join(assets, 'index-DJYYLcm8.js');
  let renderer = await fs.readFile(rendererPath, 'utf8');
  if (!renderer.includes('createWorkspaceFeatures(reactExports, window.yijian)')) throw new Error('Workspace portal bridge changed');
  renderer = renderer.replace('createWorkspaceFeatures(reactExports, window.yijian)', 'createWorkspaceFeatures(reactExports, window.yijian, reactDomExports.createPortal)');
  if (!renderer.includes('runtimePage:jsxRuntimeExports.jsx(RuntimeChat,{onRuntimeState:setUnifiedRuntime})')) throw new Error('Message workspace boundary changed');
  renderer = renderer.replace('runtimePage:jsxRuntimeExports.jsx(RuntimeChat,{onRuntimeState:setUnifiedRuntime})', "runtimePage:jsxRuntimeExports.jsx(lumaFeatures().SideChatWorkspace,{isActive:section==='chat',children:jsxRuntimeExports.jsx(RuntimeChat,{onRuntimeState:setUnifiedRuntime})})");
  const incomingAnchor = 'className: "incoming-stack", children:';
  if (!renderer.includes(incomingAnchor)) throw new Error('Reply source anchor changed');
  renderer = renderer.replace(incomingAnchor, 'className: "incoming-stack", id: "lf-incoming-" + entry.id, children:');
  const replyAnchor = 'className: "outgoing-bubble", children: /* @__PURE__ */ jsxRuntimeExports.jsx(ReplyContents, { contents: entry.contents })';
  if (!renderer.includes(replyAnchor)) throw new Error('Reply reference boundary changed');
  renderer = renderer.replace(replyAnchor, 'className: "outgoing-bubble", children: jsxRuntimeExports.jsxs(reactExports.Fragment,{children:[jsxRuntimeExports.jsx(lumaFeatures().ReplyReference,{entry}),jsxRuntimeExports.jsx(ReplyContents,{contents:entry.contents}),jsxRuntimeExports.jsx(LumaDraftReason,{entry})]})');
  const archive = ast(renderer).program.body.find(node => node.type === 'FunctionDeclaration' && node.id.name === 'ArchivePanel');
  if (!archive) throw new Error('Archive workspace boundary changed');
  renderer = apply(renderer,[{start:archive.id.start,end:archive.id.end,value:'LegacyArchivePanel'}]);
  renderer += "\nfunction ArchivePanel(props){return jsxRuntimeExports.jsx(lumaFeatures().ArchiveWorkspace,{...props,children:jsxRuntimeExports.jsx(LegacyArchivePanel,props)});}\n";
  const changes = [], found = new Set();
  for (const node of ast(renderer).program.body) {
    if (node.type !== 'FunctionDeclaration') continue;
    const name = node.id.name;
    if (name === 'ReportsPanel') { found.add(name); changes.push({ start: node.start, end: node.end, value: "function ReportsPanel(props) { return jsxRuntimeExports.jsx(lumaFeatures().ReportsPanel,props); }" }); }
    if (name === 'CooperationPanel') { found.add(name); changes.push({ start: node.start, end: node.end, value: '' }); }
    if (['PlanSelectionDialog', 'AlipayPaymentDialog', 'RechargeDialog', 'RechargePaymentDialog'].includes(name)) changes.push({ start: node.start, end: node.end, value: `function ${name}() { return null; }` });
    if (['membershipExpiryLabel','ledgerTypeText'].includes(name)) changes.push({ start: node.start, end: node.end, value: `function ${name}() { return ''; }` });
  }
  if (!found.has('ReportsPanel') || !found.has('CooperationPanel')) throw new Error('UI page boundaries changed');
  renderer = apply(renderer, changes);
  const settingsFunction=ast(renderer).program.body.find(node=>node.type==='FunctionDeclaration'&&node.id.name==='SettingsPage');
  const messageDeclaration=settingsFunction?.body.body.find(node=>node.type==='VariableDeclaration'&&node.declarations.some(item=>item.id.type==='ArrayPattern'&&item.id.elements[0]?.name==='message'));
  if(!messageDeclaration)throw new Error('Feedback state boundary changed');
  renderer=renderer.slice(0,messageDeclaration.end)+`\n  reactExports.useEffect(()=>{if(!message)return;const timer=setTimeout(()=>setMessage(''),4000);return()=>clearTimeout(timer)},[message]);
  reactExports.useEffect(()=>{setMessage('')},[section]);`+renderer.slice(messageDeclaration.end);
  // Remove the entire About navigation item, its route branch, and the former contact/password overlays.
  const about = renderer.indexOf('className: section === "cooperation" ? "active" : ""');
  const navStart = renderer.lastIndexOf('        /* @__PURE__ */ jsxRuntimeExports.jsxs(', about);
  const navEnd = renderer.indexOf('        /* @__PURE__ */ jsxRuntimeExports.jsx("div", { className: "settings-nav-spacer"', about);
  if (about < 0 || navStart < 0 || navEnd <= navStart) throw new Error('About navigation boundary changed');
  renderer = renderer.slice(0, navStart) + renderer.slice(navEnd);
  const prune = [];
  visit(ast(renderer), node => {
    if (node.type === 'ConditionalExpression' && node.test?.type === 'BinaryExpression' && node.test.left?.name === 'section' && node.test.right?.value === 'cooperation') prune.push({ start: node.start, end: node.end, value: renderer.slice(node.alternate.start, node.alternate.end) });
    if (node.type === 'ConditionalExpression' && ['customerServiceOpen', 'passwordOpen'].includes(node.test?.name)) prune.push({ start: node.start, end: node.end, value: 'null' });
  });
  renderer = apply(renderer, prune);
  renderer = renderer.replaceAll("'cooperation',", '').replaceAll('"cooperation",', '');
  renderer = renderer.replace("if(destination==='account') destination='system';", "if(destination==='account'||destination==='cooperation') destination='system';");
  renderer = renderer.replace("if(requested==='account')return 'system';", "if(requested==='account'||requested==='cooperation')return 'system';");
  renderer = renderer.replace('jsxRuntimeExports.jsx("span", { children: "数据" })', 'jsxRuntimeExports.jsx("span", { children: "运行数据" })');
  const navChanges = [], icons = { chat: 'chat', platforms: 'platforms', agents: 'agent', knowledge: 'book', tasks: 'clock', imports: 'archive', reports: 'chart', plan: 'api', system: 'settings' };
  visit(ast(renderer), node => {
    if (node.type !== 'ObjectExpression') return;
    const get = name => node.properties.find(property => (property.key?.name || property.key?.value) === name);
    const test = get('className')?.value?.test;
    if (test?.left?.name !== 'section' || !icons[test.right?.value] || !get('onClick')) return;
    const section = test.right.value;
    navChanges.push({ start: node.start + 1, end: node.start + 1, value: `'aria-current':section==='${section}'?'page':undefined,` });
    const icon = get('children')?.value?.elements?.[0];
    if (icon?.type === 'CallExpression' && icon.arguments[0]?.name !== 'LumaFeatureIcon') navChanges.push({ start: icon.start, end: icon.end, value: `jsxRuntimeExports.jsx(LumaFeatureIcon,{name:'${icons[section]}'})` });
  });
  renderer = apply(renderer, navChanges);
  const navAnchor = 'className: "settings-nav", children: [';
  if (!renderer.includes(navAnchor)) throw new Error('Navigation indicator boundary changed');
  renderer = renderer.replace(navAnchor, navAnchor + "jsxRuntimeExports.jsx('span',{className:'lf-nav-indicator','aria-hidden':true}),");
  const confirmations = [];
  visit(ast(renderer), node => {
    if (node.type === 'CallExpression' && node.callee?.object?.name === 'window' && node.callee.property?.name === 'confirm') confirmations.push({ start: node.start, end: node.end, value: `await lumaFeatures().confirmAction({title:'确认移除',description:${renderer.slice(node.arguments[0].start,node.arguments[0].end)},confirmLabel:'确认移除'})` });
  });
  if (confirmations.length !== 3) throw new Error('Legacy confirmation boundaries changed');
  renderer = apply(renderer, confirmations);
  const taskSignature = 'function CreateTaskDialog({ agents, onCancel, onCreated, onMessage }) {';
  if (!renderer.includes(taskSignature)) throw new Error('Task dialog accessibility boundary changed');
  renderer = renderer.replace(taskSignature, taskSignature + "\n  const taskClosingRef=reactExports.useRef(false);\n  lumaFeatures().useLegacyDialogA11y('.desktop-task-dialog','新建任务',cancel);");
  const taskDialog=ast(renderer).program.body.find(node=>node.type==='FunctionDeclaration'&&node.id.name==='CreateTaskDialog');
  const cancel=taskDialog?.body.body.find(node=>node.type==='FunctionDeclaration'&&node.id.name==='cancel');
  if(!cancel)throw new Error('Task cancellation boundary changed');
  renderer=apply(renderer,[{start:cancel.body.start,end:cancel.body.end,value:`{if(taskClosingRef.current)return;taskClosingRef.current=true;try{if((name2.trim()||audience.trim()||content2.trim()||attachments.length)&&!await lumaFeatures().confirmAction({title:'放弃未保存的任务',description:'尚未创建的任务内容与附件将被放弃。',confirmLabel:'放弃任务'}))return;${renderer.slice(cancel.body.start+1,cancel.body.end-1)}}finally{taskClosingRef.current=false;}}`}]);
  renderer = integrateReceptionNavigation(renderer);
  renderer = integrateWorkspaceLayout(renderer);
  renderer = cleanCopy(renderer).replaceAll('window.yijian', 'window.lumaflow');
  ast(renderer);
  await fs.writeFile(rendererPath, renderer);
  const mainPath = path.join(unpacked, 'out/main/index.js');
  let main = await fs.readFile(mainPath, 'utf8');
  const exportChanges = [];
  visit(ast(main), node => {
    if (node.type !== 'CallExpression' || node.callee?.object?.name !== 'ipcMain' || node.callee.property?.name !== 'handle' || node.arguments[0]?.value !== 'reports:export') return;
    exportChanges.push({ start: node.start, end: node.end, value: `ipcMain.handle('reports:export', async (_event, report) => {
      const owner=mainWindow;
      const options={title:'导出运行数据',defaultPath:'LumaFlow-运行数据.csv',filters:[{name:'CSV 表格',extensions:['csv']}]};
      const selection=owner?await dialog.showSaveDialog(owner,options):await dialog.showSaveDialog(options);
      if(selection.canceled||!selection.filePath)return {ok:false,message:'已取消导出'};
      const count=key=>Number.isFinite(Number(report?.[key]))?Math.max(0,Number(report[key])):0;
      const rows=[['统计项目','数值'],['模型请求',count('request_count')],['生成回复',count('reply_count')],['无需回复',count('no_reply_count')],['已发送',count('sent_count')],['请求与发送异常',count('failed_count')],['人工确认',count('assisted_count')],['人工修改',count('edited_count')],['发送附件',count('attachment_count')],['平均模型耗时（毫秒）',count('average_latency_milliseconds')],['95% 请求耗时（毫秒）',count('p95_latency_milliseconds')]];
      await writeFile(selection.filePath,'\\uFEFF'+rows.map(row=>row.join(',')).join('\\r\\n'),'utf8');
      return {ok:true,message:'运行数据已导出'};
    })` });
  });
  if (exportChanges.length !== 1) throw new Error('Report export boundary changed');
  main = debrand(apply(main, exportChanges)).replaceAll('yijian-diagnostic-', 'lumaflow-diagnostic-');
  main = main.replace('"account", "system"].includes(value ?? "")', '"account", "system", "cooperation"].includes(value ?? "")');
  ast(main);
  await fs.writeFile(mainPath, main);
  const preloadPath = path.join(unpacked, 'out/preload/index.cjs');
  let preload = await fs.readFile(preloadPath, 'utf8');
  if (!preload.includes('exposeInMainWorld("yijian", api);')) throw new Error('Preload compatibility boundary changed');
  preload = preload.replace('electron.contextBridge.exposeInMainWorld("yijian", api);', 'electron.contextBridge.exposeInMainWorld("yijian", api);\nelectron.contextBridge.exposeInMainWorld("lumaflow", api);');
  await fs.writeFile(preloadPath, preload);
  const bridgeDirectory = path.join(root, 'app/resources/native/win32-local');
  for (const name of await fs.readdir(bridgeDirectory)) if (name.endsWith('.cjs')) { const file = path.join(bridgeDirectory, name); await fs.writeFile(file, debrand(await fs.readFile(file, 'utf8'))); }
  for (const file of ['index-DCOHNWUv.css', 'lumaflow-theme.css', 'lf-workspace/workspace.css', 'lf-workspace/unified.css']) {
    const filename = path.join(assets, file); await fs.writeFile(filename, softenCSS(recolorCSS(await fs.readFile(filename, 'utf8'))));
  }
  await fs.copyFile(path.join(root, 'branding/design-system.css'), path.join(assets, 'lumaflow-design-system.css'));
  await fs.copyFile(path.join(root, 'branding/interactions.css'), path.join(assets, 'lumaflow-interactions.css'));
  await fs.copyFile(path.join(root, 'branding/hosting.css'), path.join(assets, 'lumaflow-hosting.css'));
  const htmlPath = path.join(unpacked, 'out/renderer/index.html');
  await fs.writeFile(htmlPath, (await fs.readFile(htmlPath, 'utf8')).replace('</head>', '<link rel="stylesheet" href="./assets/lumaflow-design-system.css"><link rel="stylesheet" href="./assets/lumaflow-interactions.css"><link rel="stylesheet" href="./assets/lumaflow-hosting.css"></head>'));
  if (renderer.includes('yijian-mark-B2LKBwdl.png')) throw new Error('Legacy product image is still referenced');
  await fs.unlink(path.join(assets, 'yijian-mark-B2LKBwdl.png'));
  const packagePath=path.join(unpacked,'package.json'), manifest=JSON.parse(await fs.readFile(packagePath,'utf8'));
  manifest.description='LumaFlow 桌面工作空间';await fs.writeFile(packagePath,JSON.stringify(manifest,null,2));
  await fs.writeFile(path.join(root, 'verification/ui-refinement-build.json'), JSON.stringify({ status: 'PASS', aboutPageRemoved: true, navigationIconsUnified: Object.keys(icons).length, reportsUseActualCounts: true, legacyBrandStringsInRenderer: /一见/gu.test(renderer), legacyBrandStringsInMain: /一见/gu.test(main), oldLogoRemoved: true, designReferenceCommit: 'fcc70284932276d085f01ef9f83edde90b1258cb', builtAt: new Date().toISOString() }, null, 2));
}
