import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { brandLumaFlow } from './brand-lumaflow.mjs';
import { installWorkspaceFeatures } from './install-workspace-features.mjs';
import { installUnifiedShell } from './install-unified-shell.mjs';
import { refineLumaFlowUI } from './refine-lumaflow-ui.mjs';
import { stampWindows } from './stamp-windows.mjs';
import { installBackgroundFeature } from './install-desktop-background.mjs';
import release from '../release.mjs';
import { installV09UI } from './install-v09-ui.mjs';
import { installReceptionRepair } from './install-reception-repair.mjs';
import { installTaskComposer } from './install-task-composer.mjs';

let asar;
try { asar = await import('@electron/asar'); }
catch (error) {
  if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
  asar = await import(new URL('../../rea-runtime/node_modules/@electron/asar/lib/asar.js', import.meta.url).href);
}

const root = path.resolve(import.meta.dirname, '..');
const source = path.resolve(process.env.YIJIAN_ORIGINAL_DIR || path.join(process.env.LOCALAPPDATA || '', 'Programs/yijian-electron'));
const originalAsar = path.join(source, 'resources/app.asar');
const expected = 'd046e18b2d4f276e4133fdf88606e43383a795786cc972e6b53b8b1ca43661a9';
const hash = createHash('sha256').update(await fs.readFile(originalAsar)).digest('hex');
if (hash !== expected) throw new Error('Original application version does not match the reviewed 1.0.45 artifact.');
const destination = path.join(root, 'app');
if (process.platform === 'win32') {
  const runtimeDirectory = path.join(root, 'runtime');
  await fs.mkdir(runtimeDirectory, { recursive: true });
  const bundledNode = path.join(runtimeDirectory, 'node.exe');
  if (path.resolve(process.execPath).toLowerCase() !== bundledNode.toLowerCase()) {
    const sourceNodeHash = createHash('sha256').update(await fs.readFile(process.execPath)).digest('hex');
    const installedNodeHash = await fs.readFile(bundledNode).then(bytes => createHash('sha256').update(bytes).digest('hex')).catch(error => { if (error.code === 'ENOENT') return ''; throw error; });
    if (sourceNodeHash !== installedNodeHash) await fs.copyFile(process.execPath, bundledNode);
  }
  const license = path.join(path.dirname(process.execPath), 'LICENSE');
  if (license !== path.join(runtimeDirectory, 'LICENSE')) await fs.copyFile(license, path.join(runtimeDirectory, 'LICENSE')).catch(error => { if (error.code !== 'ENOENT') throw error; });
}
if (process.platform === 'win32') {
  const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "@(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq $env:LUMAFLOW_BUILD_TARGET }).Count"], { env: { ...process.env, LUMAFLOW_BUILD_TARGET: path.join(destination, 'LumaFlow.exe') }, windowsHide: true, timeout: 15000 });
  if (Number(stdout.trim()) > 0) throw new Error('请先关闭 LumaFlow 并保存未完成内容，再重新构建。');
}
await fs.access(path.join(root, 'verification/native-bridge-source/bridge.cjs')).catch(() => { throw new Error('请先执行 python scripts/extract-native.py，从本机原程序读取桥接源码。'); });
const buildLock = path.join(root, 'data/build-in-progress.json');
await fs.mkdir(path.join(root, 'data'), { recursive: true });
await fs.writeFile(buildLock, JSON.stringify({ startedAt: new Date().toISOString() }));
await fs.mkdir(destination, { recursive: true });
await fs.cp(source, destination, { recursive: true, filter: p => !path.basename(p).startsWith('Uninstall ') && path.basename(p) !== 'app.asar' });
const unpacked = path.join(destination, 'resources/app');
await fs.mkdir(unpacked, { recursive: true });
asar.extractAll(originalAsar, unpacked);
const localBridgeDirectory = path.join(destination, 'resources/native/win32-local');
await fs.mkdir(localBridgeDirectory, { recursive: true });
for (const entry of await fs.readdir(path.join(root, 'verification/native-bridge-source'))) {
  if (!entry.endsWith('.cjs')) continue;
  let bridgeSource = await fs.readFile(path.join(root, 'verification/native-bridge-source', entry), 'utf8');
  if (entry === 'agent-client.cjs') bridgeSource = bridgeSource.replace('setTimeout(() => controller.abort(), 45_000)', 'setTimeout(() => controller.abort(), 240_000)');
  await fs.writeFile(path.join(localBridgeDirectory, entry), bridgeSource);
}

