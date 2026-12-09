export function createProductCatalog({ React, h, request }, Gallery, ConfigurationPrice) {
  const { useState, useEffect, useRef } = React;
  function Cover({ product }) {
    const node = useRef(null);
    const [src, setSrc] = useState(null);
    const route = product.images[0]?.route;
    useEffect(() => {
      if (!route) return;
      let active = true;
      const observer = new IntersectionObserver(([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        request(route).then(data => { if (active) setSrc(data.src); }).catch(() => { if (active) setSrc(''); });
      });
      observer.observe(node.current);
      return () => { active = false; observer.disconnect(); };
    }, [route]);
    return h('span', { className: 'lc-catalog-cover', ref: node }, src
      ? h('img', { src, alt: '', decoding: 'async' }) : !route || src === '' ? '暂无图片' : '…');
  }

  return function ProductCatalog({ order, showCart, showHistory, status }) {
    const [filter, setFilter] = useState({ q: '', membership: '', type: '', style: '', page: 1 });
    const [data, setData] = useState(null), [failure, setFailure] = useState('');
    const [facets, setFacets] = useState({ types: [], styles: [] });
    const [selected, setSelected] = useState(null);
    const list = useRef(null), activeButton = useRef(null);
    useEffect(() => {
      let active = true;
      setData(null); setFailure('');
      const timer = setTimeout(() => {
        request('/local/chats/catalog?' + new URLSearchParams(filter)).then(result => {
          if (active) { setData(result); setFacets({ types: result.types, styles: result.styles }); }
        }).catch(error => { if (active) setFailure(error.message); });
      }, filter.q ? 160 : 0);
      return () => { active = false; clearTimeout(timer); };
    }, [filter]);
    const update = patch => { setFilter(old => ({ ...old, page: 1, ...patch })); if (list.current) list.current.scrollTop = 0; };
    function closeProduct() {
      setSelected(null);
      requestAnimationFrame(() => activeButton.current?.focus());
    }
    const pieces = order.items.reduce((n, item) => n + Number(item.quantity), 0);
    return h('div', { className: 'lc-catalog' },
      h('header', { className: 'lc-catalog-head' },
        h('div', null, h('h2', null, '产品库'), h('span', null, data ? '共 ' + data.total.toLocaleString('zh-CN') + ' 条商品记录' : '商品目录')),
        h('div', { className:'lf-modal-actions' }, h('button', { className:'lf-button', onClick:showHistory }, '已开订单'),
          h('button', { className: 'lf-button primary', onClick: showCart }, '购物车（' + pieces + '）'))),
      status,
      selected ? h('section', { className: 'lc-catalog-detail', 'aria-label': '选择商品配置' },
        h('button', { className: 'lf-button', onClick: closeProduct, autoFocus: true }, '‹ 返回商品列表'),
        selected.images.length ? h(Gallery, { key: selected.id, product: selected, order }) :
          h('p', null, selected.name + ' · 这条记录暂无可用商品图。')) : null,
      h('div', { className: 'lc-catalog-list', hidden: !!selected, ref: list },
        h('div', { className: 'lc-catalog-filters' },
          h('input', { type: 'search', value: filter.q, placeholder: '搜索商品编码、型号、名称或参数', 'aria-label': '搜索产品库',
            onChange: e => update({ q: e.target.value }) }),
          [['type', '灯具类型', facets.types], ['style', '风格', facets.styles]].map(([key, label, values]) =>
            h('select', { key, value: filter[key], 'aria-label': label, onChange: e => update({ [key]: e.target.value }) },
              h('option', { value: '' }, '全部' + label), values.map(v => h('option', { key: v, value: v }, v)))),
          h('select', { value: filter.membership, 'aria-label': '目录范围', onChange: e => update({ membership: e.target.value }) },
            [['', '全部商品'], ['current', '当前目录'], ['history', '历史记录']].map(([v, t]) => h('option', { key: v, value: v }, t)))),
        !data ? h('p', { role: 'status' }, failure || '正在读取产品…', failure ? h('button', { onClick: () => update({}) }, '重试') : null) :
          !data.products.length ? h('p', null, '没有找到商品，请尝试其他编码或关键词。') :
          h(React.Fragment, null, h('div', { className: 'lc-catalog-grid' }, data.products.map(p =>
            h('article', { key: p.id, className: 'lc-catalog-tile', 'aria-label': p.model || p.code },
              h('button', { className: 'lc-catalog-open', title: '查看商品图片和详情', onClick: e => { activeButton.current = e.currentTarget; setSelected(p); } },
              h(Cover, { product: p }), h('span', { className: 'lc-catalog-caption' },
                h('strong', null, p.name?.replace(p.model, '').trim() || p.name || p.model || p.code),
                h('span', null, [p.model, p.code].filter(Boolean).join(' · ')),
                p.historical ? h('small', null, '历史记录') : null)),
              p.images.length ? h(ConfigurationPrice, { product: p, details: p.details, compact: true, order })
                : h('p', null, '暂无商品图，暂不能加入订单')))),
            h('nav', { className: 'lc-catalog-pages', 'aria-label': '商品分页' },
              h('button', { className: 'lf-button', disabled: data.page <= 1, onClick: () => update({ page: data.page - 1 }) }, '上一页'),
              h('span', null, data.page + ' / ' + data.pages),
              h('button', { className: 'lf-button', disabled: data.page >= data.pages, onClick: () => update({ page: data.page + 1 }) }, '下一页')))));
  };
}
