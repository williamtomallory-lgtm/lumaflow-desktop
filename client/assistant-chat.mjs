import { createProductCatalog } from './product-catalog.mjs';
import { createProductImages } from './knowledge-panel.mjs';
import { createChatComposer } from './chat-composer.mjs';
import { chatGlyph, elapsed, renderAnswer, webSources } from './chat-message.mjs';
import { createChatToolDialog } from './chat-tools.mjs';
import { createSalesOrderDialog, createOrderHistory } from './sales-order.mjs';
const chats = '/local/chats';
const webModeLabels = { search: '网页搜索', research: '网页搜索 · 深度调研' };
const webProgress = { preparing: '正在准备问题', waiting: '正在连接研究服务', searching: '正在搜索网页', researching: '正在查找并核对来源', writing: '正在整理结果' };
const library = chats + '/library';
const accepted = 'docx xlsx pptx pdf rtf txt md markdown csv tsv json jsonl ndjson xml yaml yml ini log tex rst svg sql py js mjs ts jsx tsx css html htm sh ps1 bat cmd c cpp h java go rs rb php toml cfg conf srt vtt png jpg jpeg webp gif'.split(' ');
const maxAttachments = 40;
function dataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('无法读取 ' + file.name));
    reader.readAsDataURL(file);
  });
}
async function thumbnail(file) {
  if (!/\.(png|jpe?g|webp|gif)$/i.test(file.name)) return '';
  try {
    const bitmap = await createImageBitmap(file, { resizeWidth: 80, resizeQuality: 'medium' });
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const scale = Math.min(64 / bitmap.width, 64 / bitmap.height);
    const w = bitmap.width * scale, h = bitmap.height * scale;
    canvas.getContext('2d').drawImage(bitmap, (64-w)/2, (64-h)/2, w, h);
    bitmap.close();
    return canvas.toDataURL('image/png');
  } catch { return ''; }
}

const timeLabel = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });

const specKey = text => String(text ?? '').normalize('NFKC').trim().toLowerCase();
const priceLabel = quote => '¥' + quote.price.toLocaleString('zh-CN', { maximumFractionDigits: 2 });

export function configurationChoices(details) {
  const axes = (details.options || []).filter(a => a.name && a.values?.length)
    .map(a => ({ name: a.name, values: [...new Set(a.values.map(String))] }));
  const quotes = (details.quotes || []).filter(q => Number.isFinite(q.price));
  const declared = axes.length > 0;
  const parsed = quotes.map(quote => {
    const spec = String(quote.spec || '').trim();
    if (!spec) return [];
    const literal = axes.filter(axis => axis.values.some(v => specKey(v) === specKey(spec)));
    if (literal.length === 1) return [[literal[0].name, spec]];
    const pairs = spec.split(/[,，;；]\s*(?=[^,，;；:：]+[:：])/u).map(part => part.match(/^\s*([^:：]+?)\s*[:：]\s*(.+?)\s*$/su));
    if (pairs.every(Boolean)) return pairs.map(([, name, value]) => [name, value]);
    if (!declared || axes.length === 1 && !/[:：]/u.test(spec)) return [[axes[0]?.name || '规格', spec]];
    return [];
  });
  if (!declared) {
    for (const [name] of parsed.flat()) {
      if (!axes.some(a => specKey(a.name) === specKey(name))) axes.push({ name, values: [] });
    }
  }
  const records = [];
  for (const [i, pairs] of parsed.entries()) {
    const values = axes.map(axis => {
      const matches = pairs.filter(([name]) => specKey(name) === specKey(axis.name));
      return matches.length === 1 ? matches[0][1] : null;
    });
    if (pairs.length !== axes.length || values.includes(null)) continue;
    const choices = values.map((value, index) => {
      const axis = axes[index];
      const existing = axis.values.find(v => specKey(v) === specKey(value));
      if (existing !== undefined) return existing;
      axis.values.push(value);
      return value;
    });
    records.push({ choices, quote: quotes[i] });
  }
  return { axes, records, initial: records[0]?.choices || axes.map(axis => axis.values[0]) };
}