await (await import('./install-wechat-delivery.mjs')).installWechatDelivery(localBridgeDirectory);

function once(text, from, to, label) {
  if (text.split(from).length !== 2) throw new Error(`Expected one patch location: ${label}`);
  return text.replace(from, to);
}
function region(text, from, until, replacement, label) {
  const start = text.indexOf(from), end = text.indexOf(until, start + from.length);
  if (start < 0 || end < 0) throw new Error(`Missing patch region: ${label}`);
  return text.slice(0, start) + replacement + text.slice(end);
}

const mainPath = path.join(unpacked, 'out/main/index.js');
let main = await fs.readFile(mainPath, 'utf8');
main = once(main, 'shell, safeStorage, Menu, BrowserWindow, ipcMain, clipboard }', 'shell, safeStorage, Menu, BrowserWindow, ipcMain, clipboard, session as electronSession }', 'session import');
main = once(main, 'const require2 = __cjs_mod__.createRequire(import.meta.url);', `const require2 = __cjs_mod__.createRequire(import.meta.url);
// This independently operated local copy never authenticates with the vendor service.
const LOCAL_ROOT = path.resolve(process.resourcesPath, '..', '..');
if (nodeFs.existsSync(path.join(LOCAL_ROOT, 'data', 'build-in-progress.json'))) process.exit(0);
const TEST_SERVER = process.env.LUMAFLOW_TEST_PROFILE && process.env.LUMAFLOW_TEST_SERVER;
if(TEST_SERVER && (new URL(TEST_SERVER).hostname !== '127.0.0.1' || new URL(TEST_SERVER).protocol !== 'http:' || new URL(TEST_SERVER).origin !== TEST_SERVER)) throw new Error('Verification service must be loopback-only.');
const LOCAL_SERVER = TEST_SERVER || 'http://127.0.0.1:18745';
const LOCAL_TOKEN = process.env.YIJIAN_LOCAL_TOKEN || nodeFs.readFileSync(path.join(LOCAL_ROOT, 'data', 'local-token.txt'), 'utf8').trim();
const LOCAL_USER_DATA = process.env.LUMAFLOW_TEST_PROFILE ? path.resolve(process.env.LUMAFLOW_TEST_PROFILE) : path.join(LOCAL_ROOT, 'data', 'client');
if (process.env.LUMAFLOW_TEST_PROFILE && !LOCAL_USER_DATA.startsWith(path.resolve(LOCAL_ROOT, 'verification') + path.sep)) throw new Error('Verification profile must stay inside the local verification directory.');
nodeFs.mkdirSync(LOCAL_USER_DATA, { recursive: true });
nodeFs.mkdirSync(path.join(LOCAL_USER_DATA, 'chromium'), { recursive: true });
nodeFs.mkdirSync(path.join(LOCAL_ROOT, 'logs', 'client'), { recursive: true });
app.setName('一见AI 本地版');
app.setPath('userData', LOCAL_USER_DATA);
app.setPath('sessionData', path.join(LOCAL_USER_DATA, 'chromium'));
app.setPath('logs', path.join(LOCAL_ROOT, 'logs', 'client'));
app.setAppUserModelId('local.yijian.desktop');
app.on('browser-window-created', (_event, window) => window.on('page-title-updated', event => event.preventDefault()));
process.env.YIJIAN_API_SERVER_URL = LOCAL_SERVER;
let localModelWindow;
async function openLocalModelSettings() {
  if (localModelWindow && !localModelWindow.isDestroyed()) { localModelWindow.show(); localModelWindow.focus(); return; }
  localModelWindow = new BrowserWindow({ width: 1120, height: 820, title: '模型设置 - 一见AI 本地版', webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  localModelWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  localModelWindow.webContents.on('will-navigate', (event, url) => { if (!url.startsWith(LOCAL_SERVER + '/')) event.preventDefault(); });
  localModelWindow.on('closed', () => { localModelWindow = null; });
  await localModelWindow.loadURL(LOCAL_SERVER + '/local/health#token=' + encodeURIComponent(LOCAL_TOKEN));
}
`, 'local boot');
main = region(main, 'function shareInboxRoot() {', 'function shareInboxRoots()', `function shareInboxRoot() { return path.join(LOCAL_ROOT, 'data', 'ShareInbox'); }
`, 'isolated share inbox');
main = once(main, 'app.setAsDefaultProtocolClient("yijian-import");', '// Original application protocol registration is intentionally left untouched.', 'protocol isolation');
main = once(main, 'const baseUrl = "https://yijian.bh-chatgpt.com";', 'const baseUrl = LOCAL_SERVER;', 'local API base');
main = once(main, 'const configuredServiceUrl = process.env.YIJIAN_API_SERVER_URL?.trim();', 'const configuredServiceUrl = LOCAL_SERVER;', 'local API lock');
main = once(main, '    this.expectedExit = false;\n    const child = spawn(', '    this.expectedExit = false;\n    nodeFs.mkdirSync(this.options.workingDirectory, { recursive: true });\n    const child = spawn(', 'bridge working directory');
main = once(main, '    executablePath: sidecarPath(process.platform),', `    executablePath: process.platform === 'win32' ? (process.env.LUMAFLOW_NODE || (nodeFs.existsSync(path.join(LOCAL_ROOT, 'runtime', 'node.exe')) ? path.join(LOCAL_ROOT, 'runtime', 'node.exe') : 'node.exe')) : sidecarPath(process.platform),
    ...(process.platform === 'win32' ? { executableArguments: [path.join(process.resourcesPath, 'native', 'win32-local', 'bridge.cjs')] } : {}),`, 'source bridge runtime');
