export function createBackgroundComponents(ui) {
  const { React, h, api, Icon, Button, Modal } = ui;
  let snapshot = null, unsubscribe, started = false;
  const listeners = new Set();
  const receive = next => { if (snapshot && Number(next.revision || 0) < Number(snapshot.revision || 0)) return; snapshot = next; for (const listener of listeners) listener(next); };
  function useBackground() {
    const [state, setState] = React.useState(snapshot), [error, setError] = React.useState('');
    React.useEffect(() => {
      listeners.add(setState);
      if (!started) { started = true; unsubscribe = api.onBackgroundState(receive); api.localBackgroundGet().then(receive).catch(failure => setError(failure.message)); }
      return () => { listeners.delete(setState); if (!listeners.size) { unsubscribe?.(); started = false; } };
    }, []);
    return { state, error };
  }
  function BackgroundDialog({ state, onClose }) {
    const [closeToTray, setCloseToTray] = React.useState(state.closeToTray), [error, setError] = React.useState('');
    async function enter() { setError(''); try { receive(await api.localBackgroundEnter({ closeToTray })); onClose(); } catch (failure) { setError(failure.message); } }
    return h(Modal, { title: '后台托管', onClose, className: 'lf-background-dialog' },
      h('div', { className: 'lf-background-intro' }, h('span', { className: 'lf-icon-tile' }, h(Icon, { name: 'background', size: 24 })), h('div', null, h('h3', null, '收起窗口，继续接待'), h('p', null, '仅收起 LumaFlow。消息处理和会话分类会继续，点击系统托盘图标即可返回。'))),
      h('div', { className: 'lf-background-summary' }, h('span', null, '当前接待'), h('strong', null, state.platformName + ' · ' + state.statusLabel), h('span', null, '回复方式'), h('strong', null, state.mode === 'agent' ? 'Agent 接管' : '人工辅助')),
      state.mode !== 'agent' ? h('p', { className: 'lf-notice' }, '人工辅助模式下，待确认回复仍需返回窗口确认；托盘会提示处理。') : null,
      h('label', { className: 'lf-background-option' }, h('input', { type: 'checkbox', checked: closeToTray, onChange: event => setCloseToTray(event.target.checked) }), '托管期间关闭窗口时，也收起到系统托盘'),
      h('p', { className: 'lf-footnote' }, '微信需保持打开且可读取，电脑需保持唤醒。锁屏、睡眠或关闭微信会影响桌面接待。'),
      error ? h('p', { className: 'lf-error', role: 'alert' }, error) : null,
      h('div', { className: 'lf-modal-actions' }, h(Button, { dismiss: true, onClick: onClose }, '暂不收起'), h(Button, { primary: true, onClick: enter, disabled: !state.canHide }, '收起到托盘')));
  }
  function BackgroundTrigger() {
    const { state, error } = useBackground(), [open, setOpen] = React.useState(false);
    return h(React.Fragment, null, h(Button, { className: 'lf-background-trigger', 'aria-label': '后台托管', disabled: !state?.canHide, title: error || state?.blockedReason || '收起 LumaFlow，托管继续运行', onClick: () => setOpen(true) }, h(Icon, { name: 'background', size: 17 }), h('span', null, '后台托管')),
      open && state ? h(BackgroundDialog, { state, onClose: () => setOpen(false) }) : null);
  }
  function BackgroundSettings() {
    const { state, error: readError } = useBackground(), [error, setError] = React.useState(''), [busy, setBusy] = React.useState(false), [open, setOpen] = React.useState(false);
    async function change(value) { setBusy(true); setError(''); try { receive(await api.localBackgroundPreferences({ closeToTray: value })); } catch (failure) { setError(failure.message); } finally { setBusy(false); } }
    return h('article', { className: 'desktop-card lf-settings-card' }, h('div', { className: 'lf-settings-card-heading' }, h('h3', null, '后台托管'), h('span', null, state?.hidden ? '已收起到系统托盘' : '收起窗口后继续运行')),
      h('div', { className: 'lf-background-settings-row' }, h('div', null, h('strong', null, state?.statusLabel || '正在读取状态…'), h('p', { className: 'lf-settings-note' }, '点击托盘图标返回；也可从托盘停止托管或退出。')), h(Button, { primary: true, disabled: !state?.canHide, onClick: () => setOpen(true) }, '收起到后台')),
      h('label', { className: 'lf-background-option' }, h('input', { type: 'checkbox', checked: state?.closeToTray || false, disabled: !state || busy, onChange: event => void change(event.target.checked) }), '托管期间关闭窗口时，收起到系统托盘'),
      h('p', { className: 'lf-settings-note' }, '微信保持打开、电脑保持唤醒。消息按会话归类，人工辅助模式的回复仍需确认。'),
      error || readError || state?.error ? h('p', { className: 'lf-error', role: 'alert' }, error || readError || state.error) : null,
      open && state ? h(BackgroundDialog, { state, onClose: () => setOpen(false) }) : null);
  }
  return { BackgroundTrigger, BackgroundSettings, useBackground };
}
