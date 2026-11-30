import fs from 'node:fs/promises';
import path from 'node:path';
import release from '../release.mjs';

function once(source, from, to) {
  if (source.split(from).length !== 2) throw new Error('Unified shell patch changed: ' + from.slice(0, 90));
  return source.replace(from, to);
}
export async function installUnifiedShell(root, unpacked) {
  const mainPath = path.join(unpacked, 'out/main/index.js');
  let main = await fs.readFile(mainPath, 'utf8');
  main = `import { screen as unifiedScreen } from 'electron';\nimport { bindReplyPanelDock } from './reply-panel-dock.mjs';\n` + main;
  main = once(main, 'let localModelWindow;', "let localModelWindow;\nlet unifiedDestination = 'chat';\nlet wechatDockMode = 'idle';\nconst replyPanelDocks = new WeakMap();");
  main = once(main, '    sendWindowMessage(mainWindow, "runtime:state", state);', `    sendWindowMessage(mainWindow, "runtime:state", state);
    wechatDockMode = state.platform !== 'wechat' ? 'off' : state.isRunning ? 'running' : 'idle';
    if (mainWindow) replyPanelDocks.get(mainWindow)?.update(wechatDockMode);`);
  let begin = main.indexOf('async function openLocalModelSettings() {');
  let end = main.indexOf('\n}\n', begin) + 3;
  if (begin < 0 || end < begin) throw new Error('Model window boundary missing');
  main = main.slice(0, begin) + "async function openLocalModelSettings() { createSettingsWindow('plan'); return { status: true }; }\n" + main.slice(end);
  begin = main.indexOf('function createSettingsWindow(destination) {');
  end = main.indexOf('function broadcastAccountState()', begin);
  if (begin < 0 || end < 0) throw new Error('Legacy workspace window boundary missing');
  main = main.slice(0, begin) + `function createSettingsWindow(destination) {
    unifiedDestination = destination || 'platforms';
    if (!mainWindow || mainWindow.isDestroyed()) mainWindow = createWindow();
    const navigate = () => sendWindowMessage(mainWindow, 'settings:navigation', unifiedDestination);
    if (mainWindow.webContents.isLoadingMainFrame()) mainWindow.webContents.once('did-finish-load', navigate);
    else navigate();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show(); mainWindow.focus();
    return mainWindow;
  }
` + main.slice(end);
  main = once(main, '    width: 680,\n    height: 860,\n    minWidth: 500,\n    minHeight: 620,', `    width: Math.min(1380, Math.round(unifiedScreen.getPrimaryDisplay().workAreaSize.width * .92)),
    height: Math.min(920, Math.round(unifiedScreen.getPrimaryDisplay().workAreaSize.height * .91)),
    minWidth: Math.min(500, unifiedScreen.getPrimaryDisplay().workAreaSize.width),
    minHeight: Math.min(680, unifiedScreen.getPrimaryDisplay().workAreaSize.height),`);
  main = once(main, "openWorkspace: destination => createSettingsWindow(destination) });", "openWorkspace: destination => createSettingsWindow(destination), release: " + JSON.stringify(release) + ", getNavigation: () => unifiedDestination });");
  main = once(main, '["wechat", "wecom", "qq", "whatsapp", "plan", "imports", "agents", "knowledge"].includes(value ?? "")', '["wechat", "wecom", "qq", "whatsapp", "plan", "imports", "agents", "knowledge", "chat", "platforms", "account", "system"].includes(value ?? "")');
  main = once(main, 'ipcMain.handle("settings:close", () => {\n    settingsWindow?.close();\n  });', "ipcMain.handle(\"settings:close\", () => { createSettingsWindow('chat'); });");
  const createStart = main.indexOf('function createWindow() {'), createEnd = main.indexOf('function createSettingsWindow(', createStart);
  let create = main.slice(createStart, createEnd);
  create = once(create, '  window.once("ready-to-show", () => window.show());', `  if (process.platform === 'win32' && process.env.LUMAFLOW_WECHAT_DOCK !== '0' && !process.env.LUMAFLOW_TEST_PROFILE) {
    const script = path.join(process.resourcesPath, 'native', 'win32-local', 'dock-wechat.ps1');
    const dock = bindReplyPanelDock(window, script, () => {
      unifiedDestination = 'chat';
      sendWindowMessage(window, 'settings:navigation', unifiedDestination);
    });
    replyPanelDocks.set(window, dock);
    window.on('show', () => { dock.update(wechatDockMode); dock.show(); });
  }
  window.once("ready-to-show", () => window.show());`);
  const nativeWindows = path.resolve(unpacked, '..', 'native', 'win32-local');
  await fs.mkdir(nativeWindows, { recursive: true });
  await fs.copyFile(path.join(root, 'client', 'native-wechat', 'dock-wechat.ps1'), path.join(nativeWindows, 'dock-wechat.ps1'));
  await fs.copyFile(path.join(root, 'client', 'reply-panel-dock.mjs'), path.join(unpacked, 'out', 'main', 'reply-panel-dock.mjs'));
  create = once(create, 'window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));', `window.webContents.setWindowOpenHandler(({url}) => {
      try { const target=new URL(url); if(target.origin==='http://127.0.0.1:31415'&&!target.username&&!target.password) void shell.openExternal(target.href); } catch {}
      return {action:'deny'};
    });`);
  main = main.slice(0, createStart) + create + main.slice(createEnd);
  const preloadPath = path.join(unpacked, 'out/preload/index.cjs');
  let preload = await fs.readFile(preloadPath, 'utf8');
  preload = once(preload, '  localMode: true,', `  localMode: true,
  localInitialNavigation: () => electron.ipcRenderer.invoke('local:initial-navigation'),
  localOpenReleasePage: () => electron.ipcRenderer.invoke('local:open-release-page'),
  localModelPage: () => electron.ipcRenderer.invoke('local:model-page'),`);
  const rendererPath = path.join(unpacked, 'out/renderer/assets/index-DJYYLcm8.js');
  let renderer = await fs.readFile(rendererPath, 'utf8');
  renderer = once(renderer, 'function LumaFeatureIcon(props)', `function LumaSidebarBrand() { return jsxRuntimeExports.jsx(lumaFeatures().SidebarBrand,{}); }
function LumaSettingsPanel(props) { return jsxRuntimeExports.jsx(lumaFeatures().SettingsPanel,props); }
function LumaWorkspaceHeader(props) { return jsxRuntimeExports.jsx(lumaFeatures().WorkspaceHeader,props); }
function LumaPersistentPages(props) { return jsxRuntimeExports.jsx(lumaFeatures().PersistentPages,props); }
function LumaModelSettingsPanel() { return jsxRuntimeExports.jsx(lumaFeatures().ModelSettingsPanel,{}); }
function LumaChatWelcome(props) { return jsxRuntimeExports.jsx(lumaFeatures().ChatWelcome,props); }
function LumaFeatureIcon(props)`);
  begin = renderer.indexOf('function PlanPanel('); end = renderer.indexOf('function PlanSelectionDialog(', begin);
  if (begin < 0 || end < 0) throw new Error('Model panel boundary missing');
  renderer = renderer.slice(0, begin) + 'function PlanPanel() { return jsxRuntimeExports.jsx(LumaModelSettingsPanel,{}); }\n' + renderer.slice(end);
  begin = renderer.indexOf('function AccountPanel('); end = renderer.indexOf('function SystemPermissionRow(', begin);
  if (begin < 0 || end < 0) throw new Error('Merged settings boundaries missing');
  renderer = renderer.slice(0, begin) + 'function SystemPanel(props) { return jsxRuntimeExports.jsx(LumaSettingsPanel,props); }\n' + renderer.slice(end);
  begin = renderer.indexOf('function requestedSettingsSection() {'); end = renderer.indexOf('function SettingsPage(', begin);
  renderer = renderer.slice(0, begin) + `function requestedSettingsSection() {
    const requested=new URLSearchParams(window.location.search).get('section');
    if(requested==='account')return 'system';
    return ['chat','platforms','agents','knowledge','tasks','imports','reports','plan','cooperation','system'].includes(requested)?requested:'chat';
  }
` + renderer.slice(end);
  begin = renderer.indexOf('function SettingsPage('); end = renderer.indexOf('\nfunction ', begin + 10);
  if (end < 0) throw new Error('Settings component boundary missing');
  let settings = renderer.slice(begin, end);
  settings = once(settings, '  const [section, setSection] = reactExports.useState(requestedSettingsSection);', '  const [section, setSection] = reactExports.useState(requestedSettingsSection);\n  const [unifiedRuntime,setUnifiedRuntime]=reactExports.useState(null);');
  settings = once(settings, 'document.title = "工作台 - LumaFlow";', 'document.title = "LumaFlow";');
  const navStart = settings.indexOf('  reactExports.useEffect(() => window.yijian.onSettingsNavigation((destination) => {');
  const navEnd = settings.indexOf('  reactExports.useEffect(() => {\n    void window.yijian.getUpdateState()', navStart);
  if (navStart < 0 || navEnd < 0) throw new Error('Unified navigation listener boundary missing');
  settings = settings.slice(0, navStart) + `  function navigateUnified(destination) {
    if(destination==='account') destination='system';
    if(['chat','platforms','agents','knowledge','tasks','imports','reports','plan','cooperation','system'].includes(destination)) { setSection(destination); return; }
    if(platforms.includes(destination)) { setSection('platforms'); setPlatformNavigation(current=>({platform:destination,revision:current.revision+1})); }
  }
  reactExports.useEffect(()=>window.yijian.onSettingsNavigation(navigateUnified),[]);
  reactExports.useEffect(()=>{let active=true;window.yijian.localInitialNavigation().then(result=>{if(active&&result.status)navigateUnified(result.data.destination)}).catch(()=>{});return()=>{active=false}},[]);
` + settings.slice(navEnd);
  settings = once(settings, 'className: "settings-shell"', 'className: "settings-shell lf-unified-shell"');
  settings = once(settings, 'jsxRuntimeExports.jsx("div", { className: "settings-nav-drag-region", "aria-hidden": "true" })', `jsxRuntimeExports.jsx(LumaSidebarBrand,{}),
        jsxRuntimeExports.jsxs('button',{className:section==='assistantChat'?'active':'',type:'button','aria-current':section==='assistantChat'?'page':undefined,onClick:()=>setSection('assistantChat'),children:[jsxRuntimeExports.jsx(LumaFeatureIcon,{name:'platforms'}),jsxRuntimeExports.jsx('span',{children:'Chat'})]}),
        jsxRuntimeExports.jsxs('button',{className:section==='chat'?'active':'',type:'button',onClick:()=>setSection('chat'),children:[jsxRuntimeExports.jsx(LumaFeatureIcon,{name:'chat'}),jsxRuntimeExports.jsx('span',{children:'消息与回复'})]})`);
  settings = once(settings, 'jsxRuntimeExports.jsx("span", { children: "平台" })', 'jsxRuntimeExports.jsx("span", { children: "平台设置" })');
  const accountButton = settings.indexOf('className: section === "account" ? "active" : ""');
  const accountStart = settings.lastIndexOf('        /* @__PURE__ */ jsxRuntimeExports.jsxs(', accountButton);
  const systemButton = settings.indexOf('className: section === "system" ? "active" : ""', accountButton);
  const systemStart = settings.lastIndexOf('        /* @__PURE__ */ jsxRuntimeExports.jsxs(', systemButton);
  if(accountButton<0||accountStart<0||systemStart<=accountStart) throw new Error('Settings sidebar merge boundaries missing');
  settings = settings.slice(0,accountStart)+settings.slice(systemStart);
  settings = once(settings, '"aria-label": updateAvailable ? "系统设置，有软件更新可用" : "系统设置",', '"aria-label": updateAvailable ? "设置，有软件更新可用" : "设置",');
  settings = once(settings, 'jsxRuntimeExports.jsx("span", { children: "系统设置" })', 'jsxRuntimeExports.jsx("span", { children: "设置" })');
  const stageStart = settings.indexOf('      /* @__PURE__ */ jsxRuntimeExports.jsxs("section", { className: "settings-content", ref: contentRef, children: [');
  const expressionStart = settings.indexOf('        section === "platforms" ?', stageStart);
  const close = '\n      ] })'; const stageEnd = settings.indexOf(close, expressionStart) + close.length;
  if (stageStart < 0 || expressionStart < 0 || stageEnd < expressionStart) throw new Error('Workspace stage boundary missing');
  let expression = settings.slice(expressionStart, stageEnd - close.length).trim();
  if (!expression.includes('SystemPanel')) throw new Error('Workspace stage expression incomplete');
  expression = once(expression, ') : section === "account" ? /* @__PURE__ */ jsxRuntimeExports.jsx(AccountPanel, { profile, onMessage: setMessage, onChangePassword: () => setPasswordOpen(true) }) : /* @__PURE__ */ jsxRuntimeExports.jsx(SystemPanel, { controller: macOSPermissions, updateState, updateAvailable, onUpdate: () => void performUpdateAction() })', ') : jsxRuntimeExports.jsx(SystemPanel, { profile, updateState, onUpdate: performUpdateAction })');
  expression = expression.replace('contentRef.current?.scrollTo({ top: 0 })', "contentRef.current?.querySelector('.lf-unified-page:not([hidden])')?.scrollTo({top:0})");
  settings = settings.slice(0, stageStart) + `      jsxRuntimeExports.jsxs('section',{className:'settings-content',ref:contentRef,children:[
        jsxRuntimeExports.jsx(LumaWorkspaceHeader,{section,runtime:unifiedRuntime,onChat:()=>setSection('chat')}),
        jsxRuntimeExports.jsx(LumaPersistentPages,{section,runtimePage:jsxRuntimeExports.jsx(RuntimeChat,{onRuntimeState:setUnifiedRuntime}),children:${expression}})
      ]})` + settings.slice(stageEnd);
  renderer = renderer.slice(0, begin) + settings + renderer.slice(end);
  renderer = once(renderer, 'function App() {', `function App() {
    const [account,setAccount]=reactExports.useState(null); const [error,setError]=reactExports.useState('');
    reactExports.useEffect(()=>{let active=true;void window.yijian.getAccountState().then(state=>{if(active)setAccount(state)}).catch(failure=>{if(active)setError(failure.message)});const stop=window.yijian.onAccountState(state=>{if(active)setAccount(state)});return()=>{active=false;stop()}},[]);
    if(!account?.ready||!account.profile) return reactExports.createElement('div',{className:'app-loading'},error||'正在连接 LumaFlow 本机服务…');
    return jsxRuntimeExports.jsx(SettingsPage,{profile:account.profile});
  }
function RuntimeChat({onRuntimeState}) {`);
  renderer = once(renderer, '  const isSettingsView = new URLSearchParams(window.location.search).get("view") === "settings";', `  const isSettingsView = false;
  reactExports.useEffect(()=>{onRuntimeState?.({ready:runtimeReady,running:state.isRunning,platform:state.platform,pending:state.pendingReplyAvailable,mode:state.operationMode,error:Boolean(state.errorMessage)})},[onRuntimeState,runtimeReady,state.isRunning,state.platform,state.pendingReplyAvailable,state.operationMode,state.errorMessage]);`);
  renderer = once(renderer, '  }, [state.composerContents]);', '  }, [state.platform,state.currentConversation,state.latestIncomingMessage,state.pendingReplyAvailable,JSON.stringify(state.composerContents)]);');
  renderer = once(renderer, 'jsxRuntimeExports.jsx("img", { className: "brand-mark", src: brandMark, alt: "LumaFlow" })', `jsxRuntimeExports.jsxs('div',{className:'lf-chat-conversation-heading',children:[jsxRuntimeExports.jsx('strong',{children:'当前会话'}),jsxRuntimeExports.jsx('span',{children:state.currentConversation&&state.currentConversation!=='—'?state.currentConversation:'等待新消息'})]})`);
  renderer = once(renderer, 'children: state.timeline.map((entry)', 'children: state.timeline.length ? state.timeline.map((entry)');
  const timelineStart = renderer.indexOf('children: state.timeline.length ? state.timeline.map((entry)');
  const timelineEnd = renderer.indexOf('      )) })', timelineStart);
  if (timelineEnd < 0) throw new Error('Chat timeline empty-state boundary missing');
  renderer = renderer.slice(0, timelineEnd) + renderer.slice(timelineEnd).replace('      )) })', '      )) : jsxRuntimeExports.jsx(LumaChatWelcome,{state}) })');
  const htmlPath = path.join(unpacked, 'out/renderer/index.html');
  let html = await fs.readFile(htmlPath, 'utf8');
  // The test server intentionally uses an ephemeral loopback port. Keep the
  // embedded settings page local-only while allowing both that port and the
  // normal 18745 service port.
  html = html.replace("media-src 'self' blob:", "media-src 'self' blob:; frame-src http://127.0.0.1:*");
  html = html.replace('</head>', '<link rel="stylesheet" href="./assets/lf-workspace/unified.css"></head>');
  // Validate every patch before changing any generated file.
  await fs.writeFile(mainPath, main);
  await fs.writeFile(preloadPath, preload);
  await fs.writeFile(rendererPath, renderer);
  await fs.writeFile(htmlPath, html);
}