main = once(main, '          YIJIAN_BRIDGE_PLATFORM: this.options.platform,', '          NODE_PATH: path.join(process.resourcesPath, "app", "node_modules"),\n          YIJIAN_BRIDGE_PLATFORM: this.options.platform,', 'bridge dependencies');
const proxyStart = main.indexOf('  async forwardNativeRequest(');
const proxyEnd = main.indexOf('  async writeNativeIdentityConfiguration(', proxyStart);
const proxy = main.slice(proxyStart, proxyEnd).replace('signal: AbortSignal.timeout(6e4)', 'signal: AbortSignal.timeout(24e4)');
main = main.slice(0, proxyStart) + proxy + main.slice(proxyEnd);
main = once(main, '  if (app.isPackaged) return path.join(process.resourcesPath, "app.asar");', '  if (app.isPackaged && existsSync(path.join(process.resourcesPath, "app.asar"))) return path.join(process.resourcesPath, "app.asar");', 'unpacked build fingerprint');
const articleStart = main.indexOf('  async legalArticle(');
const articleEnd = main.indexOf('  async selectAgent(', articleStart);
main = main.slice(0, articleStart) + main.slice(articleStart, articleEnd).replace('method: "GET"', 'method: "GET", authenticated: true') + main.slice(articleEnd);
// Agent takeover is the default. Keep the original per-platform mode selector,
// including an explicit assisted choice made by the operator during the session.
main = region(main, '  async initialize() {\n    await this.ensureNativeProxy();', '  async login(payload)', `  async initialize() {
    await this.ensureNativeProxy();
    // A loopback-only identity, unrelated to any vendor account or entitlement.
    this.session = { token: LOCAL_TOKEN, expiresAt: 4102444800, profile: { id: 1, username: 'local', display_name: '本地用户', user_identity_text: '本地模式' } };
    const result = await this.request('/client/yijian/profile', { method: 'GET', authenticated: true });
    const profile = this.profileFrom(result.payload);
    if (!result.ok || !profile) throw new Error('本地服务未就绪，请使用“启动本地版”快捷方式。');
    this.session.profile = profile;
    await this.replyRules();
    await this.writeNativeAgentConfiguration();
    this.startMemoryProcessing();
    this.initialized = true;
  }
`, 'local identity bootstrap');
main = once(main, '  async persistSession() {', '  async persistSession() {\n    return; // Local identity is recreated from the loopback service; no vendor session is stored.', 'no vendor session persistence');
main = region(main, '  async logout() {', '  async agents()', `  async logout() {
    return { ok: true, message: '已停止运行，本地数据已保留', state: this.state };
  }
`, 'local stop instead of logout');
main = once(main, '  invalidateSession(message) {', '  invalidateSession(message) {\n    logDiagnostic("local-service", "request_authentication_error", { detail: "本地服务密钥不匹配，请重新启动本地版" }, "error");\n    return Promise.resolve();', 'no login redirect');
for (const signature of ['async function configureDesktopUpdater() {','async function checkDesktopUpdate() {','async function downloadDesktopUpdate() {','function installDesktopUpdate() {']) {
  main = once(main, signature, signature + '\n  return publishUpdateState({ phase: "not-available", mandatory: false, latestVersion: app.getVersion(), message: "本地运行版本" });', 'disable updater ' + signature);
}
main = once(main, '  ipcMain.handle("account:get-state", () => client.state);', `  ipcMain.handle('local:open-model-settings', () => openLocalModelSettings());
  ipcMain.handle('local:model-status', async () => {
    const response = await fetch(LOCAL_SERVER + '/local/health', { headers: { authorization: 'Bearer ' + LOCAL_TOKEN } });
    return await response.json();
  });
  ipcMain.handle("account:get-state", () => client.state);`, 'model settings IPC');
