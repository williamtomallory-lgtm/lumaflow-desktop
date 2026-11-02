const dialogs = [], inertBefore = new Map();
const motionKey = 'lumaflow.motion';
export function getMotionPreference() { try { return localStorage.getItem(motionKey) === 'reduced' ? 'reduced' : 'system'; } catch { return 'system'; } }
export function reducedMotion() { return getMotionPreference() === 'reduced' || matchMedia('(prefers-reduced-motion: reduce)').matches; }
export function applyMotionPreference(value = getMotionPreference()) {
  try { localStorage.setItem(motionKey, value === 'reduced' ? 'reduced' : 'system'); } catch {}
  document.documentElement.dataset.lfMotion = reducedMotion() ? 'reduced' : 'standard';
  window.dispatchEvent(new CustomEvent('lf:motion-change'));
}
export function animate(element, frames, duration = 160, fill = 'none') {
  if (!element?.isConnected || reducedMotion()) return Promise.resolve();
  const animation = element.animate(frames, { duration, easing: 'cubic-bezier(.16,1,.3,1)', fill });
  return animation.finished.catch(() => {});
}
const shown = element => element?.isConnected && !element.closest('[hidden]') && element.getClientRects().length > 0;
export const activeDialog = () => [...dialogs].reverse().find(shown) || null;
function syncInert() {
  for (const [element, value] of inertBefore) element.inert = value;
  inertBefore.clear();
  const top = activeDialog(); if (!top) return;
  let branch = top.closest('[data-lf-modal-root]') || top;
  while (branch?.parentElement) {
    for (const sibling of branch.parentElement.children) if (sibling !== branch && !['STYLE', 'SCRIPT', 'LINK'].includes(sibling.tagName)) {
      inertBefore.set(sibling, sibling.inert); sibling.inert = true;
    }
    if (branch.parentElement === document.body) break;
    branch = branch.parentElement;
  }
}
export function attachDialog(element, { busy = () => false, close, initialFocus } = {}) {
  const previous = document.activeElement;
  dialogs.push(element); syncInert();
  const controls = () => [...element.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]')].filter(item => item.tabIndex >= 0 && shown(item) && !item.closest('[inert]'));
  const focusStart = () => (element.querySelector(initialFocus || '[data-lf-autofocus]') || element).focus({ preventScroll: true });
  focusStart();
  const keydown = event => {
    if (activeDialog() !== element || event.defaultPrevented || event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); if (!busy()) void close?.(); }
    if (event.key !== 'Tab') return;
    const targets = controls(), first = targets[0], last = targets.at(-1), current = document.activeElement;
    if (!first) { event.preventDefault(); return; }
    if (event.shiftKey && (current === first || current === element || !element.contains(current))) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && current === last || !element.contains(current)) { event.preventDefault(); first.focus(); }
  };
  const focusin = event => { if (activeDialog() === element && !element.contains(event.target)) focusStart(); };
  document.addEventListener('keydown', keydown, true); document.addEventListener('focusin', focusin);
  return () => {
    dialogs.splice(dialogs.indexOf(element), 1); syncInert();
    document.removeEventListener('keydown', keydown, true); document.removeEventListener('focusin', focusin);
    requestAnimationFrame(() => { const focused = document.activeElement; if (focused !== document.body && focused?.isConnected && !element.contains(focused)) return; if (shown(previous) && !previous.closest('[inert]')) previous.focus({ preventScroll: true }); });
  };
}
export function filterDestinations(items, query) {
  const words = query.normalize('NFKC').toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  return items.filter(item => words.every(word => [item.label, item.description, item.keywords].join(' ').normalize('NFKC').toLocaleLowerCase().includes(word)));
}
