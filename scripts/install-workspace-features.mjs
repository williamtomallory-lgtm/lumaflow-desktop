import fs from 'node:fs/promises';
import { build } from 'esbuild';
import path from 'node:path';

const once = (source, from, to) => {
  if (source.split(from).length !== 2) throw new Error('Workspace patch anchor changed: ' + from.slice(0, 90));
  return source.replace(from, to);
};
export async function installWorkspaceFeatures(root, unpacked) {
  const source = path.join(root, 'client');
  const assets = path.join(unpacked, 'out/renderer/assets');
  const destination = path.join(assets, 'lf-workspace');
  await fs.mkdir(destination, { recursive: true });
  await fs.copyFile(path.join(root, 'release.mjs'), path.join(assets, 'release.mjs'));
  for (const name of ['ui.mjs', 'interaction-core.mjs', 'interactions.mjs', 'background-panel.mjs', 'message-workspace.mjs', 'side-chats.mjs', 'archive-workspace.mjs', 'recording.mjs', 'knowledge-panel.mjs', 'reply-policy-panel.mjs', 'wechat-recognition-panel.mjs','contact-picker.css','reception-console.mjs','reception-console.css','reception-presets.mjs','wechat-window-panel.mjs','runtime-log-panel.mjs','conversation-merge.mjs','teaching-panel.mjs', 'reports-panel.mjs', 'workspace.mjs', 'workspace.css', 'unified-shell.mjs', 'unified.css']) await fs.copyFile(path.join(source, name), path.join(destination, name));
  for (const name of ['assistant-chat.mjs', 'assistant-chat.css', 'chat-composer.mjs', 'chat-message.mjs', 'chat-tools.mjs', 'chat-markdown.css', 'sales-order.mjs', 'product-catalog.mjs', 'order-terms.mjs']) {
    await fs.copyFile(path.join(source, name), path.join(destination, name));
  }
  await build({ entryPoints: [path.join(source, 'chat-markdown.mjs')], outfile: path.join(destination, 'chat-markdown.mjs'),
    bundle: true, platform: 'browser', format: 'esm', legalComments: 'eof', minify: true });
  await fs.copyFile(path.join(source, 'voice-typing.ps1'), path.join(unpacked, 'out/main/voice-typing.ps1'));
  await fs.copyFile(path.join(source, 'main-workspace.mjs'), path.join(unpacked, 'out/main/lumaflow-workspace.mjs'));
  await fs.copyFile(path.join(source,'wechat-window-controller.mjs'),path.join(unpacked,'out/main/wechat-window-controller.mjs'));
  const mainPath = path.join(unpacked, 'out/main/index.js');
  let main = await fs.readFile(mainPath, 'utf8');
  main = `import { installWorkspace } from './lumaflow-workspace.mjs';\n` + main;
  main = once(main, '    Menu.setApplicationMenu(null);', `    Menu.setApplicationMenu(null);
    installWorkspace({ root: LOCAL_ROOT, server: LOCAL_SERVER, token: LOCAL_TOKEN, openWorkspace: destination => createSettingsWindow(destination) });`);
  main = once(main, '["wechat", "wecom", "qq", "whatsapp", "plan", "imports"].includes(value ?? "")', '["wechat", "wecom", "qq", "whatsapp", "plan", "imports", "agents", "knowledge"].includes(value ?? "")');
  main = once(main, 'const platform = destination && destination !== "plan" && destination !== "imports" ? destination : void 0;', 'const platform = ["wechat", "wecom", "qq", "whatsapp"].includes(destination) ? destination : void 0;');
  main = once(main, 'const section = destination === "plan" || destination === "imports" ? destination : void 0;', 'const section = ["plan", "imports", "knowledge", "agents"].includes(destination) ? destination : void 0;');
  main = once(main, "['file:', 'data:', 'devtools:', 'chrome-devtools:']", "['file:', 'data:', 'blob:', 'devtools:', 'chrome-devtools:']");
  await fs.writeFile(mainPath, main);
  const preloadPath = path.join(unpacked, 'out/preload/index.cjs');
  let preload = await fs.readFile(preloadPath, 'utf8');
  preload = once(preload, '  localMode: true,', `  localMode: true,
  localWechatWindow: payload => electron.ipcRenderer.invoke('local:wechat-window',payload),
  localWorkspaceRequest: payload => electron.ipcRenderer.invoke('local:workspace-request', payload),
  localWorkspaceUpload: payload => electron.ipcRenderer.invoke('local:workspace-upload', payload),
  localWorkspaceReadVideo: id => electron.ipcRenderer.invoke('local:workspace-read-video', id),
  localWorkspaceSaveFile: payload => electron.ipcRenderer.invoke('local:workspace-save-file', payload),
  localWorkspaceContext: () => electron.ipcRenderer.invoke('local:workspace-context'),
  openKnowledgeManager: agentId => electron.ipcRenderer.invoke('local:open-knowledge', agentId),
  localTeachingSources: () => electron.ipcRenderer.invoke('local:teaching-sources'),
  localTeachingSelectSource: id => electron.ipcRenderer.invoke('local:teaching-select-source', id),`);
  await fs.writeFile(preloadPath, preload);
  const rendererPath = path.join(assets, 'index-DJYYLcm8.js');
  let renderer = await fs.readFile(rendererPath, 'utf8');
  renderer = `import { createWorkspaceFeatures } from './lf-workspace/workspace.mjs';
let lumaWorkspaceFeatures;
function lumaFeatures() { return lumaWorkspaceFeatures ??= createWorkspaceFeatures(reactExports, window.yijian); }
function LumaKnowledgePanel(props) { return jsxRuntimeExports.jsx(lumaFeatures().KnowledgePanel, props); }
function LumaTeachingCard(props) { return jsxRuntimeExports.jsx(lumaFeatures().TeachingCard, props); }
function LumaReplyPolicyPanel(props) { return jsxRuntimeExports.jsx(lumaFeatures().ReplyPolicyPanel, props); }
function LumaDraftReason({entry}) { return entry.statusReason ? jsxRuntimeExports.jsx('p',{className:'lf-draft-reason',role:'note',children:entry.statusReason}) : entry.status==='discarded' ? jsxRuntimeExports.jsx('p',{className:'lf-draft-reason',children:'旧记录未保存详细作废原因。'}) : null; }
function LumaRecordingBar() { return jsxRuntimeExports.jsx(lumaFeatures().RecordingBar, {}); }
function LumaFeatureIcon(props) { return jsxRuntimeExports.jsx(lumaFeatures().Icon, props); }
function LumaKnowledgeShortcut({agent}) {
  const h=reactExports.createElement;
  return h('div',{className:'lf-knowledge-shortcut'},h('div',null,h('h3',null,'知识库独立管理'),h('p',null,'此 Agent 已关联 '+agent.knowledge_documents.length+' 份资料。上传、内容检索、预览与原件管理已集中到左侧“知识库”页面。')),h('button',{type:'button',className:'lf-button primary',onClick:()=>window.yijian.openKnowledgeManager(agent.id)},'前往知识库管理'));
}
` + renderer;
  const enterprise = renderer.indexOf('className: "desktop-agent-enterprise-card"');
  if (enterprise < 0) throw new Error('Agent teaching card insertion point missing');
  const cardStart = renderer.lastIndexOf('    /* @__PURE__ */ jsxRuntimeExports.jsxs(', enterprise);
  const cardEnd = renderer.indexOf('    loading && uniqueAgents.length', enterprise);
  if (cardStart < 0 || cardEnd < 0) throw new Error('Agent card boundaries changed');
  renderer = renderer.slice(0, cardStart) + '    jsxRuntimeExports.jsx(LumaTeachingCard, {agents: uniqueAgents}),\n' + renderer.slice(cardEnd);
  const navTask = renderer.indexOf('className: section === "tasks" ? "active" : ""');
  const navStart = renderer.lastIndexOf('        /* @__PURE__ */ jsxRuntimeExports.jsxs(', navTask);
  if (navTask < 0 || navStart < 0) throw new Error('Sidebar navigation insertion point missing');
  renderer = renderer.slice(0, navStart) + `        jsxRuntimeExports.jsxs('button',{className:section==='knowledge'?'active':'',type:'button',onClick:()=>setSection('knowledge'),children:[jsxRuntimeExports.jsx(LumaFeatureIcon,{name:'book'}),jsxRuntimeExports.jsx('span',{children:'知识库'})]}),\n` + renderer.slice(navStart);
  renderer = once(renderer, ') : section === "tasks" ? /* @__PURE__ */ jsxRuntimeExports.jsx(TasksPanel,', `) : section === "knowledge" ? jsxRuntimeExports.jsx(LumaKnowledgePanel,{agents,onAgentsChanged:refreshAgents}) : section === "tasks" ? /* @__PURE__ */ jsxRuntimeExports.jsx(TasksPanel,`);
  renderer = once(renderer, '  if (new URLSearchParams(window.location.search).get("section") === "imports") return "imports";', `  const requested = new URLSearchParams(window.location.search).get('section');
  if (['knowledge','agents'].includes(requested)) return requested;
  if (new URLSearchParams(window.location.search).get("section") === "imports") return "imports";`);
  renderer = once(renderer, 'reactExports.useEffect(() => window.yijian.onSettingsNavigation((destination) => {', `reactExports.useEffect(() => window.yijian.onSettingsNavigation((destination) => {
    if (destination === 'knowledge' || destination === 'agents') { setSection(destination); return; }`);
  const settingsStart = renderer.indexOf('function SettingsPage(');
  let settings = renderer.slice(settingsStart);
  settings = once(settings, '    message ? /* @__PURE__ */ jsxRuntimeExports.jsxs("div", { className: "settings-toast"', '    jsxRuntimeExports.jsx(LumaRecordingBar, {}),\n    message ? /* @__PURE__ */ jsxRuntimeExports.jsxs("div", { className: "settings-toast"');
  renderer = renderer.slice(0, settingsStart) + settings;
  const knowledgeTitle = renderer.indexOf('          title: "知识库",', renderer.indexOf('function AgentDetail('));
  const oldKnowledgeStart = renderer.lastIndexOf('      /* @__PURE__ */ jsxRuntimeExports.jsxs(', knowledgeTitle);
  const sendableTitle = renderer.indexOf('          title: "可发送内容",', knowledgeTitle);
  const oldKnowledgeEnd = renderer.lastIndexOf('      /* @__PURE__ */ jsxRuntimeExports.jsx(', sendableTitle);
  if (oldKnowledgeStart < 0 || oldKnowledgeEnd <= oldKnowledgeStart) throw new Error('Agent knowledge section boundaries changed');
  renderer = renderer.slice(0, oldKnowledgeStart) + '      jsxRuntimeExports.jsx(LumaKnowledgeShortcut,{agent}),\n' + renderer.slice(oldKnowledgeEnd);
  const detailStart = renderer.indexOf('function AgentDetail(');
  renderer = renderer.slice(0, detailStart) + once(renderer.slice(detailStart),
    '    section === "style" ? /* @__PURE__ */ jsxRuntimeExports.jsxs("article",',
    '    jsxRuntimeExports.jsx("div", {hidden:section!=="style",children:jsxRuntimeExports.jsx(LumaReplyPolicyPanel,{agent,key:agent.id})}),\n    section === "style" ? /* @__PURE__ */ jsxRuntimeExports.jsxs("article",');
  renderer=once(renderer,'function ReplyRulesPanel({','function LegacyReplyRulesPanel({');
  renderer+='\nfunction ReplyRulesPanel(props){return jsxRuntimeExports.jsx(lumaFeatures().ReceptionConsole,{isActive:props.isActive,children:jsxRuntimeExports.jsx(LegacyReplyRulesPanel,props)});}\n';
  await fs.writeFile(rendererPath, renderer);
  const htmlPath = path.join(unpacked, 'out/renderer/index.html');
  let html = await fs.readFile(htmlPath, 'utf8');
  html = html.replace("connect-src 'self'", "connect-src 'self'; media-src 'self' blob:");
  html = html.replace('</head>', '<link rel="stylesheet" href="./assets/lf-workspace/workspace.css"><link rel="stylesheet" href="./assets/lf-workspace/reception-console.css"><link rel="stylesheet" href="./assets/lf-workspace/contact-picker.css"></head>');
  await fs.writeFile(htmlPath, html);
}