main = once(main, '    Menu.setApplicationMenu(null);', `    Menu.setApplicationMenu(null);
    electronSession.defaultSession.webRequest.onBeforeRequest((details, done) => {
      try {
        const target = new URL(details.url);
        const allowed = ['file:', 'data:', 'devtools:', 'chrome-devtools:'].includes(target.protocol) || (['http:', 'https:', 'ws:', 'wss:'].includes(target.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname));
        done({ cancel: !allowed });
      } catch { done({ cancel: true }); }
    });`, 'renderer network isolation');
main = main.replaceAll('title: "一见AI"', 'title: "一见AI 本地版"').replaceAll('title: "工作台 - 一见AI"', 'title: "工作台 - 一见AI 本地版"');
await fs.writeFile(mainPath, main);

const preloadPath = path.join(unpacked, 'out/preload/index.cjs');
let preload = await fs.readFile(preloadPath, 'utf8');
preload = once(preload, 'const api = {', `const api = {
  localMode: true,
  openLocalModelSettings: () => electron.ipcRenderer.invoke('local:open-model-settings'),
  getLocalModelStatus: () => electron.ipcRenderer.invoke('local:model-status'),`, 'local preload');
await fs.writeFile(preloadPath, preload);

const rendererPath = path.join(unpacked, 'out/renderer/assets/index-DJYYLcm8.js');
let renderer = await fs.readFile(rendererPath, 'utf8');
renderer = region(renderer, '        if (profile.membership_expire_at <= Math.floor(Date.now() / 1e3)) {', '        const setupGuidance = await detectPlatformSetup(state.platform);', '', 'remove commercial start gate');
renderer = region(renderer, 'function PlanPanel(', 'function PlanSelectionDialog(', `function PlanPanel() {
  const [state, setState] = reactExports.useState(null);
  reactExports.useEffect(() => { window.yijian.getLocalModelStatus().then(setState).catch(() => setState({status:'error'})); }, []);
  return jsxRuntimeExports.jsxs('section', {className:'desktop-panel', children:[
    jsxRuntimeExports.jsx(PageHeader, {title:'模型与 API'}),
    jsxRuntimeExports.jsxs('div', {className:'plan-overview-card', children:[
      jsxRuntimeExports.jsx('h2', {children:'本地服务'}),
      jsxRuntimeExports.jsx('p', {children:'无需登录、会员或点数。选择本机模型，或添加你自己的模型 API。'}),
      jsxRuntimeExports.jsx('p', {children:state?.status === 'error' ? '本地服务暂时不可用，请重新启动本地版。' : '模型配置与连接测试已放在独立设置窗口中。'}),
      jsxRuntimeExports.jsx('button', {type:'button',className:'desktop-primary-button',onClick:()=>window.yijian.openLocalModelSettings(),children:'打开模型设置'})
    ]})
  ]});
}
`, 'replace plans with real model configuration');
renderer = region(renderer, 'function CooperationPanel(', 'function Metric(', `function CooperationPanel() {
  return jsxRuntimeExports.jsxs('section',{className:'desktop-panel',children:[
    jsxRuntimeExports.jsx(PageHeader,{title:'关于本地版'}),
    jsxRuntimeExports.jsxs('div',{className:'plan-overview-card',children:[
      jsxRuntimeExports.jsx('h2',{children:'一见AI 本地运行副本'}),
      jsxRuntimeExports.jsx('p',{children:'账号、Agent、知识、资料和记忆保存到本机。模型可使用本地服务或你自己配置的 API。'}),
      jsxRuntimeExports.jsx('p',{children:'使用外部 API 时，请求内容会发送给你选择的服务商。'})
    ]})
  ]});
}
`, 'local about');
renderer = region(renderer, 'function AccountPanel(', 'function AccountRow(', `function AccountPanel({profile}) {
  return jsxRuntimeExports.jsxs('section',{className:'desktop-panel',children:[
    jsxRuntimeExports.jsx(PageHeader,{title:'本地账户'}),
    jsxRuntimeExports.jsxs('div',{className:'plan-overview-card',children:[
      jsxRuntimeExports.jsx('h2',{children:profile.display_name || '本地用户'}),
      jsxRuntimeExports.jsx('p',{children:'此版本不需要扫码、密码、会员或充值。'}),
      jsxRuntimeExports.jsx('button',{type:'button',className:'desktop-primary-button',onClick:()=>window.yijian.openLocalModelSettings(),children:'模型与 API 设置'})
    ]})
  ]});
}
`, 'local account UI');
renderer = renderer.replaceAll('children: "套餐"', 'children: "模型与 API"').replaceAll('children: "合作"', 'children: "关于本地版"').replaceAll('children: "个人中心"', 'children: "本地账户"').replaceAll('正在检查登录状态…', '正在连接本地服务…');
renderer = renderer.replaceAll('onContact: () => void openCustomerService("customization", "联系定制", "请扫描二维码，咨询企业业务 Agent 定制。")', 'onContact: () => void window.yijian.openLocalModelSettings()');
renderer = renderer.replaceAll('children: "联系定制"', 'children: "模型设置"');
await fs.writeFile(rendererPath, renderer);
const rendererHtmlPath = path.join(unpacked, 'out/renderer/index.html');
await fs.writeFile(rendererHtmlPath, (await fs.readFile(rendererHtmlPath, 'utf8')).replace('<title>一见AI</title>', '<title>一见AI 本地版</title>'));

