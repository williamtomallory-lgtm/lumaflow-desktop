(() => {
  const $ = id => document.getElementById(id);
  let confirming = false;
  const reduce = () => document.documentElement.dataset.lfMotion === 'reduced' || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const move = async (element, frames, duration = 110) => { if (!reduce()) await element.animate(frames, { duration, easing: 'cubic-bezier(.16,1,.3,1)' }).finished.catch(() => {}); };
  async function confirmAction({ title = '确认操作', description, confirmLabel = '确认继续' }) {
    if (confirming) return false; confirming = true;
    const previous = document.activeElement, dialog = document.createElement('dialog'); dialog.className = 'lf-native-confirm'; dialog.setAttribute('aria-label', title);
    const heading = document.createElement('h2'), copy = document.createElement('p'), actions = document.createElement('div'); actions.className = 'actions'; heading.textContent = title; copy.textContent = description;
    const cancel = document.createElement('button'), accept = document.createElement('button'); cancel.type = accept.type = 'button'; cancel.className = 'secondary'; accept.className = 'danger'; cancel.textContent = '取消'; accept.textContent = confirmLabel;
    actions.append(cancel, accept); dialog.append(heading, copy, actions); document.body.append(dialog); dialog.showModal(); cancel.focus();
    return new Promise(resolve => {
      let closing = false;
      async function finish(value) { if (closing) return; closing = true; cancel.disabled = accept.disabled = true; await move(dialog, [{ opacity: 1, transform: 'translateY(0)' }, { opacity: 0, transform: 'translateY(6px)' }]); dialog.close(); dialog.remove(); confirming = false; if (previous?.isConnected) previous.focus({ preventScroll: true }); resolve(value); }
      cancel.onclick = () => void finish(false); accept.onclick = () => void finish(true); dialog.addEventListener('cancel', event => { event.preventDefault(); void finish(false); });
    });
  }
  function validate({ focus = false } = {}) {
    let first;
    for (const id of ['name', 'base', 'model']) {
      const input = $(id); if (!input) continue;
      let error = !input.value.trim() ? ({ name: '请填写连接名称。', base: '请填写 API 基础地址。', model: '请填写服务商提供的模型名称。' }[id]) : '';
      if (id === 'base' && !error) { try { if (!['http:', 'https:'].includes(new URL(input.value.trim()).protocol)) error = '请填写以 https:// 或 http:// 开头的完整地址。'; } catch { error = '请填写有效的 API 基础地址。'; } }
      let message = $(id + '-error');
      if (!message) { message = document.createElement('span'); message.id = id + '-error'; message.className = 'lf-field-error'; input.after(message); input.setAttribute('aria-describedby', [input.getAttribute('aria-describedby'), message.id].filter(Boolean).join(' ')); }
      message.textContent = error; message.hidden = !error; input.setAttribute('aria-invalid', String(Boolean(error))); if (error && !first) first = input;
    }
    if (focus && first) first.focus({ preventScroll: true });
    return !first;
  }
  function clearValidation() { for (const id of ['name', 'base', 'model']) { $(id)?.removeAttribute('aria-invalid'); const message = $(id + '-error'); if (message) message.hidden = true; } }
  const setDirty = value => { const bar = $('dirty-bar'); if (bar) bar.hidden = !value; };
  function busy(value) {
    for (const input of document.querySelectorAll('#custom input,#custom select')) input.disabled = value;
    for (const button of document.querySelectorAll('button:not(.tab)')) { button.setAttribute('aria-busy', String(value && button === document.activeElement)); }
  }
  function install() {
    const tabs = [...document.querySelectorAll('[role="tab"]')];
    tabs.forEach(tab => tab.addEventListener('keydown', event => { if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return; event.preventDefault(); const index = tabs.indexOf(tab), next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length; tabs[next].click(); tabs[next].focus(); }));
    for (const id of ['name', 'base', 'model']) $(id)?.addEventListener('input', () => { if ($(id).hasAttribute('aria-invalid')) validate(); });
    document.addEventListener('keydown', event => {
      if (event.isComposing || confirming) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && parent !== window) { event.preventDefault(); parent.postMessage({ type: 'lf:shortcut', command: 'palette' }, '*'); }
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !$('custom').hidden && !$('save').disabled) { event.preventDefault(); $('form').requestSubmit(); }
    });
    const systemMotion = () => { if (parent === window) document.documentElement.dataset.lfMotion = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduced' : 'standard'; }; systemMotion();
    const announceReady = () => { if (parent !== window) { try { parent.postMessage({ type: 'lf:model-settings-ready' }, '*'); } catch {} } };
    window.addEventListener('message', event => {
      if (event.source !== parent) return;
      if (event.data?.type === 'lf:model-settings-ping') announceReady();
      if (['null', 'file://', location.origin].includes(event.origin) && event.data?.type === 'lf:motion') document.documentElement.dataset.lfMotion = event.data.reduced ? 'reduced' : 'standard';
    });
    matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', systemMotion);
    announceReady();
  }
  window.LumaSettings = { confirm: confirmAction, validate, clearValidation, setDirty, busy, install };
})();
