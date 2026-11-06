const platforms = { wechat: '微信', wecom: '企业微信', qq: 'QQ', whatsapp: 'WhatsApp' };

export function createBackgroundController({ window: getWindow, runtime: getRuntime, tray: ensureTray, savePreferences, publish = () => {}, notify = () => {}, stop, preferences = {} }) {
  let closeToTray = preferences.closeToTray === true, backgroundOnStart = preferences.backgroundOnStart === true, wasRunning = getRuntime()?.isRunning === true, recording = false, quitting = false, working = false, error = '', enteredAt = null;
  let locked = false, suspended = false, lastAttention = '', revision = 0;
  let connection = { status: 'checking', checkedAt: 0 };
  const snapshot = () => {
    const runtime = getRuntime() || {}, win = getWindow();
    const running = runtime.isRunning === true, pending = running && runtime.pendingReplyAvailable === true;
    const currentConnection = !connection.platform || connection.platform === runtime.platform ? connection : { status: 'checking', checkedAt: 0 };
    const connected = running && !runtime.errorMessage && !locked && !suspended && currentConnection.status === 'window-open';
    const connectionLabel = locked ? '电脑已锁定' : suspended ? '电脑已休眠' : connected ? '已连接' : ({ checking: '检测中', 'window-open': '已打开', 'not-open': '未打开', 'process-only': '已启动 · 待检测窗口', 'login-required': '待登录', minimized: '窗口已最小化', unknown: '连接待检测' }[currentConnection.status] || '连接待检测');
    return { revision, connection: { ...currentConnection, label: connectionLabel, connected }, running, platform: runtime.platform || 'wechat', platformName: platforms[runtime.platform] || '微信', mode: runtime.operationMode || 'agent', pending, hidden: Boolean(win && !win.isDestroyed() && !win.isVisible()), closeToTray, backgroundOnStart, recording, quitting, working, locked, suspended, error,
      canHide: running && !recording && !working && !quitting && !locked && !suspended,
      statusLabel: suspended ? '电脑已休眠' : locked ? '电脑已锁定' : runtime.errorMessage ? '接待需要处理' : pending ? '有回复待确认' : running ? '托管运行中' : '未启动托管',
      blockedReason: recording ? '示教录制或保存尚未完成，请先处理后再收起。' : !running ? '请先启动消息处理，再收起到后台。' : locked || suspended ? '请在电脑解锁并唤醒后操作。' : '', enteredAt };
  };
  const emit = () => { revision++; const next = snapshot(); publish(next); return next; };
  function restore() { const win = getWindow(); if (!win || win.isDestroyed()) return false; if (win.isMinimized()) win.restore(); win.show(); win.focus(); enteredAt = null; emit(); return true; }
  async function setPreferences(value) {
    if (!value || !['closeToTray','backgroundOnStart'].some(key => Object.hasOwn(value, key)) || Object.keys(value).some(key => !['closeToTray','backgroundOnStart'].includes(key) || typeof value[key] !== 'boolean')) throw new Error('后台托管选项无效。');
    if (value.closeToTray) ensureTray();
    const next = { closeToTray: value.closeToTray ?? closeToTray, backgroundOnStart: value.backgroundOnStart ?? backgroundOnStart };
    await savePreferences(next); closeToTray = next.closeToTray; backgroundOnStart = next.backgroundOnStart; return emit();
  }
  async function enter(options = {}) {
    if (working) throw new Error('正在处理后台托管，请稍候。');
    const current = snapshot(); if (!current.canHide) throw new Error(current.blockedReason || '暂时无法收起窗口。');
    const win = getWindow(); if (!win || win.isDestroyed() || !win.isEnabled()) throw new Error('请先完成当前弹窗或文件选择。');
    working = true; error = ''; emit();
    try {
      ensureTray();
      if (options.closeToTray !== undefined) await setPreferences(options);
      if (!getRuntime()?.isRunning) throw new Error('托管已停止，窗口将保持打开。');
      if (recording) throw new Error('录制正在进行，请先结束录制。');
      win.hide(); enteredAt = Date.now();
    } catch (failure) { error = failure.message; if (!win.isDestroyed()) win.show(); throw failure; }
    finally { working = false; emit(); }
    return snapshot();
  }
  async function stopHosting() {
    if (working) return; working = true; error = ''; emit();
    try { await stop(); }
    catch (failure) { error = failure.message; throw failure; }
    finally { working = false; restore(); emit(); }
  }
  function runtimeChanged() {
    const next = emit(), runtime = getRuntime() || {};
    const justStarted = next.running && !wasRunning; wasRunning = next.running;
    if (justStarted && backgroundOnStart && next.canHide) void enter().catch(failure => { error = failure.message; restore(); emit(); });
    const attention = next.pending ? 'pending:' + (runtime.timeline?.at(-1)?.id || runtime.currentConversation || '') : runtime.errorMessage ? 'error:' + runtime.errorMessage : '';
    if (next.hidden && attention && attention !== lastAttention) notify(next.pending ? '有回复待确认' : '后台接待需要处理', next.pending ? '点击 LumaFlow 托盘图标，返回确认回复。' : '点击 LumaFlow 托盘图标查看状态。');
    lastAttention = attention;
    return next;
  }
  return { snapshot, emit, restore, enter, setPreferences, stopHosting, runtimeChanged,
    setRecording(active) { if (recording === (active === true)) return snapshot(); recording = active === true; return emit(); },
    setEnvironment(patch) { if (typeof patch.locked === 'boolean') locked = patch.locked; if (typeof patch.suspended === 'boolean') suspended = patch.suspended; return emit(); },
    setConnection(value) { connection = { ...value, platform: value.platform || getRuntime()?.platform || 'wechat' }; return emit(); },
    beginQuit() { quitting = true; emit(); },
    closeRequested(event) { if (quitting || !closeToTray || !getRuntime()?.isRunning) return; event.preventDefault(); void enter().catch(failure => { error = failure.message; restore(); emit(); }); },
    fail(failure) { error = failure.message || '后台操作未完成。'; restore(); emit(); },
  };
}
