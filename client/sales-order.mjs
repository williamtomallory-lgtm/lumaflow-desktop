import { orderTerms } from './order-terms.mjs';
const headerFields = [
  ['customer', '客户称呼'], ['phone', '客户电话'], ['project', '项目名称'], ['location', '所在地'],
  ['seller', '销售'], ['contact', '联系方式'], ['complaint', '监督投诉'], ['address', '联系地址'],
  ['number', '订单号'], ['date', '日期', 'date'], ['delivery', '交货日期', 'date'],
  ['summaryNote', '结算说明'], ['receiptNote', '实收备注'], ['shipping', '收货信息'], ['shippingNote', '收货备注'],
  ['freightTerms', '报价与费用'], ['paymentTerms', '结款方式'], ['warrantyTerms', '质保条款'], ['deliveryTerms', '收货提示'],
];
const lineFields = [
  ['location', '使用位置'], ['material', '材质'], ['power', '功率（W）'], ['light', '光源'], ['note', '备注'],
];
const priceOK = value => /^\d{1,7}(?:\.\d{1,2})?$/.test(value.trim());
const qtyOK = value => /^\d{1,5}$/.test(value.trim()) && Number(value) > 0;
const cents = value => Math.round(Number(value) * 100);
const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' });
const blankHeader = () => ({ ...orderTerms, date: new Intl.DateTimeFormat('sv-SE').format(new Date()) });

export function orderQuantity(h, { label = '数量', value, change, disabled = false }) {
  const amount = Number(value);
  const step = (delta, title, blocked) => h('button', { type: 'button', disabled: disabled || blocked,
    'aria-label': title, title, onClick: () => change(String(Math.min(99999, Math.max(1, (amount || 0) + delta)))) }, delta < 0 ? '−' : '+');
  return h('div', { className: 'lf-order-field' }, h('span', null, label),
    h('span', { className: 'lf-order-stepper' },
      step(-1, '减少数量', amount <= 1),
      h('input', { value, disabled, 'aria-label': label, inputMode: 'numeric', maxLength: 5, 'aria-invalid': !qtyOK(value),
        onChange: event => { if (/^\d{0,5}$/.test(event.target.value)) change(event.target.value); } }),
      step(1, '增加数量', amount >= 99999)));
}

export function createOrderHistory({ React, h, Modal, request }) {
  return function OrderHistory({ close, select }) {
    const [query, setQuery] = React.useState('');
    const [orders, setOrders] = React.useState(null), [error, setError] = React.useState('');
    React.useEffect(() => {
      let current = true;
      const timer = setTimeout(async () => {
        try {
          const data = await request('/local/chats/orders?q=' + encodeURIComponent(query.trim()));
          if (current) { setOrders(data.orders); setError(''); }
        } catch (err) { if (current) setError(err.message); }
      }, 120);
      return () => { current = false; clearTimeout(timer); };
    }, [query]);
    async function openOrder(id) {
      try { select(await request('/local/chats/orders/' + id)); }
      catch (err) { setError(err.message); }
    }
    return h(Modal, { title:'已开订单', onClose:close, wide:true },
      h('label', { className:'lf-order-field' }, '按订单号查询', h('input', { autoFocus:true, value:query,
        placeholder:'输入完整或部分订单号', onChange:e => { setOrders(null); setQuery(e.target.value); } })),
      error ? h('p', { role:'alert' }, error) : null,
      h('div', { className:'lf-order-items' }, orders?.map(o => h('button', { key:o.id, type:'button',
        className:'lf-button', onClick:() => openOrder(o.id) }, o.number))),
      !orders || !orders.length ? h('p', null, !orders ? '正在查询…' : '没有找到订单') : null);
  };
}