export function createAssistantChat(ui) {
  const { React, h, request, Icon, api, Modal, confirmAction, formatBytes } = ui;
  const ProductImages = createProductImages(ui);
  const ChatComposer = createChatComposer({ React, h, request, Icon, api });
  const ChatToolDialog = createChatToolDialog({ React, h, request, Modal });
  const OrderHistory = createOrderHistory(ui);
  const SalesOrderDialog = createSalesOrderDialog({ React, h, request, Modal, confirmAction });
  const { useState, useRef, useEffect, useLayoutEffect } = React;
  const button = (label, action, props = {}) => h('button', { type: 'button', onClick: action, ...props }, label);
  const icon = name => h(Icon, { name, size: 17 });
  const glyph = name => chatGlyph(h, name);
  const iconButton = (name, label, action, props) => button(glyph(name), action, { className: 'lc-icon', title: label, 'aria-label': label, ...props });

  function ConfigurationPrice({ details, product, order, compact = false }) {
    const { axes, records, initial } = React.useMemo(() => configurationChoices(details), [details]);
    const [picked, setPicked] = useState(null);
    const [quantities, setQuantities] = useState({});
    const selected = picked || initial;
    const matches = records.filter(record => record.choices.every((v, i) => selected[i] === v))
      .map(record => record.quote).sort((a, b) => Number(!!a.historical) - Number(!!b.historical)
        || String(b.date || '').localeCompare(String(a.date || '')));
    const latest = matches[0];
    const current = matches.filter(q => q.date === latest.date && !!q.historical === !!latest.historical)
      .filter((q, i, list) => list.findIndex(other => other.code === q.code && other.price === q.price && other.unit === q.unit) === i);
    const quote = current.length === 1 ? current[0] : null;
    const imageRoute = (product.images.find(image => image.role === 'gallery') || product.images[0]).route;
    const key = JSON.stringify([quote?.code || product.code || product.model || imageRoute, selected]);
    const orderLine = order?.items.find(item => item.key === key);
    const quantity = quantities[key] ?? '1';
    const [customKey, setCustomKey] = useState(null);
    const custom = customKey === key || !quantity || Number(quantity) > 10;
    const sales = (details.sales || []).filter(sale => sale.choices.length === selected.length &&
      sale.choices.every((value, i) => value === selected[i]));
    const useSale = sales.length > 0 && (!quote || quote.historical);
    const validQuantity = /^\d{1,5}$/.test(quantity) && Number(quantity) > 0;
    function purchase(direct) {
      const ownParameters = quote && quote.code === product.code && !quote.historical ? details.parameters || [] : [];
      const parameter = pattern => ownParameters.find(field => pattern.test(field.name))?.value || '';
      const colorAxis = axes.findIndex(axis => /^(?:灯体)?颜色$/u.test(axis.name));
      const spec = axes.flatMap((axis, i) => i === colorAxis || !selected[i] ? [] : [axis.name + '：' + selected[i]]).join(' / ');
      const item = {
        key, imageRoute,
        name: product.name?.replace(product.model || '', '').trim(), model: product.model || product.code,
        code: quote?.code || '', photoIsReference: !quote?.code || quote.code !== product.code,
        spec, color: selected[colorAxis] || parameter(/^颜色$/u),
        material: parameter(/^材质$/u), light: parameter(/^(?:光源|光源类型)$/u),
        power: parameter(/^功率(?:$|[（(])/u), unit: quote?.unit || '',
        price: quote && !quote.historical ? String(Math.round(quote.price * 100) / 100) : '',
        quantity, location: '', note: '', sales,
      };
      if (direct) order.buy(item); else order.add(item);
    }
    const renderQuote = (q, i) => h('div', { key: i, className: 'lc-picked-price' },
      h('span', null, q.historical ? '历史记录价' : '目录展示价'),
      h('b', null, priceLabel(q), q.unit ? h('small', null, ' / ' + q.unit) : null),
      h('small', null, [q.code, q.date].filter(Boolean).join(' · ')));
    const choose = (index, value) => setPicked(selected.map((v, j) => j === index ? value : v));
    return h('div', { className: 'lc-config' },
      compact ? h('div', { className: 'lc-catalog-axes' }, axes.map((axis, i) =>
        h('label', { key: axis.name }, axis.name, h('select', { 'aria-label': axis.name, value: selected[i], onChange: e => choose(i, e.target.value) },
          axis.values.map(value => h('option', { key: value, value }, value)))))) : axes.map((axis, i) => h('fieldset', { key: axis.name }, h('legend', null, axis.name),
        h('div', { className: 'lc-config-choices' }, axis.values.map(value => button(value,
          () => choose(i, value),
          { key: value, 'aria-pressed': selected[i] === value }))))),
      h('div', { className: 'lc-config-result', 'aria-live': 'polite', 'aria-atomic': true },
        useSale ? h('div', { className: 'lc-picked-price' },
          h('span', null, '历史成交价'), h('b', null, priceLabel(sales[0])),
          h('small', null, [sales[0].date, '订单第 ' + sales[0].row + ' 行', '开单时确认'].filter(Boolean).join(' · ')))
          : current.length ? current.map(renderQuote) : h('div', { className: 'lc-unpriced' },
            h('b', null, '待核价'), h('small', null, '尚无此配置的可用报价'))),
      !useSale && sales.length ? h('small', { className: 'lc-sale-note' }, '历史成交价 ' + priceLabel(sales[0]) +
        (sales[0].date ? ' · ' + sales[0].date : '')) : null,
      order ? h('div', { className: 'lc-buy-box' },
        h('label', null, '数量', h('select', { 'aria-label': '选购数量', value: custom ? 'custom' : quantity,
          onChange: e => {
            const value = e.target.value;
            setCustomKey(value === 'custom' ? key : null);
            if (value !== 'custom') setQuantities(prev => ({ ...prev, [key]: value }));
          } }, Array.from({length:10}, (_,i) => h('option', {key:i+1, value:String(i+1)}, i+1)),
          h('option', { value:'custom' }, '自定义'))),
        custom ? h('input', { type:'text', inputMode:'numeric', maxLength:5, 'aria-label':'自定义数量', value:quantity,
          onChange:e => { const value=e.target.value; if (/^\d{0,5}$/.test(value)) setQuantities(prev=>({...prev,[key]:value})); } }) : null,
        button('加入购物车', () => purchase(false), { className:'lc-add-cart', disabled:!validQuantity }),
        button('立即开单', () => purchase(true), { className:'lc-buy-now', disabled:!validQuantity }),
        orderLine ? h('small', { role:'status' }, '购物车内已有 ' + orderLine.quantity + ' 件') : null) : null,
      !compact && details.quotes?.length > current.length ? h('details', { className: 'lc-product-params' },
        h('summary', null, '查看报价记录'), details.quotes.map((q, i) => h('div', { className: 'lc-price-row', key: i },
          h('div', null, q.spec || '规格未记录', h('small', null, [q.historical ? '历史记录' : '', q.code, q.date].filter(Boolean).join(' · '))),
          h('strong', null, priceLabel(q), q.unit ? ' / ' + q.unit : '')))) : null);
  }

  function ChatProductGallery({ product, order }) {
    const [role, setRole] = useState('');
    const [oldDetails, setOldDetails] = useState(null);
    const [detailError, setDetailError] = useState(''), [retry, setRetry] = useState(0);
    const labels = { gallery: '商品图', detail: '详情图', historical: '历史截图', specification: '规格图' };
    const firstRoute = product.images[0].route;
    useEffect(() => {
      let active = true;
      if (!product.details) request(firstRoute.replace(/images\/\d+$/, 'details')).then(data => {
        if (active) setOldDetails(data);
      }).catch(error => { if (active) setDetailError(error.message); });
      return () => { active = false; };
    }, [firstRoute, product.details, retry]);
    const details = product.details || oldDetails;
    const groups = [...new Set(product.images.map(image => image.role))];
    const selected = role ? product.images.filter(image => image.role === role) : product.images;
    const reasons = [...new Set([...(product.reasons || []), details?.style, details?.category].filter(Boolean))];
    const name = product.name?.replace(product.model || '', '').trim() || product.model || product.code;
    return h('section', { className: 'lc-product-card', 'aria-label': product.model || product.code },
      h('div', { className: 'lc-product-visual' },
        h(ProductImages, { key: role, images: selected, productName: product.model || product.name }),
        groups.length > 1 ? h('div', { className: 'lc-photo-types', 'aria-label': '图片分类' },
          ['', ...groups].map(value => button(value ? labels[value] || '其他' : '全部', () => setRole(value), {
            key: value, 'aria-pressed': value === role }))) : null),
      h('div', { className: 'lc-product-facts' },
        h('h3', null, name), h('div', { className: 'lc-product-id' }, product.model || product.code),
        reasons.length ? h('div', { className: 'lc-product-traits' }, reasons.map(tag => h('span', { key: tag }, tag))) : null,
        details ? h(React.Fragment, null,
          h(ConfigurationPrice, { key: firstRoute, details, product, order }),
          details.parameters?.length ? h('details', { className: 'lc-product-params' },
            h('summary', null, '商品参数'),
            h('dl', null, details.parameters.map((field, i) => h(React.Fragment, { key: i },
              h('dt', null, field.name), h('dd', null, field.value))))) : null)
          : h('p', { role: 'status' }, detailError || '正在读取商品配置…', detailError ? button('重试', () => { setDetailError(''); setRetry(n => n + 1); }) : null)));
  }

  const ProductCatalog = createProductCatalog(ui, ChatProductGallery, ConfigurationPrice);

  function Activity({ job, link }) {
    const [now, setNow] = useState(Date.now());
    const [onScreen, setOnScreen] = useState(true);
    const indicator = useRef(null);
    useEffect(() => {
      const observer = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting));
      observer.observe(indicator.current);
      return () => observer.disconnect();
    }, []);
    useEffect(() => {
      const tick = () => { if (!document.hidden) setNow(Date.now()); };
      tick();
      const timer = setInterval(tick, 1000);
      return () => clearInterval(timer);
    }, [job.startedAt]);
    const web = job.mode === 'search' || job.mode === 'research';
    const deepSearch = job.mode === 'research' && ['searching', 'researching'].includes(job.phase);
    const label = job.mixed && job.phase === 'synthesizing' ? '正在对照知识库和网页来源'
      : job.mixed && web ? '正在查阅知识库和' + (deepSearch ? '核对网页来源' : '搜索网页')
      : deepSearch ? '深度调研 · 正在查找并核对来源'
      : web ? webProgress[job.phase] || webProgress.waiting
      : ({ writing: '正在生成回复', waiting: '正在思考', document: '正在处理文档', code: '正在检查代码',
        daily: '正在查询实时资料', sandbox: '正在虚拟环境运行代码' })[job.phase] || '正在准备上下文';
    return h('div', { className: 'lc-activity', ref: indicator, 'data-visible': onScreen },
      h('div', { className: 'lc-activity-line', 'data-phase': job.phase },
        h('span', { className: 'lc-orbit', 'aria-hidden': true }, h('i'), h('i'), h('i')),
        h('strong', { role: 'status' }, label),
        h('time', { 'aria-label': '已用时 ' + elapsed(now - job.startedAt) }, elapsed(now - job.startedAt))),
      job.text ? h('div', { className: 'lc-answer lc-live lf-markdown' }, renderAnswer(h, job.text, { link, allowedLinks: web ? new Set() : undefined })) : null);
  }

  function Completion({ message }) {
    const timing = message.generation;
    if (!timing) return null;
    return h('details', { className: 'lc-completion' },
      h('summary', null, icon('clock'), (message.knowledgeSources ? '知识库 + ' : '') +
        (webModeLabels[message.mode] ? webModeLabels[message.mode] + ' · ' : '') + '用时 ' + elapsed(timing.totalMs), glyph('right')),
      h('dl', null,
        h('div', null, h('dt', null, '准备上下文'), h('dd', null, elapsed(timing.preparationMs))),
        message.model ? h('div', null, h('dt', null, '模型响应'), h('dd', null, elapsed(timing.totalMs - timing.preparationMs))) : null,
        timing.firstTextMs != null ? h('div', null, h('dt', null, '等待首段回复'), h('dd', null, elapsed(timing.firstTextMs))) : null,
        message.model ? h('div', null, h('dt', null, '模型'), h('dd', null, message.model)) : null));
  }

  function ConversationMenu({ row, busy, actions, isActive }) {
    const menu = useRef(null), trigger = useRef(null);
    const [open, setOpen] = useState(false);
    useEffect(() => {
      if (!isActive || busy) menu.current?.hidePopover();
    }, [isActive, busy]);
    function show() {
      const panel = menu.current;
      if (panel.matches(':popover-open')) { panel.hidePopover(); return; }
      const anchor = trigger.current.getBoundingClientRect();
      panel.showPopover();
      const width = panel.offsetWidth, height = panel.offsetHeight;
      panel.style.left = Math.max(8, Math.min(anchor.right - width, innerWidth - width - 8)) + 'px';
      panel.style.top = Math.max(8, anchor.bottom + height + 8 < innerHeight ? anchor.bottom + 3 : anchor.top - height - 3) + 'px';
      panel.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
    }
    return h('div', { className: 'lc-options' },
      iconButton('more', row.title + '的对话操作', show, { ref: trigger, 'aria-haspopup': 'menu', 'aria-expanded': open, disabled: busy }),
      h('div', { className: 'lc-options-actions', popover: 'auto', ref: menu, role: 'menu', 'aria-label': '对话操作',
        onToggle: event => setOpen(event.currentTarget.matches(':popover-open')),
        onKeyDown: event => {
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const buttons = Array.from(menu.current.querySelectorAll('button:not(:disabled)'));
          const index = buttons.indexOf(document.activeElement);
          const step = event.key === 'ArrowDown' ? 1 : -1;
          buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + step + buttons.length) % buttons.length]?.focus();
        } },
      actions.map(([label, action]) => button(label, () => {
        menu.current.hidePopover(); trigger.current.focus({ preventScroll: true }); action();
      }, { key: label, role: 'menuitem', className: label === '删除' ? 'lc-danger' : undefined }))));
  }

  return function AssistantChat({ isActive = true, rail, setRail, catalogOnly = false }) {
    const [rows, setRows] = useState([]), [chat, setChat] = useState(null);
    const [query, setQuery] = useState(''), [matches, setMatches] = useState(null), [archived, setArchived] = useState(false);
    const [draft, setDraft] = useState(''), [models, setModels] = useState([]), [model, setModel] = useState('');
    const [files, setFiles] = useState([]), [attached, setAttached] = useState([]);
    const [agents, setAgents] = useState([]), [agent, setAgent] = useState('');
    const [view, setView] = useState('chat'), [fileQuery, setFileQuery] = useState(''), [kind, setKind] = useState('all');
    const [preview, setPreview] = useState(null), [description, setDescription] = useState('');
    const [phase, setPhase] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState('');
    const [job, setJob] = useState(null), [failed, setFailed] = useState(null), [stopping, setStopping] = useState(false);
    const [scrolled, setScrolled] = useState(false), [compact, setCompact] = useState(false);
    const [visible, setVisible] = useState(!document.hidden);
    const [editor, setEditor] = useState(null), [speaking, setSpeaking] = useState('');
    const [tool, setTool] = useState(null);
    const [orderActive, setOrderActive] = useState(false), [orderOpen, setOrderOpen] = useState(false);
    const [historyOpen, setHistoryOpen] = useState(false), [existingOrder, setExistingOrder] = useState(null);
    const openOrderHistory = () => { setOrderOpen(false); setHistoryOpen(true); };
    const [directItems, setDirectItems] = useState(null);
    const [orderItems, setOrderItems] = useState(() => {
      try {
        const rows = JSON.parse(localStorage.getItem('lf-product-cart-v1') || '[]');
        return Array.isArray(rows) ? rows.filter(row => row && typeof row.key === 'string' && typeof row.quantity === 'string' && typeof row.price === 'string') : [];
      } catch { return []; }
    });
    useEffect(() => {
      try { localStorage.setItem('lf-product-cart-v1', JSON.stringify(orderItems)); }
      catch { setError('购物车暂时只能保留在当前窗口。'); }
    }, [orderItems]);
    const lock = useRef(false), drafts = useRef(new Map()), defaultModel = useRef('');
    const scrollPositions = useRef(new Map()), follow = useRef(true);
    const stream = useRef(null), picker = useRef(null), folderPicker = useRef(null), input = useRef(null), app = useRef(null), search = useRef(null), toggle = useRef(null);
    const busy = Boolean(phase || job);
    const messages = chat?.messages || [];
    const selectedModel = models.find(provider => provider.id === model);
    const libraryOpen = view === 'library';

    const cart = { items: orderItems, add: addOrderItem, buy: item => setDirectItems([item]) };

    function addOrderItem(item) {
      const existing = orderItems.find(row => row.key === item.key);
      if (!existing && orderItems.length >= 50 || Number(existing?.quantity || 0) + Number(item.quantity) > 99999) {
        setError('购物车最多容纳 50 个配置，每个配置最多 99999 件。');
        return;
      }
      setOrderItems(rows => rows.some(row => row.key === item.key)
        ? rows.map(row => row.key === item.key ? { ...row, sales: item.sales?.length ? item.sales : row.sales, quantity: String(Number(row.quantity) + Number(item.quantity)) } : row)
        : [...rows, item]);
    }

    useLayoutEffect(() => {
      const element = app.current;
      const observer = new ResizeObserver(() => { if (element.clientWidth) setCompact(element.clientWidth < 720); });
      observer.observe(element);
      return () => observer.disconnect();
    }, []);
    useEffect(() => {
      const change = () => setVisible(!document.hidden);
      document.addEventListener('visibilitychange', change);
      return () => document.removeEventListener('visibilitychange', change);
    }, []);
    function jumpToEnd() {
      if (stream.current) stream.current.scrollTop = stream.current.scrollHeight;
      follow.current = true;
      setScrolled(false);
    }
    function updateScroll() {
      const element = stream.current;
      if (!element) return;
      follow.current = element.scrollHeight - element.clientHeight - element.scrollTop < 64;
      setScrolled(!follow.current);
    }
    useLayoutEffect(() => {
      if (!isActive || !stream.current) return;
      const previous = scrollPositions.current.get(chat?.id);
      if (previous !== undefined) { stream.current.scrollTop = previous; updateScroll(); }
      else jumpToEnd();
    }, [chat?.id, view, isActive]);
    useLayoutEffect(() => {
      if (isActive && follow.current) jumpToEnd();
    }, [messages.length, job?.text, job?.phase, chat?.revision, isActive]);

    function applyFiles(data) {
      setFiles(data.files); setAgents(data.agents);
      setAgent(current => data.agents.some(item => String(item.id) === current) ? current : String(data.defaultAgentId || data.agents[0]?.id || ''));
    }
    const refresh = async () => setRows((await request(chats)).chats);
    useEffect(() => {
      if (!isActive) { setEditor(null); return; }
      let active = true;
      request(chats).then(result => { if (active) setRows(result.chats); }).catch(failure => { if (active) setError(failure.message); });
      request(chats + '/models').then(result => {
        if (!active) return;
        setModels(result.providers); defaultModel.current = result.selected || result.providers[0]?.id || '';
        setModel(current => result.providers.some(provider => provider.id === current && !provider.needsKey) ? current : defaultModel.current);
      }).catch(failure => { if (active) setError(failure.message); });
      request(library).then(result => { if (active) applyFiles(result); }).catch(failure => { if (active) setError(failure.message); });
      return () => { active = false; };
    }, [isActive]);
    useEffect(() => {
      setMatches(null);
      if (!query.trim() || !isActive) return;
      let active = true;
      const timer = setTimeout(() => {
        request(chats + '?q=' + encodeURIComponent(query)).then(result => { if (active) setMatches(result.chats); })
          .catch(failure => { if (active) setError(failure.message); });
      }, 180);
      return () => { active = false; clearTimeout(timer); };
    }, [query, rows, isActive]);
    useEffect(() => {
      if (!job) return;
      let active = true, timer;
      async function poll() {
        try {
          if (isActive && !document.hidden) {
            const { progress } = await request(chats + '/' + job.chatId + '/progress');
            if (active && progress?.messageId === job.messageId) setJob(current => current?.messageId === job.messageId ? { ...current, ...progress } : current);
          }
        } catch { /* The generation request reports any terminal error. */ }
        if (active) timer = setTimeout(poll, job.mode === 'research' ? 1000 : 180);
      }
      timer = setTimeout(poll, 100);
      return () => { active = false; clearTimeout(timer); };
    }, [job?.chatId, job?.messageId, isActive]);
    useEffect(() => {
      if (!isActive && speaking) { window.speechSynthesis?.cancel(); setSpeaking(''); }
    }, [isActive, speaking]);
    useEffect(() => {
      if (!isActive || catalogOnly) return;
      function shortcuts(event) {
        if (event.defaultPrevented || event.isComposing || event.target.closest?.('[role="dialog"], [role="menu"]')) return;
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
          event.preventDefault(); setRail('open'); requestAnimationFrame(() => search.current?.focus());
        } else if (event.key === 'Escape' && rail === 'open' && compact) {
          event.preventDefault(); setRail('auto'); toggle.current?.focus();
        }
      }
      window.addEventListener('keydown', shortcuts);
      return () => window.removeEventListener('keydown', shortcuts);
    }, [isActive, catalogOnly, rail, compact, setRail]);

    async function run(label, action) {
      if (lock.current) return;
      lock.current = true;
      setPhase(label); setError(''); setNotice('');
      try { return await action(); }
      catch (failure) { setError(failure.message); }
      finally { lock.current = false; setPhase(''); }
    }
    function closeCompactRail() {
      if (compact) setRail('auto');
    }
    function switchView(next) {
      if (stream.current && chat) scrollPositions.current.set(chat.id, stream.current.scrollTop);
      setView(next); setPreview(null); setNotice(''); setError(''); closeCompactRail();
    }
    function select(id) {
      if (id && chat?.id === id) { switchView('chat'); return; }
      return run('读取对话…', async () => {
        drafts.current.set(chat?.id || '', { draft, attached, model });
        switchView('chat');
        const next = id ? (await request(chats + '/' + id)).chat : null;
        const saved = id ? drafts.current.get(id) : null;
        setChat(next); setFailed(null);
        setDraft(saved?.draft || ''); setAttached(saved?.attached || []);
        const provider = saved?.model || next?.providerId;
        setModel(models.some(item => item.id === provider && !item.needsKey) ? provider : (!id && selectedModel ? model : defaultModel.current));
        requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
      });
    }
    function addAttachment(file) {
      setAttached(values => values.some(value => value.id === file.id) ? values : [...values, file].slice(0, maxAttachments));
    }
    function upload(list, folder = false) {
      const incoming = Array.from(list);
      if (!incoming.length) return;
      return run(folder ? '正在读取文件夹…' : '正在读取文件…', async () => {
        let count = 0, bytes = 0, skipped = 0;
        const problems = [], selected = [...attached];
        const ignoredFolders = new Set(['node_modules', '__pycache__', '.git', '.venv']);
        for (const file of incoming) {
          const relativePath = folder ? file.webkitRelativePath : '';
          const extension = file.name.split('.').at(-1).toLowerCase();
          if (folder && (!accepted.includes(extension) || relativePath.split('/').some(part => part.startsWith('.') || ignoredFolders.has(part.toLowerCase())))) {
            skipped++;
            continue;
          }
          if (count >= maxAttachments || (!libraryOpen && selected.length >= maxAttachments) || bytes + file.size > 120 * 1024 * 1024) {
            skipped++;
            continue;
          }
          try {
            const image = /\.(png|jpe?g|gif|webp)$/i.test(file.name);
            if (file.size > (image ? 8 : 30) * 1024 * 1024) throw new Error('超过大小限制');
            const content = await dataUrl(file);
            bytes += file.size;
            const result = await request(library, 'POST', { name: file.name, relativePath,
              base64: content.slice(content.indexOf(',') + 1), thumbnail: await thumbnail(file) });
            count++;
            if (!libraryOpen && !selected.some(entry => entry.id === result.file.id)) selected.push(result.file);
          } catch (failure) { problems.push((relativePath || file.name) + ' · ' + failure.message); }
        }
        if (count && !libraryOpen) setAttached(selected);
        if (count) applyFiles(await request(library));
        if (count || skipped) setNotice((count ? (libraryOpen ? '已保存 ' : '已附加 ') + count + ' 个文件。' : '没有可附加的文件。') +
          (skipped ? ' 跳过 ' + skipped + ' 个隐藏、不支持或超出上限的文件。' : ''));
        if (problems.length) setError(problems.slice(0, 5).join('\n') + (problems.length > 5 ? '\n另有 ' + (problems.length - 5) + ' 个文件读取失败。' : ''));
        if (!libraryOpen) requestAnimationFrame(() => input.current?.focus());
      });
    }
    function showPreview(file, page = 1) {
      return run('读取预览…', async () => {
        const data = await request(library + '/' + file.id + '/preview?page=' + page);
        if (preview?.file.id !== file.id) setDescription('');
        if (stream.current && chat) scrollPositions.current.set(chat.id, stream.current.scrollTop);
        setPreview({ file, ...data }); setView('library'); closeCompactRail();
      });
    }
    function promote(file) {
      return run('正在加入知识库…', async () => {
        const result = await request(library + '/' + file.id + '/knowledge', 'POST', { agentId: Number(agent), description });
        setFiles(values => values.map(item => item.id === file.id ? result.file : item));
        setPreview(current => current ? { ...current, file: result.file } : null);
        setNotice('已加入「' + agents.find(item => String(item.id) === agent)?.name + '」的知识库。');
      });
    }

    async function generate(target, messageId, regenerate = false) {
      const question = target.messages.find(message => message.id === messageId);
      const requestMode = question?.mode || 'chat';
      setFailed(null);
      setJob({ chatId: target.id, messageId, mode: requestMode, startedAt: Date.now(), phase: 'preparing', text: '' });
      setPhase('');
      try {
        const result = await request(chats + '/' + target.id + '/generate', 'POST', { messageId, providerId: model, regenerate,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
        setChat(result.chat);
      } catch (failure) {
        setFailed({ messageId, regenerate, stopped: failure.message === '回复已停止。' });
        if (failure.message !== '回复已停止。') setError(failure.message);
      } finally {
        setJob(null); setStopping(false);
      }
    }
    function submit(messageId, regenerate = false) {
      if (!selectedModel || (!messageId && !draft.trim() && !attached.length)) return;
      return run(messageId ? '' : '保存消息…', async () => {
        if (messageId) {
          await generate(chat, messageId, regenerate);
        } else {
          follow.current = true;
          const target = chat || (await request(chats, 'POST', {})).chat;
          setChat(target);
          const result = await request(chats + '/' + target.id + '/messages', 'POST', {
            text: draft.trim() || '请读取并概括附件。', attachmentIds: attached.map(file => file.id), providerId: model,
          });
          setChat(result.chat); setDraft(''); setAttached([]); drafts.current.delete(target.id); drafts.current.delete('');
          const { messages: saved, ...summary } = result.chat;
          setRows(current => [{ ...summary, count: saved.length, preview: result.message.text.slice(0, 100) }, ...current.filter(row => row.id !== target.id)]);
          await generate(result.chat, result.message.id);
        }
        await refresh();
      });
    }
    async function stop() {
      if (!job || stopping) return;
      setStopping(true);
      try {
        const result = await request(chats + '/' + job.chatId + '/cancel', 'POST', { messageId: job.messageId });
        if (!result.cancelled) setStopping(false);
      }
      catch (failure) { setError(failure.message); setStopping(false); }
    }

    async function update(target, changes, messageId) {
      const suffix = messageId ? '/messages/' + messageId : '';
      const result = await request(chats + '/' + target.id + suffix, 'PUT', { revision: target.revision, ...changes });
      if (chat?.id === target.id) setChat(result.chat);
      return result.chat;
    }
    function changeConversation(row, change) {
      return run('保存对话…', async () => {
        await update(row, change); await refresh();
        if (change.archived && row.id === chat?.id) setArchived(true);
        if (change.archived === false) setArchived(false);
      });
    }
    function moveToReception(row) {
      return run('正在移动对话…', async () => {
        const unsent = row.id === chat?.id ? { draft, attached } : drafts.current.get(row.id);
        if (unsent?.draft?.trim() || unsent?.attached?.length) throw Error('请先处理该对话的未发送草稿，再移动。');
        await update(row, { scope: 'reception' });
        if (chat?.id === row.id) {
          setChat(null); setDraft(''); setAttached([]); setFailed(null);
        }
        await refresh();
        setNotice('已移到「消息与回复」的侧聊。');
      });
    }
    async function removeConversation(row) {
      if (!await confirmAction({ title: '删除对话', description: '将永久删除「' + row.title + '」及其消息。文件库中的原件会保留。', confirmLabel: '删除对话' })) return;
      await run('删除对话…', async () => {
        await request(chats + '/' + row.id, 'DELETE', { revision: row.revision });
        drafts.current.delete(row.id); scrollPositions.current.delete(row.id);
        if (chat?.id === row.id) {
          setChat(null); setDraft(''); setAttached([]); setFailed(null); switchView('chat');
        }
        await refresh();
      });
    }
    function saveEditor() {
      if (!editor.value.trim()) return;
      return run('正在保存…', async () => {
        const { row, message, value } = editor;
        const updated = await update(row, message ? { text: value } : { title: value }, message?.id);
        setEditor(null);
        if (message && editor.reply && selectedModel) await generate(updated, message.id, true);
        await refresh();
      });
    }
    async function copy(value) {
      try {
        if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
        await navigator.clipboard.writeText(value);
      } catch {
        const previous = document.activeElement, field = document.createElement('textarea');
        field.value = value; field.style.cssText = 'position:fixed;left:-9999px;top:0';
        document.body.append(field); field.select();
        try { if (!document.execCommand('copy')) throw new Error('copy failed'); }
        catch { setError('复制失败，请选中文字后手动复制。'); return; }
        finally { field.remove(); previous?.focus?.({ preventScroll: true }); }
      }
      setNotice('已复制到剪贴板。');
    }
    function openLink(url) {
      request(chats + '/open-link', 'POST', { url }).catch(failure => setError(failure.message));
    }
    function speak(message) {
      const synth = window.speechSynthesis;
      if (!synth || !window.SpeechSynthesisUtterance) return;
      synth.cancel();
      if (speaking === message.id) { setSpeaking(''); return; }
      const utterance = new SpeechSynthesisUtterance(message.text);
      utterance.lang = /[\u3400-\u9fff]/.test(message.text) ? 'zh-CN' : 'en-US';
      utterance.onend = () => setSpeaking(current => current === message.id ? '' : current);
      utterance.onerror = event => {
        setSpeaking(current => current === message.id ? '' : current);
        if (!['canceled', 'interrupted'].includes(event.error)) setError('朗读失败，请检查系统语音设置。');
      };
      setSpeaking(message.id); synth.speak(utterance);
    }
    const visibleFiles = files.filter(file => (kind === 'all' || file.kind === kind) && file.name.toLowerCase().includes(fileQuery.trim().toLowerCase()));
    const status = h(React.Fragment, null,
      phase || notice ? h('p', { className: 'lc-status', role: 'status' }, phase || notice) : null,
      error ? h('p', { className: 'lc-error', role: 'alert' }, error) : null);
    const uploadButton = button(h(React.Fragment, null, icon('upload'), '上传文件'), () => picker.current.click(), { className: 'lc-action', disabled: busy });
    const compose = h(ChatComposer, { isActive, busy, draft, setDraft, attachments: attached, remove: ids => setAttached(values => values.filter(file => !ids.includes(file.id))),
      providers: models, model, setModel, input, onSubmit: () => submit(), pick: () => picker.current.click(),
      pickFolder: () => folderPicker.current.click(), openLibrary: () => switchView('library'),
      openOrder: () => { setOrderActive(true); setOrderOpen(true); }, upload, feedback: setError,
      generating: Boolean(job), stopping, stop,
    });
    function useToolText(value, format) {
      const code = value.trim() ? '请检查以下 '+format+' 代码，找出问题并给出修正版。\n\n'+value : '请用 '+format+' 写代码，实现：';
      const addition = format === 'raw' ? value : code;
      if (draft.length + addition.length > 15998) throw new Error('当前草稿和工具内容超过 16000 字，请先精简草稿。');
      setTool(null);
      switchView('chat');
      setDraft(draft ? draft+'\n\n'+addition : addition);
      requestAnimationFrame(() => input.current?.focus());
    }

    function saveDocument(file) {
      return run('正在准备文件…', async () => {
        const payload = await request(library + '/' + file.id + '/download');
        const result = await request(chats + '/save-output', 'POST', payload);
        if (result.saved) setNotice('已保存 ' + file.name);
      });
    }

    function libraryBody() {
      if(preview) {
        const file=preview.file, included=file.imported.includes(Number(agent));
        return h('div',{className:'lc-library'},button('‹ 全部文件',()=>{setPreview(null);setNotice('');setError('');},{className:'lc-back',disabled:busy}),
          h('h2',null,file.name),
          preview.image?h('img',{className:'lc-preview-image',src:preview.image,alt:file.name}):h('pre',{className:'lc-preview-text'},preview.text || '原件已保存，没有可读取的文字。'),
          preview.pages>1?h('div',{className:'lc-controls'},button('上一页',()=>showPreview(file,preview.page-1),{disabled:busy||preview.page<=1}),h('span',null,preview.page+' / '+preview.pages),button('下一页',()=>showPreview(file,preview.page+1),{disabled:busy||preview.page>=preview.pages})):null,
          file.kind==='image'?h('label',{className:'lc-caption'},'图片说明',h('input',{value:description,placeholder:'可选，用于知识库检索',maxLength:2000,onChange:e=>setDescription(e.target.value)})):null,
          h('div',{className:'lc-controls'},button('用于聊天',()=>{addAttachment(file);switchView('chat');},{disabled:busy||(!attached.some(f=>f.id===file.id)&&attached.length>=maxAttachments)}),
            button('保存原件',()=>saveDocument(file),{className:'lc-action',disabled:busy}),
            h('select',{'aria-label':'目标知识库',value:agent,disabled:busy,onChange:e=>setAgent(e.target.value)},agents.map(a=>h('option',{key:a.id,value:String(a.id)},a.name))),
            button(included?'已加入知识库':'加入知识库',()=>promote(file),{className:'lc-primary',disabled:busy||included||!agent})),status);
      }
      return h('div',{className:'lc-library'},h('div',{className:'lc-libtitle'},h('h2',null,'文件库'),uploadButton),
        h('div',{className:'lc-controls'},h('input',{type:'search',value:fileQuery,placeholder:'搜索文件名','aria-label':'搜索文件名',onChange:e=>setFileQuery(e.target.value)}),
          h('select',{'aria-label':'文件类型',value:kind,onChange:e=>setKind(e.target.value)},[['all','全部类型'],['document','文档'],['image','图片']].map(([value,label])=>h('option',{key:value,value},label)))),
        status,visibleFiles.length?h('ul',{className:'lc-filelist'},visibleFiles.map(file=>h('li',{key:file.id},button([
          file.thumbnail?h('img',{key:'thumb',src:file.thumbnail,alt:'',loading:'lazy'}):h('span',{key:'type',className:'lc-filetype'},file.extension.toUpperCase()),
          h('span',{key:'name',className:'lc-filename'},h('strong',null,file.name),h('small',null,formatBytes(file.size)+(file.imported.length?' · 已加入知识库':''))),
          h('span',{key:'open',className:'lc-open'},'预览')],()=>showPreview(file),{disabled:busy})))):h('p',{className:'lc-muted'},files.length?'没有匹配的文件。':'上传后，可以在这里预览文件、用于聊天，或加入知识库。'));
    }

    function conversationMenu(row) {
      const actions = [
        ['重命名', () => setEditor({ row, value: row.title })],
        ['移到接待侧聊', () => moveToReception(row)],
        [row.pinned ? '取消置顶' : '置顶', () => changeConversation(row, { pinned: !row.pinned })],
        [row.archived ? '取消归档' : '归档', () => changeConversation(row, { archived: !row.archived })],
        ['删除', () => removeConversation(row)],
      ];
      return h(ConversationMenu, { row, busy, actions, isActive });
    }
    function section(label, items) {
      return items.length ? h(React.Fragment, { key: label }, h('h3', null, label), items.map(row =>
        h('div', { key: row.id, className: 'lc-conversation', 'data-current': view === 'chat' && chat?.id === row.id },
          button(h(React.Fragment, null, row.pinned ? glyph('pin') : null, h('span', null, row.title)), () => select(row.id),
            { title: row.title, 'aria-current': view === 'chat' && chat?.id === row.id ? 'page' : undefined, disabled: busy }),
          conversationMenu(row)))) : null;
    }
    function renderMessage(message) {
      const isUser = message.role === 'user';
      const lastAnswer = messages.findLast(item => item.role === 'assistant' && item.replyTo === message.id && !item.stale);
      const precedingUser = message.replyTo && messages.find(item => item.id === message.replyTo && item.role === 'user');
      const stamp = message.createdAt && timeLabel.format(new Date(message.createdAt));
      const sources = webSources(message.sources);
      const knowledgeSources = message.knowledgeSources || [];
      const allowedLinks = message.mode === 'search' || message.mode === 'research' ? new Set(sources.map(source => source.url)) : undefined;
      const attachments = message.attachments?.map(reference => {
        const file = files.find(item => item.id === reference.id) || { ...reference, imported: [] };
        return button(h(React.Fragment, null, file.thumbnail ? h('img', { src: file.thumbnail, alt: '' }) : icon('book'), h('span', null, file.name)),
          () => showPreview(file), { className: 'lc-file-chip', key: file.id, disabled: busy, title: file.relativePath || file.name });
      });
      return h(React.Fragment, { key: message.id },
        h('article', { className: 'lc-message ' + message.role, 'aria-label': isUser ? '你' : 'LumaFlow', 'data-stale': Boolean(message.stale) },
          isUser ? null : h(Completion, { message }),
          attachments?.length ? (message.attachments.some(file => file.relativePath)
            ? h('details', { className: 'lc-attached-files' }, h('summary', null, glyph('folder'), '附件 · ' + attachments.length + ' 个文件'),
              h('div', { className: 'lc-chips' }, attachments))
            : h('div', { className: 'lc-chips' }, attachments)) : null,
          isUser ? h('div', { className: 'lc-bubble lf-markdown' }, renderAnswer(h, message.text, { link: openLink, copy })) :
            h('div', { className: 'lc-answer lf-markdown' }, renderAnswer(h, message.text, { link: openLink, copy, allowedLinks,
              editCode: (text,language) => setTool({ kind:'code',text,language }), busy })),
          message.productGalleries?.map(product => h(ChatProductGallery, { key: product.images[0].route, product,
            order: cart })),
          message.artifact ? button(h(React.Fragment, null, glyph('download'), h('span', null, message.artifact.name)),
            () => saveDocument(message.artifact), { className: 'lc-file-chip lc-artifact', disabled: busy, title: '保存 ' + message.artifact.name }) : null,
          knowledgeSources.length ? h('details', { className: 'lc-sources' },
            h('summary', null, icon('book'), h('span', null, '知识库来源 · ' + knowledgeSources.length), glyph('down')),
            h('ol', null, knowledgeSources.map(source => h('li', { key: source.number, value: source.number },
              h('div', { className: 'lc-local-source' }, h('span', { className: 'lc-source-number' }, '知识库' + source.number),
                h('span', { className: 'lc-source-label' }, h('strong', null, source.title),
                  source.locator && source.locator !== source.title ? h('small', null, source.locator) : null)))))) : null,
          sources.length ? h('details', { className: 'lc-sources' },
            h('summary', null, glyph('globe'), h('span', null, '网页来源 · ' + sources.length), glyph('down')),
            h('ol', null, sources.map(source => h('li', { key: source.url, value: source.number },
              button(h(React.Fragment, null, h('span', { className: 'lc-source-number', 'aria-hidden': true }, message.knowledgeSources ? '网页' + source.number : source.number),
                h('span', { className: 'lc-source-label' }, h('strong', null, source.title),
                  h('small', null, new URL(source.url).hostname)), glyph('external')),
              () => openLink(source.url), { title: source.url }))))) : null,
          message.stale ? h('span', { className: 'lc-muted' }, '原问题已编辑') : null,
          h('div', { className: 'lc-message-actions' },
            iconButton('copy', '复制消息', () => copy(message.text)),
            !isUser ? iconButton('download', '导出文档', () => setTool({kind:'word',title:chat?.title,text:message.text}), { disabled:busy }) : null,
            isUser ? iconButton('edit', '编辑消息', () => setEditor({ row: chat, message, value: message.text, reply: Boolean(selectedModel) }), { disabled: busy }) : null,
            !isUser && precedingUser && !message.stale ? button(icon('refresh'), () => submit(precedingUser.id, true), { className: 'lc-icon', title: '重新生成', 'aria-label': '重新生成', disabled: busy || !selectedModel }) : null,
            !isUser && !message.stale ? ['helpful', 'unhelpful'].map(feedback => iconButton(feedback === 'helpful' ? 'thumb' : 'thumbDown', feedback === 'helpful' ? '有帮助' : '没有帮助',
              () => run('保存评价…', () => update(chat, { feedback: message.feedback === feedback ? null : feedback }, message.id)),
              { key: feedback, 'aria-pressed': message.feedback === feedback, disabled: busy })) : null,
            !isUser && window.speechSynthesis ? iconButton(speaking === message.id ? 'stop' : 'speaker', speaking === message.id ? '停止朗读' : '朗读回复', () => speak(message)) : null,
            stamp ? h('time', { dateTime: new Date(message.createdAt).toISOString(), title: message.model || undefined }, stamp) : null)),
        job?.messageId === message.id ? h(Activity, { job, link: openLink }) : null,
        !busy && failed?.messageId === message.id ? h('div', { className: 'lc-recovery' },
          h('span', null, failed.stopped ? '已停止生成' : '回复生成失败'),
          button('重试', () => submit(message.id, failed.regenerate), { disabled: !selectedModel })) : null,
        !busy && !failed && isUser && !lastAnswer && (message === messages.at(-1) || chat?.messages.some(item => item.stale && item.replyTo === message.id)) ?
          h('div', { className: 'lc-recovery' }, button('生成回复', () => submit(message.id), { disabled: !selectedModel })) : null);
    }

    const filtered = (query.trim() ? matches || [] : rows).filter(row => Boolean(row.archived) === archived);
    const railVisible = rail === 'open' || (rail === 'auto' && !compact);
    return h('div', { className: 'lc-app', 'data-rail': catalogOnly ? 'closed' : rail, 'data-catalog-only': catalogOnly, 'data-active': isActive, 'data-visible': visible, ref: app },
      h('link', { rel: 'stylesheet', href: new URL('./assistant-chat.css', import.meta.url).href }),
      h('input', { ref: picker, type: 'file', multiple: true, accept: accepted.map(ext => '.' + ext).join(','), hidden: true, 'aria-label': '选择上传文件',
        onChange: event => { const list = Array.from(event.target.files); event.target.value = ''; upload(list); } }),
      h('input', { ref: folderPicker, type: 'file', webkitdirectory: '', multiple: true, hidden: true, 'aria-label': '选择上传文件夹',
        onChange: event => { const list = Array.from(event.target.files); event.target.value = ''; upload(list, true); } }),
      h('aside', { id: 'lc-rail', className: 'lc-rail', 'aria-label': '聊天侧边栏' },
        h('div', { className: 'lc-brand' }, h('span', { className: 'lc-mark' }, glyph('mark')), h('span', null, 'LumaFlow Chat')),
        button(h(React.Fragment, null, glyph('plus'), '新聊天'), () => select(null), { className: 'lc-new', disabled: busy }),
        button(h(React.Fragment, null, icon('archive'), '产品库'), () => switchView('catalog'), { className: 'lc-liblink', 'aria-current': view === 'catalog' ? 'page' : undefined, disabled: busy }),
        h('label', { className: 'lc-search' }, icon('search'), h('input', { ref: search, type: 'search', placeholder: '搜索对话', 'aria-label': '搜索对话', value: query, maxLength: 120, onChange: event => setQuery(event.target.value) })),
        h('div', { className: 'lc-list' },
          archived ? section('已归档', filtered) : [section('置顶', filtered.filter(row => row.pinned)), section('最近对话', filtered.filter(row => !row.pinned))],
          !filtered.length ? h('p', { className: 'lc-muted' }, query.trim() ? matches ? '没有匹配的对话' : '正在搜索…' : archived ? '暂无归档对话' : '暂无对话') : null),
        button(h(React.Fragment, null, icon(archived ? 'chat' : 'archive'), archived ? '返回最近对话' : '已归档对话'), () => setArchived(!archived),
          { className: 'lc-archive-toggle', 'aria-pressed': archived })),
      button('', () => { setRail('auto'); toggle.current?.focus(); }, { className: 'lc-shade', 'aria-label': '收起侧边栏', tabIndex: -1 }),
      h('section', { className: 'lc-body' },
        h('header', { className: 'lc-bar' },
          iconButton('panel', '聊天侧边栏', () => setRail(railVisible ? 'closed' : 'open'), { ref: toggle, className: 'lc-icon lc-toggle', 'aria-controls': 'lc-rail', 'aria-expanded': railVisible }),
          h('span', { className: 'lc-title', title: chat?.title }, view === 'catalog' ? '产品库' : libraryOpen ? '文件库' : chat?.title || '新聊天'),
          view === 'chat' && chat ? conversationMenu(chat) : null,
          button(h(React.Fragment, null, icon(view !== 'chat' ? 'chat' : 'archive'), h('span', null, view !== 'chat' ? '返回聊天' : '产品库')),
            () => switchView(view !== 'chat' ? 'chat' : 'catalog'), { className: 'lc-barlink', disabled: busy })),
        catalogOnly || view === 'catalog' ? h(ProductCatalog, { order: cart, status, showHistory: openOrderHistory, showCart: () => setOrderOpen(true) }) : libraryOpen ? libraryBody() :
          h('div', { className: 'lc-stage', 'data-empty': !messages.length },
            messages.length ? h('div', { className: 'lc-messages', ref: stream, role: 'region', 'aria-label': '聊天记录', onScroll: updateScroll },
              h('div', { className: 'lc-flow' }, messages.map(renderMessage))) :
              h('div', { className: 'lc-welcome' }, h('span', { className: 'lc-mark' }, chatGlyph(h, 'mark', 25)), h('h2', null, '今天想聊点什么？')),
            h('div', { className: 'lc-bottom' }, scrolled && messages.length ? iconButton('arrowDown', '跳到最新消息', jumpToEnd, { className: 'lc-icon lc-jump' }) : null,
              orderActive ? h('div', { className: 'lc-order-bar' },
                h('span', { role: 'status' }, orderItems.length
                  ? '购物车 ' + orderItems.length + ' 个配置 · 共 ' + orderItems.reduce((sum, item) => sum + Number(item.quantity), 0) + ' 件'
                  : '选好配置和数量，勾选商品即可多选'),
                button('查看购物车', () => setOrderOpen(true), { className: 'lf-button primary' }),
                button('收起', () => setOrderActive(false), { className: 'lf-button' })) : null,
              status, compose))),
      historyOpen && isActive ? h(OrderHistory, { close:() => setHistoryOpen(false), select:o => {setHistoryOpen(false); setExistingOrder(o);} }) : null,
      existingOrder && isActive ? h(SalesOrderDialog, { key:existingOrder.id, open:true, direct:true, initialOrder:existingOrder,
        close:() => {setExistingOrder(null); setHistoryOpen(true);}, items:existingOrder.items,
        setItems:update => setExistingOrder(o => ({ ...o, items:update(o.items) })) }) : null,
      directItems && isActive ? h(SalesOrderDialog, { key: 'direct', open: true, direct: true, close: () => setDirectItems(null), items: directItems, setItems: setDirectItems }) : null,
      isActive && orderOpen ? h(SalesOrderDialog, { open: true, history: openOrderHistory, close: () => setOrderOpen(false), items: orderItems, setItems: setOrderItems, browse: () => switchView('catalog') }) : null,
      tool && isActive ? h(ChatToolDialog, { tool, close: () => setTool(null), useInChat: useToolText, setNotice }) : null,
      editor && isActive ? h(Modal, { title: editor.message ? '编辑消息' : '重命名对话', onClose: () => setEditor(null), busy, initialFocus: '[data-chat-edit]' },
        h('form', { id: 'lc-editor', className: 'lc-editor', onSubmit: event => { event.preventDefault(); saveEditor(); } },
          h('label', null, editor.message ? '消息内容' : '对话名称',
            h(editor.message ? 'textarea' : 'input', { 'data-chat-edit': true, value: editor.value, rows: editor.message ? 5 : undefined,
              maxLength: editor.message ? 16000 : 120, required: true, disabled: busy, onChange: event => setEditor({ ...editor, value: event.target.value }) })),
          editor.message && selectedModel ? h('label', { className: 'lc-check' }, h('input', { type: 'checkbox', checked: editor.reply, onChange: event => setEditor({ ...editor, reply: event.target.checked }) }), '保存后重新生成回复') : null),
        h('div', { className: 'lf-modal-actions' }, button('取消', () => setEditor(null), { className: 'lf-button', disabled: busy }),
          h('button', { type: 'submit', form: 'lc-editor', className: 'lf-button primary', disabled: busy || !editor.value.trim() }, '保存'))) : null);
  };
}
