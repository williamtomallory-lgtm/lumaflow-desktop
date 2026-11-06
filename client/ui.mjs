import { animate, attachDialog } from './interaction-core.mjs';

export function createUI(React, api, createPortal = content => content) {
  const h = React.createElement;
  const ModalContext = React.createContext(null);
  const unwrap = result => { if (!result?.status) throw new Error(result?.msg || '本机操作失败'); return result.data; };
  const request = async (route, method = 'GET', body, {requestId} = {}) => unwrap(await api.localWorkspaceRequest({ route, method, ...(body === undefined ? {} : { body }), ...(requestId ? {requestId} : {}) }));
  const upload = async payload => unwrap(await api.localWorkspaceUpload(payload));
  const formatBytes = size => size >= 1048576 ? (size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(size / 1024)) + ' KB';
  const time = value => { const seconds = Math.max(0, Math.floor(value)); return Math.floor(seconds / 60).toString().padStart(2, '0') + ':' + (seconds % 60).toString().padStart(2, '0'); };
  function Icon({ name = 'book', size = 21 }) {
    if(name==='chat') return h('svg',{className:'lf-feature-icon',width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.65,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},h('path',{d:'M21 11a8 8 0 0 1-8 8H7l-4 3v-7a8 8 0 1 1 18-4z'}));
    const paths = { scan:'M8 3H3v5 M16 3h5v5 M3 16v5h5 M21 16v5h-5 M7 8h10v8H7z', background: 'M3 4h18v13H3z M8 21h8 M12 17v4 M8 9l4 4 4-4', book: 'M4 3h12l4 4v14H4z M16 3v5h4 M8 12h8 M8 16h6', video: 'M3 5h12v14H3z M15 10l6-3v10l-6-3', upload: 'M12 16V3 M6 9l6-6 6 6 M4 15v6h16v-6', play: 'M7 4l14 8-14 8z', steps: 'M4 5h2 M10 5h11 M4 12h2 M10 12h11 M4 19h2 M10 19h11', search: 'M20 20l-5-5 M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0', close: 'M5 5l14 14 M5 19L19 5', platforms: 'M4 4h12v10H8l-4 4z M18 9h3v12l-4-4h-5', agent: 'M5 7h14v13H5z M9 12h.01 M15 12h.01 M9 16h6 M12 7V3 M10 3h4', clock: 'M12 4a8 8 0 1 1-8 8 M12 8v5l3 2 M4 4v4h4', archive: 'M4 5h16v4H4z M6 9v11h12V9 M9 13h6', chart: 'M4 3v18h17 M8 16v-5 M13 16V7 M18 16V4', api: 'M8 5H4v14h4 M16 5h4v14h-4 M13 8l-2 8', settings: 'M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0', refresh: 'M20 9a8 8 0 0 0-14-4L3 8 M3 3v5h5 M4 15a8 8 0 0 0 14 4l3-3 M16 16h5v5', download: 'M12 3v13 M7 11l5 5 5-5 M4 17v4h16v-4', send: 'M3 10l18-7-7 18-3-8z M11 13l10-10', alert: 'M12 3l10 18H2z M12 9v5 M12 17h.01' };
    return h('svg', { className: 'lf-feature-icon', width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.65, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: paths[name] || paths.book }));
  }
  const confirmationQueue = [], confirmationListeners = new Set();
  const confirmAction = options => new Promise(resolve => { confirmationQueue.push({ ...(typeof options === 'string' ? { description: options } : options), id: crypto.randomUUID(), resolve }); for (const listener of confirmationListeners) listener(confirmationQueue[0]); });
  function ConfirmationHost() {
    const [request, setRequest] = React.useState(confirmationQueue[0] || null);
    React.useEffect(() => { confirmationListeners.add(setRequest); return () => { confirmationListeners.delete(setRequest); for (const item of confirmationQueue.splice(0)) item.resolve(false); }; }, []);
    const settle = value => { const current = confirmationQueue.shift(); current?.resolve(value); setRequest(confirmationQueue[0] || null); };
    return request ? h(Modal, { key: request.id, title: request.title || '确认操作', onClose: () => settle(false), initialFocus: '[data-lf-cancel]', className: 'lf-confirm-dialog' },
      h('p', { className: 'lf-confirm-copy' }, request.description), h('div', { className: 'lf-modal-actions' }, h(Button, { 'data-lf-cancel': true, dismiss: true, onClick: () => settle(false) }, '取消'), h(Button, { dismiss: true, danger: request.danger !== false, primary: request.danger === false, onClick: () => settle(true) }, request.confirmLabel || '确认继续'))) : null;
  }
  function Button({ children, primary, danger, busy = false, onClick, dismiss = false, disabled, className = '', ...props }) {
    const closeDialog = React.useContext(ModalContext);
    const [pending, setPending] = React.useState(false), [working, setWorking] = React.useState(false), running = React.useRef(false), mounted = React.useRef(true);
    React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
    async function activate(event) {
      if (running.current || busy || disabled) return;
      running.current = true;
      let timer;
      try { const result = dismiss && closeDialog ? closeDialog(() => onClick?.(event)) : onClick?.(event); if (result?.then) { setWorking(true); timer = setTimeout(() => { if (mounted.current) setPending(true); }, 120); await result; } }
      catch (failure) { window.dispatchEvent(new CustomEvent('lf:action-error', { detail: failure.message })); }
      finally { clearTimeout(timer); running.current = false; if (mounted.current) { setPending(false); setWorking(false); } }
    }
    return h('button', { type: 'button', className: 'lf-button ' + (primary ? 'primary ' : danger ? 'danger ' : '') + className, ...props, onClick: onClick ? activate : undefined, disabled: disabled || busy || working, 'aria-busy': busy || working || undefined, 'data-pending': busy || pending || undefined }, h('span', { className: 'lf-button-content' }, children), busy || pending ? h('span', { className: 'lf-button-spinner', 'aria-hidden': true }) : null);
  }
  function Modal({ title, children, onClose, onBeforeClose, wide = false, busy = false, initialFocus, className = '' }) {
    const ref = React.useRef(null), backdrop = React.useRef(null), closing = React.useRef(false), mounted = React.useRef(true);
    const latest = React.useRef({ onClose, onBeforeClose, busy }); latest.current = { onClose, onBeforeClose, busy };
    const parts = React.Children.toArray(children), footer = parts.at(-1)?.props?.className === 'lf-modal-actions' ? parts.pop() : null;
    async function dismiss(afterClose) {
      if (closing.current || latest.current.busy) return;
      closing.current = true;
      try {
        if (latest.current.onBeforeClose && !await latest.current.onBeforeClose()) return;
        await Promise.all([animate(backdrop.current, [{ opacity: 1 }, { opacity: 0 }], 110, 'forwards'), animate(ref.current, [{ transform: 'translateY(0) scale(1)' }, { transform: 'translateY(6px) scale(.985)' }], 110, 'forwards')]);
        if (mounted.current) await (typeof afterClose === 'function' ? afterClose() : latest.current.onClose());
      } catch (failure) { backdrop.current?.getAnimations({ subtree: true }).forEach(animation => animation.cancel()); throw failure;
      } finally { closing.current = false; }
    }
    React.useEffect(() => { mounted.current = true; const detach = attachDialog(ref.current, { close: dismiss, busy: () => latest.current.busy || closing.current, initialFocus }); return () => { mounted.current = false; detach(); }; }, []);
    return createPortal(h(ModalContext.Provider, { value: dismiss }, h('div', { ref: backdrop, className: 'lf-modal-backdrop', 'data-lf-modal-root': true, 'data-luma-teaching-ui': true },
      h('section', { className: 'lf-modal ' + (wide ? 'wide ' : '') + className, ref, tabIndex: -1, role: 'dialog', 'aria-modal': true, 'aria-label': title, 'aria-busy': busy || undefined },
        h('header', { className: 'lf-modal-header' }, h('h2', null, title), h(Button, { onClick: dismiss, disabled: busy, 'aria-label': '关闭' + title }, h(Icon, { name: 'close', size: 17 }))),
        h('div', { className: 'lf-modal-body' }, parts), footer ? h('footer', { className: 'lf-modal-footer' }, footer) : null))), document.body);
  }
  function SkeletonRows({ label = '正在读取内容…', rows = 3 }) {
    return h('div', { className: 'lf-skeleton', role: 'status', 'aria-label': label, 'aria-busy': true }, h('span', { className: 'lf-sr-only' }, label), Array.from({ length: rows }, (_, index) => h('div', { className: 'lf-skeleton-row', key: index, 'aria-hidden': true }, h('i'), h('div', null, h('span'), h('span')))));
  }
  function AgentSelect({ agents, value, onChange, disabled }) {
    const unique = [...new Map((agents || []).map(agent => [agent.id, agent])).values()];
    return h('label', { className: 'lf-agent-select' }, h('span', null, '关联 Agent'), h('select', { value, onChange: event => onChange(Number(event.target.value)), disabled, 'aria-label': '关联 Agent' }, unique.map(agent => h('option', { key: agent.id, value: agent.id }, agent.name))));
  }
  function TabList({ items, value, onChange, label, idPrefix }) {
    const ref = React.useRef(null), marker = React.useRef(null);
    React.useLayoutEffect(() => {
      const nav = ref.current, indicator = marker.current;
      const update = () => {
        const selected = nav.querySelector('[aria-selected="true"]');
        if (!selected) return;
        indicator.style.width = selected.offsetWidth + 'px';
        indicator.style.transform = 'translateX(' + selected.offsetLeft + 'px)';
        indicator.style.opacity = '1';
      };
      update(); const observer = new ResizeObserver(update); observer.observe(nav);
      return () => observer.disconnect();
    }, [value]);
    function keyboard(event) {
      if (event.isComposing || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      const current = items.findIndex(([key]) => key === value);
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (current + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length;
      event.preventDefault(); onChange(items[index][0]);
      ref.current.querySelectorAll('[role="tab"]')[index].focus({ preventScroll: true });
    }
    return h('nav', { ref, className: 'lf-console-tabs lf-moving-tabs', role: 'tablist', 'aria-label': label, onKeyDown: keyboard },
      h('i', { ref: marker, className: 'lf-tab-indicator', 'aria-hidden': true }),
      items.map(([key, text]) => h('button', { key, type: 'button', role: 'tab', id: idPrefix + '-tab-' + key, 'aria-controls': idPrefix + '-panel-' + key, 'aria-selected': value === key, tabIndex: value === key ? 0 : -1, onClick: () => onChange(key) }, text)));
  }
  function useLegacyDialogA11y(selector, title, onCancel) {
    const latest = React.useRef(onCancel), working = React.useRef(false); latest.current = onCancel;
    React.useEffect(() => {
      const dialog = document.querySelector(selector); if (!dialog) return;
      dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true'); dialog.setAttribute('aria-label', title); dialog.tabIndex = -1;
      return attachDialog(dialog, { busy: () => working.current, close: async () => {
        const calendar = dialog.querySelector('.task-date-time-panel');
        if (calendar?.getClientRects().length) { const trigger = dialog.querySelector('.task-date-time-trigger'); trigger?.click(); trigger?.focus({ preventScroll: true }); return; }
        if (working.current) return; working.current = true; try { await latest.current(); } finally { working.current = false; }
      } });
    }, []);
  }
  return { React, h, api, request, upload, unwrap, formatBytes, time, Icon, Button, Modal, AgentSelect, TabList, SkeletonRows, useLegacyDialogA11y, confirmAction, ConfirmationHost };
}