export function createSalesOrderDialog({ React, h, request, Modal, confirmAction }) {
  const { useEffect, useRef, useState } = React;
  const button = (text, action, options = {}) => h('button', { type: 'button', onClick: action, className: 'lf-button', ...options }, text);

  function CartPhoto({ item }) {
    const frame = useRef(null);
    const [photo, setPhoto] = useState(null);
    useEffect(() => {
      let current = true;
      const observer = new IntersectionObserver(([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        request(item.imageRoute).then(result => { if (current) setPhoto(result.src); })
          .catch(() => { if (current) setPhoto(''); });
      });
      observer.observe(frame.current);
      return () => { current = false; observer.disconnect(); };
    }, [item.imageRoute]);
    return h('div', { className: 'lf-cart-photo', ref: frame },
      photo ? h('img', { src: photo, alt: item.photoIsReference ? '同款参考图' : '商品图' })
        : h('span', null, photo === null ? '读取图片' : '暂无图片'),
      photo && item.photoIsReference ? h('small', null, '参考图') : null);
  }

  return function SalesOrderDialog({ open, close, items, setItems, browse, history, initialOrder, direct = false }) {
    const [header, setHeader] = useState(() => initialOrder?.header || blankHeader());
    const identity = useRef(null);
    if (!identity.current) identity.current = initialOrder || { id: crypto.randomUUID(), version: 0 };
    const [number, setNumber] = useState(initialOrder?.number || '');
    const [checkout, setCheckout] = useState(direct);
    const [result, setResult] = useState(null);
    const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
    const active = useRef(false);
    if (!open) return null;
    const chosen = items.filter(item => item.includeInOrder !== false);
    const orderItems = chosen.map(({ includeInOrder, ...item }) => item);
    const snapshot = JSON.stringify({ header, items: orderItems });
    const files = result?.snapshot === snapshot ? result.files : [];
    const validItem = item => qtyOK(item.quantity) && priceOK(item.price);
    const ready = chosen.length > 0 && chosen.every(validItem);
    const total = chosen.reduce((sum, item) => sum + (validItem(item) ? cents(item.price) * Number(item.quantity) : 0), 0);
    const subtotal = item => currency.format(cents(item.price) * Number(item.quantity) / 100);
    const itemSpecs = item => [item.model, item.code, item.color, item.spec].filter(Boolean).join(' · ');

    function editItem(key, field, value) {
      setError(''); setNotice('');
      setItems(rows => rows.map(row => row.key === key ? { ...row, ...(field === 'price' ? { confirmedSaleId: undefined } : {}), [field]: value } : row));
    }
    function editHeader(key, value) {
      setError(''); setNotice('');
      setHeader(old => ({ ...old, [key]: value }));
    }
    async function run(operation) {
      if (active.current) return;
      active.current = true;
      setBusy(true); setError(''); setNotice('');
      try { await operation(); }
      catch (failure) { setError(failure.message); }
      finally { active.current = false; setBusy(false); }
    }
    async function generate() {
      const output = await request('/local/chats/orders/export', 'POST', { header, items: orderItems, id: identity.current.id, version: identity.current.version });
      identity.current = { id: output.id, version: output.version };
      setNumber(output.number);
      setResult({ snapshot, files: output.files, saved: [] });
      setNotice('订单 ' + output.number + ' 已保存。可下载文件，也可在「已开订单」中重新打开。');
    }
    async function save(file) {
      const saved = await request('/local/chats/save-output', 'POST', file);
      if (saved.saved) {
        setResult(previous => ({ ...previous, saved: [...new Set([...previous.saved, file.format])] }));
        setNotice('已保存 ' + file.name);
      }
    }
    function finishOrder() {
      if (direct) { close(); return; }
      const ordered = new Set(chosen.map(item => item.key));
      setItems(rows => rows.filter(item => !ordered.has(item.key)));
      identity.current = null; setNumber(''); setHeader(blankHeader()); setResult(null); setNotice(''); setError(''); setCheckout(false);
    }
    function returnToCart() {
      setCheckout(false); setNotice(''); setError('');
    }
    function closeCart() {
      returnToCart();
      close();
    }
    function field(label, value, change, params = {}) {
      const { kind, ...props } = params;
      return h('label', { key: label, className: 'lf-order-field' }, label,
        h(kind === 'textarea' ? 'textarea' : 'input', { value: value || '', disabled: busy, maxLength: 180,
          ...(kind === 'textarea' ? { rows: 2, maxLength: 800 } : { type: kind || 'text' }),
          onChange: event => change(event.target.value), ...props }));
    }

    if (!checkout || !chosen.length) {
      const allChecked = Boolean(items.length && chosen.length === items.length);
      const selectedPieces = chosen.reduce((sum, item) => sum + Number(item.quantity), 0);
      return h(Modal, { key: 'cart', title: '订单购物车', onClose: closeCart, wide: true, className: 'lf-order-modal lf-cart-modal' },
        button('已开订单', history),
        items.length ? h(React.Fragment, null,
          h('div', { className: 'lf-cart-toolbar' },
            h('label', { className: 'lc-order-check' },
              h('input', { type: 'checkbox', checked: allChecked, 'aria-checked': chosen.length && !allChecked ? 'mixed' : allChecked,
                ref: node => { if (node) node.indeterminate = Boolean(chosen.length && !allChecked); },
                onChange: event => {
                  const checked = event.target.checked;
                  setItems(rows => rows.map(item => ({ ...item, includeInOrder: checked })));
                } }), '全选'),
            h('span', null, items.length + ' 个商品配置')),
          h('ul', { className: 'lf-cart-lines' }, items.map((item, index) => {
            const chosenForOrder = item.includeInOrder !== false;
            return h('li', { key: item.key, className: 'lf-cart-line', 'data-selected': chosenForOrder },
              h('input', { className: 'lf-cart-select', type: 'checkbox', checked: chosenForOrder,
                'aria-label': '选择商品 ' + (index + 1) + ' ' + itemSpecs(item),
                onChange: event => editItem(item.key, 'includeInOrder', event.target.checked) }),
              h(CartPhoto, { item }),
              h('div', { className: 'lf-cart-product' },
                h('strong', null, item.name || item.model),
                h('span', null, itemSpecs(item)),
                h('span', { className: 'lf-cart-price' }, priceOK(item.price) ? currency.format(Number(item.price)) + (item.unit ? ' / ' + item.unit : ' / 件') : item.sales?.length ? '历史成交价 ' + currency.format(item.sales[0].price) + ' · 待确认' : '待确认单价')),
              h('div', { className: 'lf-cart-controls' },
                orderQuantity(h, { label: '数量' + (item.unit ? '（' + item.unit + '）' : ''), value: item.quantity, change: value => editItem(item.key, 'quantity', value) }),
                button('移除', async () => {
                  if (await confirmAction({ title: '移除商品', confirmLabel: '移除', description: '从购物车移除「' + itemSpecs(item) + '」？' })) {
                    setItems(rows => rows.filter(row => row.key !== item.key));
                  }
                }, { 'aria-label': '移除商品 ' + (index + 1) })),
              h('div', { className: 'lf-cart-amount' }, h('span', null, '小计'),
                h('strong', null, validItem(item) ? subtotal(item) : '待确认')));
          })))
          : h('div', { className: 'lf-cart-empty' }, h('strong', null, '购物车里还没有商品'),
            h('p', null, '在产品库选择灯具、规格和数量后，点「加入购物车」。')),
        h('div', { className: 'lf-modal-actions' },
          items.length ? h('div', { className: 'lf-cart-total', role: 'status' }, h('span', null, '已选 ' + selectedPieces + ' 件'),
            h('strong', null, '合计 ', chosen.length && !ready ? '待确认' : currency.format(total / 100))) : null,
          button(items.length ? '继续选商品' : '去选商品', () => { closeCart(); browse(); }, { className: 'lf-button' + (items.length ? '' : ' primary') }),
          items.length ? button('去开单', () => setCheckout(true), {
            className: 'lf-button primary', disabled: !chosen.length || chosen.some(item => !qtyOK(item.quantity)),
          }) : null));
    }

    return h(Modal, { key: 'checkout', title: '确认销售订单', onClose: closeCart, busy, wide: true, className: 'lf-order-modal' },
      h(React.Fragment, null,
        number ? h('strong', { className: 'lf-order-status' }, '订单号　' + number) : null,
        h('h3', null, '商品明细'),
        h('div', { className: 'lf-order-items' }, chosen.map((item, index) => h('section', { key: item.key, className: 'lf-order-item', 'aria-label': '商品 ' + (index + 1) },
          h('div', { className: 'lf-order-item-head' },
            h('div', null, h('strong', null, item.name || item.model), h('p', null, itemSpecs(item)))),
          item.sales?.length ? h('div', { className: 'lf-historical-prices' }, h('strong', null, '历史成交价'),
            item.sales.map(sale => button((item.confirmedSaleId === sale.id ? '已确认 ' : '确认使用 ') + currency.format(sale.price) +
              ' · ' + [sale.reference, sale.date].filter(Boolean).join(' · ') + ' · 第 ' + sale.row + ' 行', () => {
              setItems(rows => rows.map(row => row.key === item.key ? { ...row, confirmedSaleId: sale.id, price: String(sale.price) } : row));
              setError(''); setNotice('');
            }, { key:sale.id, disabled:busy, 'aria-pressed': item.confirmedSaleId === sale.id }))) : null,
          h('div', { className: 'lf-order-line' },
            orderQuantity(h, { label: '数量' + (item.unit ? '（' + item.unit + '）' : ''), value: item.quantity,
              change: value => editItem(item.key, 'quantity', value), disabled: busy }),
            field('单价（元）', item.price, value => editItem(item.key, 'price', value), { inputMode: 'decimal', maxLength: 10, placeholder: '填写确认的单价', 'aria-invalid': !priceOK(item.price) }),
            h('div', { className: 'lf-order-subtotal' }, h('span', null, '金额'), h('b', null, validItem(item) ? subtotal(item) : '待填写'))),
          h('details', null, h('summary', null, '使用位置、商品参数与备注'),
            h('div', { className: 'lf-order-fields' }, lineFields.map(([key, label]) => field(label, item[key], value => editItem(item.key, key, value)))))))),
        h('div', { className: 'lf-order-fields lf-order-customer' }, field('客户名', header.customer, value => editHeader('customer', value), { required:true, maxLength:32 }),
          field('业务员标识', header.seller, value => editHeader('seller', value), { required:true, maxLength:32 }),
          field('订单日期', header.date, value => editHeader('date', value), { kind:'date', required:true })),
        h('details', { className: 'lf-order-extra' }, h('summary', null, '更多订单资料与条款（选填）'),
          h('div', { className: 'lf-order-fields' }, headerFields.filter(([key]) => !['customer','seller','date','number'].includes(key)).map(([key, label, kind]) =>
            field(label, header[key], value => editHeader(key, value), { kind, placeholder: key === 'number' ? '自动生成' : undefined }))))),
      error ? h('p', { className: 'lf-order-error', role: 'alert' }, error) : null,
      !ready ? h('p', { className: 'lf-order-error' }, '请填写每条商品的数量和已确认单价。') : null,
      notice ? h('p', { className: 'lf-order-status', role: 'status' }, notice) : null,
      h('div', { className: 'lf-modal-actions' },
        h('strong', { className: 'lf-order-total' }, '合计 ', ready ? currency.format(total / 100) : '待填写'),
        button(direct ? '返回选购' : '返回购物车', direct ? close : returnToCart, { disabled: busy }),
        files.map(file => button(file.format === 'xlsx' ? '保存 Excel' : '保存 PDF', () => run(() => save(file)), {
          key: file.format, disabled: busy, className: 'lf-button primary',
        })),
        files.length > 0 && result.saved.length > 0 ? button('完成开单', finishOrder, { disabled: busy }) : null,
        !files.length ? button(busy ? '正在保存…' : '保存订单并生成 Excel 和 PDF', () => run(generate), {
          className: 'lf-button primary', disabled: !ready || !header.customer?.trim() || !header.seller?.trim() || !header.date || busy,
        }) : null));
  };
}
