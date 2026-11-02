export function createUI(React, api) {
  const h = React.createElement;
  const unwrap = result => { if (!result?.status) throw new Error(result?.msg || '本机操作失败'); return result.data; };
  const request = async (route, method = 'GET', body) => unwrap(await api.localWorkspaceRequest({ route, method, ...(body === undefined ? {} : { body }) }));
  const upload = async payload => unwrap(await api.localWorkspaceUpload(payload));
  const formatBytes = size => size >= 1048576 ? (size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(size / 1024)) + ' KB';
  const time = value => { const seconds = Math.max(0, Math.floor(value)); return Math.floor(seconds / 60).toString().padStart(2, '0') + ':' + (seconds % 60).toString().padStart(2, '0'); };
  function Icon({ name = 'book', size = 21 }) {
    if(name==='chat') return h('svg',{className:'lf-feature-icon',width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.65,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},h('path',{d:'M21 11a8 8 0 0 1-8 8H7l-4 3v-7a8 8 0 1 1 18-4z'}));
    const paths = { book: 'M4 3h12l4 4v14H4z M16 3v5h4 M8 12h8 M8 16h6', video: 'M3 5h12v14H3z M15 10l6-3v10l-6-3', upload: 'M12 16V3 M6 9l6-6 6 6 M4 15v6h16v-6', play: 'M7 4l14 8-14 8z', steps: 'M4 5h2 M10 5h11 M4 12h2 M10 12h11 M4 19h2 M10 19h11', search: 'M20 20l-5-5 M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0', close: 'M5 5l14 14 M5 19L19 5', platforms: 'M4 4h12v10H8l-4 4z M18 9h3v12l-4-4h-5', agent: 'M5 7h14v13H5z M9 12h.01 M15 12h.01 M9 16h6 M12 7V3 M10 3h4', clock: 'M12 4a8 8 0 1 1-8 8 M12 8v5l3 2 M4 4v4h4', archive: 'M4 5h16v4H4z M6 9v11h12V9 M9 13h6', chart: 'M4 3v18h17 M8 16v-5 M13 16V7 M18 16V4', api: 'M8 5H4v14h4 M16 5h4v14h-4 M13 8l-2 8', settings: 'M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0', refresh: 'M20 9a8 8 0 0 0-14-4L3 8 M3 3v5h5 M4 15a8 8 0 0 0 14 4l3-3 M16 16h5v5', download: 'M12 3v13 M7 11l5 5 5-5 M4 17v4h16v-4', send: 'M3 10l18-7-7 18-3-8z M11 13l10-10', alert: 'M12 3l10 18H2z M12 9v5 M12 17h.01' };
    return h('svg', { className: 'lf-feature-icon', width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.65, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: paths[name] || paths.book }));
  }
  function Button({ children, primary, danger, className = '', ...props }) { return h('button', { type: 'button', className: 'lf-button ' + (primary ? 'primary ' : danger ? 'danger ' : '') + className, ...props }, children); }
  function Modal({ title, children, onClose, wide = false, busy = false }) {
    const ref = React.useRef(null);
    const latest = React.useRef({ onClose, busy }); latest.current = { onClose, busy };
    React.useEffect(() => {
      const previous = document.activeElement;
      ref.current?.focus();
      const key = event => {
        if (event.key === 'Escape' && !latest.current.busy) { event.stopPropagation(); latest.current.onClose(); }
        if (event.key === 'Tab') {
          const controls = [...ref.current.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]')];
          if (!controls.length) { event.preventDefault(); return; }
          const first = controls[0], last = controls.at(-1);
          if (event.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { event.preventDefault(); last.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        }
      };
      document.addEventListener('keydown', key, true);
      return () => { document.removeEventListener('keydown', key, true); previous?.focus?.(); };
    }, []);
    return h('div', { className: 'lf-modal-backdrop', 'data-luma-teaching-ui': true, onMouseDown: event => { if (event.target === event.currentTarget && !busy) onClose(); } },
      h('section', { className: 'lf-modal ' + (wide ? 'wide' : ''), ref, tabIndex: -1, role: 'dialog', 'aria-modal': true, 'aria-label': title },
        h('header', { className: 'lf-modal-header' }, h('h2', null, title), h(Button, { onClick: onClose, disabled: busy, 'aria-label': '关闭' + title }, h(Icon, { name: 'close', size: 17 }))),
        h('div', { className: 'lf-modal-body' }, children)));
  }
  function AgentSelect({ agents, value, onChange, disabled }) {
    const unique = [...new Map((agents || []).map(agent => [agent.id, agent])).values()];
    return h('label', { className: 'lf-agent-select' }, h('span', null, '关联 Agent'), h('select', { value, onChange: event => onChange(Number(event.target.value)), disabled, 'aria-label': '关联 Agent' }, unique.map(agent => h('option', { key: agent.id, value: agent.id }, agent.name))));
  }
  function useLegacyDialogA11y(selector, title, onCancel) {
    const latest = React.useRef(onCancel); latest.current = onCancel;
    React.useEffect(() => {
      const dialog = document.querySelector(selector); if (!dialog) return;
      const previous = document.activeElement;
      dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true'); dialog.setAttribute('aria-label', title); dialog.tabIndex = -1;
      const controls = () => [...dialog.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],[tabindex="0"]')].filter(element => element.getClientRects().length);
      const keydown = event => {
        if (event.defaultPrevented || event.target.closest('[role="dialog"]') !== dialog) return;
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); void latest.current(); }
        if (event.key !== 'Tab') return;
        const targets = controls(), first = targets[0], last = targets.at(-1);
        if (!first) { event.preventDefault(); return; }
        if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      };
      dialog.addEventListener('keydown', keydown); dialog.focus({ preventScroll: true });
      return () => { dialog.removeEventListener('keydown', keydown); if (previous?.isConnected) previous.focus({ preventScroll: true }); };
    }, []);
  }
  return { React, h, api, request, upload, unwrap, formatBytes, time, Icon, Button, Modal, AgentSelect, useLegacyDialogA11y };
}
