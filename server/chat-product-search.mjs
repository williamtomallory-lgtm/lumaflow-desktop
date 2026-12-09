import { createOrderPriceLookup } from './order-price-history.mjs';
import { createKnowledgeMedia } from './knowledge-media.mjs';
import { queryTerms } from './knowledge-index.mjs';

const normalize = value => String(value || '').normalize('NFKC').toLowerCase().trim();
const byImage = /图片|商品图|产品图|主图|详情图|实物图|历史截图|照片|图集|配图|找图|搜图|看图|发.{0,4}图|show.{0,20}(?:photo|image)/iu;
const productTopic = /商品|产品|灯|天昭|灯具|知识库|套餐/iu;
const roleRank = { gallery: 0, specification: 1, detail: 2, historical: 3 };

const cached = new WeakMap();
function featureText(value) {
  return normalize(value).replace(/圆(?=[-－型盘φΦ])|圆盘/g, '圆形').replace(/方(?=[-－型])/g, '方形').replace(/餐吊/g, '餐厅吊灯');
}
function fields(product) {
  const rows = [...(product.parameters || [])];
  for (const [name, value] of [['材质', product.material], ['颜色', product.color], ['光源', product.light_source]]) {
    if (value) rows.push({ name, value });
  }
  return rows.filter(item => item?.name && typeof item.value === 'string' && item.value.trim());
}
const typeRules = [
  ['套餐', /套餐/], ['吸顶灯', /吸顶/], ['风扇灯', /风扇|扇灯/], ['吊灯', /吊灯|餐吊|小吊/],
  ['壁灯', /壁灯/], ['台灯', /台灯/], ['落地灯', /落地/], ['过道灯', /过道/], ['楼梯灯', /楼梯/],
  ['筒灯／射灯', /筒灯|射灯|筒射/], ['轨道灯', /轨道/], ['灯带', /灯带/], ['线条灯', /线条灯/],
];
function lampTypes(category, name) {
  for (const value of [category, name]) {
    const types = typeRules.filter(([, pattern]) => pattern.test(value || '')).map(([label]) => label);
    if (types.length) return types;
  }
  const otherTypes = (category || '').split('/').filter(part => /灯|光源|驱动|开关面板|排气扇|浴霸/u.test(part));
  return otherTypes.length ? [...new Set(otherTypes)] : ['未标注'];
}
function catalog(document) {
  const saved = cached.get(document);
  if (saved && saved.text === document.text) return saved.rows;
  let products = [];
  try {
    const record = JSON.parse(document.text);
    if (record.kind === 'lumaflow-website-library-v1') products = record.products;
  } catch { /* Other knowledge documents are not product catalogs. */ }
  const rows = products.map((p, index) => {
    const parameters = fields(p);
    const historical = p.catalog_membership === 'historical_unmatched';
    const options = p.specification_options || (p.specifications?.length ? [{ name: '规格', values: p.specifications }] : []);
    const selection = p.selected_specs || p.selected_specification || '';
    const quotes = [{ spec: selection, price: p.display_price_cny, code: p.product_code, date: p.capture_date, unit: p.unit, historical },
      ...(p.additional_captures || []).filter(c => c.model === p.model).map(c => ({
        spec: c.selected_specification_text, price: c.display_price_cny, code: c.product_code, date: c.capture_date, unit: p.unit, historical: true
      }))].filter(q => Number.isFinite(q.price) && q.price > 0);
    return { index, code: p.product_code || '', model: p.model || '', name: p.name || '',
      identity: normalize(p.model), barcode: normalize(p.product_code), parameters, options, quotes,
      types: lampTypes(p.category, p.name), category: p.category, style: p.style, historical,
      fixed: normalize([p.name, p.category, p.style, ...parameters.map(i => i.value)].filter(Boolean).join(' ')),
      selected: featureText(selection),
      description: featureText([p.name, p.model, p.category, p.style, ...parameters.map(i => i.value),
        selection, ...options.flatMap(i => i.values || [])].filter(Boolean).join(' ')) };
  });
  const families = new Map();
  for (const row of rows) {
    const key = JSON.stringify([row.identity, row.name]);
    if (!families.has(key)) families.set(key, []);
    families.get(key).push(row);
  }
  cached.set(document, { text: document.text, rows, families });
  return rows;
}
export function productDetails(document, index, documents = [document]) {
  const rows = catalog(document), row = rows[index];
  if (!row) return null;
  const family = row.identity ? documents.filter(doc => doc.agent_id === document.agent_id && doc.customer_scope === document.customer_scope
    && doc.extraction_status === 'ready' && doc.file_name?.endsWith('.json')).flatMap(doc => {
      catalog(doc);
      return cached.get(doc).families.get(JSON.stringify([row.identity, row.name])) || [];
    }).filter(p => p !== row) : [];
  const quotes = [row, ...family].flatMap(p => p.quotes);
  return { style: row.style, category: row.category, historical: row.historical, options: row.options, parameters: row.parameters,
    quotes: [...new Map(quotes.map(q => [JSON.stringify(q), q])).values()] };
}
const preferenceGroups = [
  ['吸顶灯','吊灯','壁灯','台灯','落地灯','筒灯','射灯','灯带','吊扇灯'],
  ['新中式','现代简约','北欧','中古','轻奢','美式','法式','奶油','侘寂','工业风'],
  ['圆形','方形','长方','椭圆','环形','线条','花瓣','球形'],
  ['黑色','白色','木纹','金色','玻璃','水晶','黄铜','全铜','铁艺'],
];
const rooms = /客厅|卧室|餐厅|书房|玄关|走廊|厨房|阳台|卫生间/g;
function colloquial(q) {
  return q.replace(/圆圆的|圆的|圆盘/g,'圆形').replace(/方方的|方的/g,'方形').replace(/简单大方|简洁|简简单单|简约一点/g,'现代简约')
    .replace(/木头色|原木色/g,'木纹').replace(/睡房/g,'卧室').replace(/饭厅/g,'餐厅');
}
export function createChatProductSearch(store) {
  let media;
  return async function search(question) {
    const q = normalize(question);
    const codes = [...new Set(q.match(/(?<![a-z0-9])(?:(?:tzdp|bm|qwtc)\d[a-z0-9]*)(?![a-z0-9])/g) || [])];
    const explicit = q.match(/(?:商品编码|产品编码|货号)\s*[为是：:=#]?\s*([a-z0-9][a-z0-9_-]*)/i);
    if (explicit && !codes.includes(explicit[1])) codes.push(explicit[1]);
    const models = q.match(/(?<![a-z0-9])tz[-_][a-z0-9_-]+(?:[\p{Script=Han}]+)?\d*[a-z0-9-]*/gu) || [];
    const imageRequest = byImage.test(q);
    const words = colloquial(q);
    const negative = new Set();
    const positiveWords = words.replace(/(?:不要|排除|别选|不想要|不喜欢|不考虑)(?:那种)?(吸顶灯|吊灯|壁灯|水晶|玻璃|金色|黑色|白色|圆形|方形|轻奢|新中式)/g,
      (_, word) => { negative.add(word); return ' '; });
    const preferences = preferenceGroups.map(group => group.filter(word => positiveWords.includes(word))).filter(group => group.length);
    const spaces = positiveWords.match(rooms) || [];
    const shopping = /推荐|想找|想买|想要|找|搜|挑|选|看看|有没有|来几款|适合|想装|想换/.test(q);
    const identified = codes.length || models.length;
    if (!identified && (!(imageRequest || shopping) || !(productTopic.test(q) || spaces.length && preferences.length))) return;
    if (/维修|故障|怎么接线|怎么安装|导出|生成.{0,12}(?:文档|表格|报告|简报|图片|海报)|只要文字|不要图片|绘制|画一张|联网|网页搜索/.test(q)) return;
    if (identified && !(shopping || imageRequest || /参数|价格|报价|多少钱|尺寸|规格|功率/.test(q) || codes.includes(q) || models.includes(q))) return;
    const ceiling = Number(q.match(/(?:预算|不超|最多)\s*(?:不超过|在)?\s*(\d+)(?=元|块|以内|以下|[，,。\s]|$)/)?.[1] ||
      q.match(/(\d+)\s*(?:元|块)?(?:以内|以下)/)?.[1]) || null;
    const agent = store.selectedAgent?.('wechat');
    if (!agent) return;
    const terms = queryTerms(positiveWords.replace(/知识库|商品|产品|图片|主图|详情图|历史截图|照片|实物图|天昭|帮我|给我|搜一下|找一下|查一下|搜索|请问|找图/g, ' '));
    const matches = [];
    for (const doc of store.state.knowledge || []) {
      if (doc.agent_id !== agent.id || doc.customer_scope || doc.extraction_status !== 'ready' || !doc.file_name?.endsWith('.json')) continue;
      for (const row of catalog(doc)) {
        const exactCode = row.barcode && codes.includes(row.barcode);
        const exactModel = row.identity && q.includes(row.identity) && models.some(token => token === row.identity || token.startsWith(row.identity) && /^[\p{Script=Han}]/u.test(token.slice(row.identity.length)));
        if (codes.length && !exactCode || !codes.length && models.length && !exactModel) continue;
        const matched = preferences.flatMap(group => group.filter(word => row.description.includes(word)));
        if (!identified && (row.historical && !/历史|旧图/.test(q) || [...negative].some(word => row.description.includes(word))
          || preferences.some(group => !group.some(word => row.description.includes(word))))) continue;
        if (!identified && ceiling && !row.quotes.some(quote => quote.price <= ceiling &&
          !quote.historical && preferences.every(group => group.some(term => row.fixed.includes(term) || featureText(quote.spec).includes(term))))) continue;
        const namedRooms = (row.fixed + ' ' + row.selected).match(rooms) || [];
        if (!identified && spaces.length && namedRooms.length && !spaces.some(room => namedRooms.includes(room))) continue;
        const roomHits = spaces.filter(room => row.description.includes(room));
        const selectedHits = matched.filter(term => row.fixed.includes(term) || row.selected.includes(term));
        const pricedMatch = preferences.length && preferences.every(group => group.some(term => selectedHits.includes(term))) && row.quotes.length;
        const score = (pricedMatch ? 500 : 0) + 35 * selectedHits.length + terms.reduce((sum, [term, weight]) => sum + (row.description.includes(term) ? weight : 0), 0) + 50 * roomHits.length + 8 * matched.filter(term => row.fixed.includes(term)).length;
        if (exactCode || exactModel || score || (!preferences.length && /推荐.{0,4}灯/.test(q))) matches.push({ doc, row, score, reasons: [...matched.map(term => selectedHits.includes(term) ? term : '可选' + term), ...roomHits] });

      }
    }
    matches.sort((a, b) => b.score - a.score);
    const galleries = [];
    const wantedRole = /详情图/.test(q) ? 'detail' : /规格图/.test(q) ? 'specification' : 'gallery';
    media ??= createKnowledgeMedia(store.dataDirectory);
    for (const { doc, row, reasons } of matches) {
      if (!codes.length && row.model && galleries.some(g => g.model === row.model)) continue;
      const entries = await media.find(doc, { product_index: row.index, product_model: row.model, product_code: row.code });
      if (!entries.length) continue;
      if (/旧截图|历史截图/.test(q) && !entries.some(entry => entry.role === 'historical')) continue;
      const seen = new Set();
      const images = entries.flatMap(({ file, role }, i) => {
        if (seen.has(file)) return [];
        seen.add(file);
        return [{ role, route: `/local/knowledge/${doc.id}/products/${row.index}/images/${i}` }];
      });
      const rank = role => role === wantedRole ? -1 : roleRank[role] ?? 4;
      images.sort((a, b) => rank(a.role) - rank(b.role));
      galleries.push({ model: row.model, code: row.code, name: row.name, reasons, details: productDetails(doc, row.index, store.state.knowledge), images });
      if (galleries.length >= (codes.length ? Math.min(codes.length, 10) : 3)) break;
    }
    if (!galleries.length) return { text: '知识库里没有找到与这次查询匹配的商品图片。请核对商品编码或补充型号。' };
    const text = galleries.length === 1 ? '已找到对应商品。'
      : '按你的描述选出了 ' + galleries.length + ' 款。';
    return { text, productGalleries: galleries };
  };
}

export function createProductBrowser(store) {
  const orderPrices = createOrderPriceLookup(store.dataDirectory);
  const media = createKnowledgeMedia(store.dataDirectory);
  return async function browse(query) {
    const agentId = store.selectedAgent('wechat')?.id;
    const tokens = normalize(query.get('q')).split(/\s+/u).filter(Boolean);
    const membership = query.get('membership'), type = query.get('type'), style = query.get('style');
    const types = new Set(), styles = new Set();
    const matches = [];
    for (const doc of store.state.knowledge) {
      if (!agentId || doc.agent_id !== agentId || doc.customer_scope || doc.extraction_status !== 'ready' || !doc.file_name?.endsWith('.json')) continue;
      for (const row of catalog(doc)) {
        row.types.forEach(t => types.add(t));
        styles.add(row.style || '未标注');
        if (type && !row.types.includes(type) || style && (row.style || '未标注') !== style) continue;
        if (membership === 'current' && row.historical || membership === 'history' && !row.historical) continue;
        if (tokens.every(term => row.barcode.includes(term) || row.description.includes(term))) matches.push({ doc, row });
      }
    }
    const pageSize = 24;
    const pages = Math.max(1, Math.ceil(matches.length / pageSize));
    const page = Math.min(pages, Math.max(1, Math.floor(Number(query.get('page'))) || 1));
    const products = await Promise.all(matches.slice((page - 1) * pageSize, page * pageSize).map(async ({ doc, row }) => {
      const entries = await media.find(doc, { product_index: row.index, product_code: row.code, product_model: row.model });
      const base = '/local/knowledge/' + doc.id + '/products/' + row.index;
      const images = entries.map(({ role }, i) => ({ role, route: base + '/images/' + i }))
        .sort((a, b) => (roleRank[a.role] ?? 4) - (roleRank[b.role] ?? 4));
      return { id: base, code: row.code, model: row.model, name: row.name, historical: row.historical, category: row.category, details: { ...productDetails(doc, row.index, store.state.knowledge), sales: orderPrices(row) }, images };
    }));
    return { total: matches.length, page, pages, products,
      types: [...types].sort((a,b) => a.localeCompare(b,'zh-CN')), styles: [...styles].sort((a,b) => a.localeCompare(b,'zh-CN')) };
  };
}