const packagePath = path.join(unpacked, 'package.json');
const manifest = JSON.parse(await fs.readFile(packagePath, 'utf8'));
manifest.version = release.version;
manifest.name = 'yijian-local';
manifest.productName = '一见AI 本地版';
await fs.writeFile(packagePath, JSON.stringify(manifest, null, 2));
await brandLumaFlow(root, unpacked);
await installWorkspaceFeatures(root, unpacked);
await installUnifiedShell(root, unpacked);
await refineLumaFlowUI(root, unpacked);
await installBackgroundFeature(root, unpacked);
await installV09UI(root, unpacked);
await installReceptionRepair(root, unpacked);
await installTaskComposer(root, unpacked);
const sourceExecutable = path.join(destination, '一见AI.exe'), localExecutable = path.join(destination, 'LumaFlow.exe');
const existingExecutable = await fs.readFile(localExecutable).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
const sourceExecutableBytes = await fs.readFile(sourceExecutable);
const sourceExecutableSHA256=createHash('sha256').update(sourceExecutableBytes).digest('hex');
const stamp=JSON.parse(await fs.readFile(path.join(root,'verification/executable-branding.json'),'utf8').catch(()=> 'null'));
const iconSHA256=createHash('sha256').update(await fs.readFile(path.join(root,'branding/logo.ico'))).digest('hex');
const executableCurrent=existingExecutable&&stamp?.sourceExecutableSHA256===sourceExecutableSHA256&&stamp?.executableSHA256===createHash('sha256').update(existingExecutable).digest('hex')&&stamp?.iconSHA256===iconSHA256&&stamp?.version===release.version;
if(!executableCurrent) {
  for(let attempt=0;;attempt++) {
    try {await fs.copyFile(sourceExecutable,localExecutable);break;}
    catch(error) {if(!['EBUSY','EPERM'].includes(error.code)||attempt>=5)throw error;await new Promise(resolve=>setTimeout(resolve,800));}
  }
  await stampWindows(root, localExecutable,sourceExecutableSHA256);
}
await fs.unlink(path.join(destination, '一见AI.exe'));
await fs.unlink(path.join(destination, 'resources/app.asar')).catch(error => { if (error.code !== 'ENOENT') throw error; });
await fs.writeFile(path.join(root, 'verification/build.json'), JSON.stringify({product:'LumaFlow',source,originalAsarSha256:hash,builtAt:new Date().toISOString(),localServer:'http://127.0.0.1:18745',defaultMode:'agent',patchedFiles:['out/main/index.js','out/preload/index.cjs','out/renderer/assets/index-DJYYLcm8.js','out/renderer/assets/lumaflow-theme.css','package.json'],officialFilesModified:false},null,2));
console.log('Built local application:', destination);
await fs.unlink(buildLock);
