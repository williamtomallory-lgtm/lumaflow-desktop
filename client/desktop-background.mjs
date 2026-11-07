import { app, Menu, Tray, dialog, ipcMain, powerMonitor } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createBackgroundController } from './desktop-background-core.mjs';
import { detectPlatformPresence } from './platform-presence.mjs';

export async function installDesktopBackground({ icon, window: getWindow, runtime: getRuntime, subscribe, stop, detectPresence = detectPlatformPresence }) {
  const preferencePath = path.join(app.getPath('userData'), 'desktop-preferences.json');
  const updateStatePath = path.join(app.getPath('userData'), 'update-state.json');
  let updateStateQueue = Promise.resolve();
  function publishUpdateState() {
    const state = controller.snapshot();
    const value = JSON.stringify({ pid: process.pid, updatedAt: Date.now(), running: state.running,
      working: state.working, pending: state.pending, recording: Boolean(state.recording), quitting: state.quitting });
    updateStateQueue = updateStateQueue.catch(() => {}).then(async () => {
      await fs.mkdir(path.dirname(updateStatePath), { recursive: true });
      const temporary = updateStatePath + '.tmp';
      await fs.writeFile(temporary, value, { mode: 0o600 });
      await fs.rename(temporary, updateStatePath);
    }).catch(() => {});
  }
  let preferences = {}, tray, menu, lastMenu = '', quitPending = false;
  try { preferences = JSON.parse(await fs.readFile(preferencePath, 'utf8')); } catch (failure) { if (failure.code !== 'ENOENT') console.error('LumaFlow desktop preferences could not be read:', failure.code || failure.name); }
  const attached = new WeakSet(), registered = [];
  function ensureTray() {
    if (tray && !tray.isDestroyed()) return tray;
    tray = new Tray(icon);
    if (tray.isDestroyed()) throw new Error('托盘图标不可用，窗口将保持打开。');
    tray.setToolTip('LumaFlow'); tray.on('click', () => controller.restore()); tray.on('double-click', () => controller.restore()); tray.on('balloon-click', () => controller.restore());
    updateTray(controller.snapshot()); return tray;
  }
  async function quit() {
    if (quitPending) return; quitPending = true;
    try {
      controller.restore();
      if (getRuntime()?.isRunning) {
        const choice = await dialog.showMessageBox(getWindow(), { type: 'question', title: '退出 LumaFlow', message: '退出后将停止当前托管。', detail: '继续运行可收起到系统托盘；退出前会检查未保存内容。', buttons: ['返回继续', '停止托管并退出'], defaultId: 0, cancelId: 0, noLink: true });
        if (choice.response !== 1) return;
      }
      app.quit();
    } finally { quitPending = false; }
  }
  function updateTray(state) {
    if (!tray || tray.isDestroyed()) return;
    const label = state.platformName + ' · ' + state.statusLabel;
    tray.setToolTip(('LumaFlow · ' + label).slice(0, 120));
    const signature = JSON.stringify([label, state.running, state.working, state.hidden, state.quitting, state.pending]); if (signature === lastMenu) return; lastMenu = signature;
    menu = Menu.buildFromTemplate([{ label: 'LumaFlow · ' + label, enabled: false }, { type: 'separator' }, { label: state.pending ? '查看待确认回复' : '打开 LumaFlow', click: () => controller.restore() },
      {label:'恢复微信窗口',click:()=>{controller.restore();void globalThis.lumaRestoreWechat?.().catch(error=>controller.fail(error));}},
      { label: '停止托管并返回', enabled: state.running && !state.working && !state.quitting, click: () => void controller.stopHosting().catch(failure => controller.fail(failure)) }, { type: 'separator' }, { label: '退出 LumaFlow', enabled: !state.quitting, click: () => void quit().catch(failure => controller.fail(failure)) }]);
    tray.setContextMenu(menu);
  }
  const controller = createBackgroundController({ window: getWindow, runtime: getRuntime, tray: ensureTray, stop, preferences,
    savePreferences: async value => { await fs.mkdir(path.dirname(preferencePath), { recursive: true }); const temporary = preferencePath + '.tmp'; await fs.writeFile(temporary, JSON.stringify(value), { mode: 0o600 }); await fs.rename(temporary, preferencePath); },
    notify: (title, content) => { try { if (process.platform === 'win32') ensureTray().displayBalloon({ title: 'LumaFlow · ' + title, content, iconType: 'info', respectQuietTime: true }); } catch {} },
    publish: state => { updateTray(state); publishUpdateState(); const win = getWindow(); if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('local:background-state', state); },
  });
  globalThis.lumaEnsureRecoveryTray=()=>ensureTray();
  const handle = (channel, action) => { registered.push(channel); ipcMain.handle(channel, (event, payload) => { if (event.sender !== getWindow()?.webContents || event.senderFrame !== event.sender.mainFrame) throw new Error('后台操作仅允许主窗口使用。'); return action(payload); }); };
  handle('local:background-get', () => controller.snapshot()); handle('local:background-enter', options => controller.enter(options)); handle('local:background-preferences', value => controller.setPreferences(value));
  handle('local:background-recording', value => { if (typeof value?.active !== 'boolean') throw new Error('录制状态无效。'); return controller.setRecording(value.active); });
  let detecting = false, disposed = false, lastPlatform = '';
  async function detect() { if (detecting) return; detecting = true; const platform = getRuntime()?.platform || 'wechat'; try { const result = await detectPresence(platform); if (!disposed && platform === getRuntime()?.platform) controller.setConnection({ ...result, platform }); } finally { detecting = false; } }
  const unsubscribe = subscribe(() => { controller.runtimeChanged(); const platform = getRuntime()?.platform || 'wechat'; if (platform !== lastPlatform) { lastPlatform = platform; void detect(); } });
  void detect(); const detector = setInterval(() => void detect(), 8000); detector.unref();
  const updateHeartbeat = setInterval(publishUpdateState, 5000); updateHeartbeat.unref(); publishUpdateState();
  const quitStarted = () => controller.beginQuit(); app.on('before-quit', quitStarted);
  const events = [['lock-screen', () => controller.setEnvironment({ locked: true })], ['unlock-screen', () => controller.setEnvironment({ locked: false })], ['suspend', () => controller.setEnvironment({ suspended: true })], ['resume', () => controller.setEnvironment({ suspended: false })]];
  for (const [name, handler] of events) powerMonitor.on(name, handler);
  if (preferences.closeToTray) { try { ensureTray(); } catch (failure) { controller.fail(failure); } }
  return { controller, get tray() { return tray; }, get menu() { return menu; },
    attachWindow(win) { if (attached.has(win)) return; attached.add(win); win.webContents.setBackgroundThrottling(false); win.on('close', event => controller.closeRequested(event)); win.on('show', () => controller.emit()); win.on('hide', () => controller.emit()); },
    dispose() { disposed = true; clearInterval(updateHeartbeat); clearInterval(detector); unsubscribe?.(); for (const channel of registered) ipcMain.removeHandler(channel); app.removeListener('before-quit', quitStarted); for (const [name, handler] of events) powerMonitor.removeListener(name, handler); if (tray && !tray.isDestroyed()) tray.destroy(); },
  };
}
