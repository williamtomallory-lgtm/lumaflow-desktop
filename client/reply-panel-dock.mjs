import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';

export function bindReplyPanelDock(window, script, showChat) {
  let helper;
  let mode = 'off';
  let docked = false;
  let restoreAfterMaximize = false;
  let normalBounds;
  let minimumSize;

  function publish() {
    if (window.isDestroyed() || window.webContents.isDestroyed()) return;
    const source = "document.documentElement.classList.toggle('lf-wechat-docked', " + docked + ")";
    void window.webContents.executeJavaScript(source).catch(() => {});
  }

  function restoreSize() {
    if (!normalBounds || window.isDestroyed()) return;
    window.setMinimumSize(...minimumSize);
    if (window.isMaximized() || window.isMinimized()) {
      restoreAfterMaximize = true;
      return;
    }
    restoreAfterMaximize = false;
    window.setSize(normalBounds.width, normalBounds.height);
    window.center();
    normalBounds = undefined;
  }

  function stop(restore) {
    const child = helper;
    helper = undefined;
    if (child) child.kill();
    if (docked) {
      docked = false;
      publish();
    }
    if (restore) restoreSize();
  }

  function start(waitForMove = mode === 'idle') {
    if (helper || mode === 'off' || window.isDestroyed() || !window.isVisible() || window.isMaximized()
      || window.isMinimized() || !existsSync(script)) return;
    normalBounds = window.getBounds();
    minimumSize = window.getMinimumSize();
    window.setMinimumSize(Math.min(minimumSize[0], 320), Math.min(minimumSize[1], 240));
    const handle = window.getNativeWindowHandle();
    const value = handle.length === 8 ? handle.readBigUInt64LE() : handle.readUInt32LE();
    const child = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', script,
      '-LumaHandle', String(value), '-LumaPid', String(process.pid), ...(waitForMove ? ['-WaitForWechatMove'] : [])
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    helper = child;
    const lines = createInterface({ input: child.stdout });
    lines.on('line', line => {
      if (helper !== child || window.isDestroyed()) return;
      if (line === 'detached') {
        docked = false;
        publish();
        if (normalBounds && !window.isMaximized() && !window.isMinimized()) {
          window.setSize(normalBounds.width, normalBounds.height);
          window.center();
        }
      } else if (line === 'docked' && !docked && !window.isMaximized()) {
        docked = true;
        showChat();
        publish();
      }
    });
    function exited() {
      lines.close();
      if (helper === child) stop(true);
    }
    child.once('error', exited);
    child.once('exit', exited);
  }

  window.webContents.on('did-finish-load', publish);
  window.on('maximize', () => {
    if (!helper) return;
    stop(true);
  });
  function onRestore() {
    if (restoreAfterMaximize) restoreSize();
    start(true);
  }
  window.on('unmaximize', onRestore);
  window.on('restore', onRestore);
  window.once('closed', () => stop(false));
  return {
    update(nextMode) {
      if (mode === nextMode) return;
      mode = nextMode;
      if (mode === 'off') {
        stop(true);
        return;
      }
      if (mode === 'running' && helper && !docked) stop(true);
      start();
    },
    show() {
      start();
    }
  };
}
