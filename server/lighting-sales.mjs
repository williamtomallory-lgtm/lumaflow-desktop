const normalize = value => String(value ?? '').normalize('NFKC').trim();
const styles = ['现代简约', '新中式', '宋氏美学', '中古风', '轻奢', '北欧', '现代意式', '中式', '美式', '欧式', '工业风', '后现代'];
const spaces = ['客厅', '餐厅', '卧室', '玄关', '书房', '走廊', '厨房', '卫生间'];
const types = ['吊灯', '吸顶灯', '壁灯', '落地灯', '台灯', '筒灯', '射灯', '灯带'];
const bodyMaterials = { 铜材: /全铜|黄铜|铜材|铜制|铜灯|灯体.{0,4}铜|^铜$/u, 铁艺: /铁艺|灯体.{0,4}铁/u, 红木: /红木/u };
const shadeMaterials = { 玉石: /玉石/u, 玻璃: /玻璃/u };
const firstValue = (values, text) => values.find(value => value === '中式' ? /(?<!新)中式/u.test(text) : text.includes(value)) ?? '';

export function normalizeLightingEvidence(value) {
  if (!value || typeof value !== 'object') return {};
  const customerWords = typeof value.customer_words === 'string' ? normalize(value.customer_words).slice(0, 400) : '';
  const reference = ['room', 'product', 'unclear'].includes(value.reference) ? value.reference : '';
  return {
    ...(customerWords ? { customer_words: customerWords } : {}),
    ...(reference ? { reference, style_hint: styles.includes(value.style_hint) ? value.style_hint : '', space_hint: spaces.includes(value.space_hint) ? value.space_hint : '' } : {}),
  };
}

function chosenMaterial(values, text) {
  const clean = text.replace(/(?:不要|不考虑|排除|不想要|别用)\s*(?:全铜|黄铜|铜材|铜制|铁艺|红木|玉石|玻璃)/gu, '');
  const matched = Object.entries(values).filter(([, pattern]) => pattern.test(clean));
  return matched.length === 1 ? matched[0][0] : '';
}

export function planLightingReply(message, { earlier = '', evidence = {} } = {}) {
  const current = normalize(message);
  const previous = normalize(earlier);
  const fromImage = evidence.reference === 'room' || evidence.reference === 'product';
  const lighting = /灯具|照明|选灯|配灯|买灯|装灯|什么灯|哪种灯|哪款灯|推荐.{0,8}灯|灯体|灯罩|吊灯|吸顶灯|壁灯|射灯|筒灯|灯带/u;
  const preference = /新中式|现代简约|轻奢|北欧|宋式|宋氏|中古|红木|铁艺|全铜|黄铜|铜材|玉石|玻璃|材质|预算|风格|效果图|价位|入门|中档|高档|经济款|直接推荐|帮我选|都可以|没图|没有图|没有效果图/u;
  if (!current || /^(?:你好|您好|在吗|谢谢|收到|好的|OK)[。！!?？\s]*$/iu.test(current)) return null;
  if (/\b(?:TZ|BM)[-_A-Z0-9]*\d[A-Z0-9-]*\b/iu.test(current) || /\b[A-Z]{1,8}[-_]?\d+[A-Z0-9-]*\b.{0,16}(?:什么材质|尺寸|规格|多少钱|功率)/iu.test(current)
    || /退款|售后|维修|坏了|付款|收款|发货|(?:这款|这盏|这个型号).{0,12}(?:多少钱|价格|规格|功率|尺寸|是什么材质|用的什么材质)/u.test(current)) return null;
  if (!lighting.test(current) && !fromImage && !(preference.test(current) && lighting.test(previous))) return null;

  const facts = [current, previous];
  const read = select => facts.map(select).find(Boolean) || '';
  const saysNoPhoto = /(?:没有|没|暂无|不用|不方便发).{0,5}(?:效果图|实景图|参考图)|(?:^|[。！？\n])没图/u;
  const mode = /直接.{0,5}(?:推荐|给)|快速推荐|简单推荐|随便推荐|不用问|你挑|帮我(?:选|挑)|你看着选|按你的建议/u.test(current) ? 'quick'
    : /对比|比较|区别|怎么选|选一个|有哪几种|有什么选择|给.{0,4}选项|哪[个种款]好/u.test(current) ? 'choices' : 'guided';
  const rejectedStyles = styles.filter(value => new RegExp(`(?:不要|不考虑|排除|不想要)\\s*${value}`, 'u').test(current));
  const style = read(text => firstValue(styles.filter(value => !rejectedStyles.includes(value)), text));
  const space = read(text => firstValue(spaces, text));
  const type = read(text => firstValue(types, text));
  const currentMaterial = materials => chosenMaterial(materials, current) || (!Object.values(materials).some(pattern => pattern.test(current))
    && !/材质不限|都可以|随便/u.test(current) ? chosenMaterial(materials, previous) : '');
  const body = currentMaterial(bodyMaterials);
  const shade = currentMaterial(shadeMaterials);
  const budget = read(text => text.match(/(?:预算|价位|价位档)[：:是约大概在不超大\s]*(?:[¥￥]?\s*\d+(?:\.\d+)?(?:\s*[-~到至]\s*\d+(?:\.\d+)?)?\s*(?:元|块|千|万)?(?:以内|以下|左右)?|入门|经济|中档|高档|高端)/u)?.[0]
    || text.match(/\d+(?:\.\d+)?\s*(?:元|块|千|万)(?:以内|以下|左右|封顶|上下)|\b\d+\s*以内|入门款|经济款|中档|实惠|高档|高端/u)?.[0] || '');
  const reference = fromImage ? evidence.reference : saysNoPhoto.test(current) || saysNoPhoto.test(previous) ? 'declined' : evidence.reference || '';
  const styleHint = style ? '' : evidence.style_hint || '';
  const spaceHint = space ? '' : evidence.space_hint || '';
  const next = !style && !styleHint && !reference ? 'photo_or_style'
    : !style && !styleHint && reference !== 'room' ? 'style_or_space'
    : !body && !shade && !/材质不限|都可以|对材质没要求/u.test(facts.join('\n')) ? 'material'
    : !budget && !/预算不限|预算不定|按你推荐/u.test(facts.join('\n')) ? 'budget' : '';
  return { mode, next, style, styleHint, space, spaceHint, type, body, shade, budget: budget.trim(), reference };
}

export function lightingReplyInstructions(plan, hasCatalog) {
  if (!plan) return '';
  const nextSteps = {
    photo_or_style: '本轮用一两句开口，问有没有装修效果图或实景图，可顺带说没图也能按风格选。先不问装修进度或灯型。',
    style_or_space: '给两个能区分的风格方向，或者只问最影响推荐的安装空间。客户说没图后不要再索图。',
    material: '按需求用一条问题或两个选项区分灯体和灯罩。灯体可谈铜材、铁艺、红木，灯罩可谈玉石、玻璃；这些只是参考选项。',
    budget: '顺口问一盏灯的大致预算，客户不报数字时可让他选入门、中档或更讲究用料的方向。',
  };
  return [
    '【灯饰导购】像在微信接一句话，先回答客户已经问的事，通常用一到三句。需要澄清时只问一个最有用的点，已说过的条件直接沿用。少用客套和模板标题。',
    plan.mode === 'quick' ? '客户要快速推荐。直接给符合客户明确条件的首选；有同样符合条件的备选才补充。按已知条件说明理由，无需先提问。'
      : plan.mode === 'choices' ? '给两到三个简短、可对比的选项，让客户容易选。材料可分灯体和灯罩，不混为一谈。'
      : nextSteps[plan.next] || '条件已够，直接推荐合适的方向或有证据的款式。',
    '装修图只用于说明肉眼可见的空间、配色和大致风格，风格线索用“看起来偏”等说法。图看不清就说明，不能从图猜材质、尺寸或预算。',
    '按客户实际预算或档次选方向；材质与价格档次没有固定对应关系。如果目录资料只有整灯材质，不能当作灯体或灯罩的具体材质。选灯搭配建议可用条件式表达。',
    hasCatalog ? '只推荐下方候选中的完整型号，最多两款。具体造型、色彩、部件和规格只写资料明确记载的内容，资料不足时可按已知风格或类型解释为什么值得看。目录展示价仅用于内部筛选，聊天中不报该数字、不承诺库存或成交价。'
      : '当前没有已核实的具体型号。只说“可以优先找……”这类搭配方向，不把搭配说成现有商品。如果客户给了预算，只说明会按这个预算筛选，不保证任何方向或款式符合预算，不引导下单。',
    '<lighting_preferences>' + JSON.stringify(plan) + '</lighting_preferences>',
  ].join('\n');
}

const catalogKind = 'lumaflow-website-library-v1';
function budgetCeiling(budget) {
  const limit = budget.match(/(\d+(?:\.\d+)?)(?:\s*[-~到至]\s*(\d+(?:\.\d+)?))?\s*(万|千|元|块)?\s*(?:以内|以下|封顶)$/u);
  if (!limit) return null;
  return Number(limit[2] || limit[1]) * ({ 万: 10000, 千: 1000 }[limit[3]] || 1);
}

export function createLightingCatalogSearch(state) {
  const cache = new WeakMap();
  function indexed(document) {
    if (cache.has(document) && cache.get(document).text === document.text) return cache.get(document).rows;
    let rows = [];
    try {
      const library = JSON.parse(document.text);
      if (library.kind === catalogKind && Array.isArray(library.products)) {
        rows = library.products.flatMap((product, index) => {
          if (product?.catalog_membership !== 'current' || !product.model || !product.product_code || !product.raw_record
            || !Array.isArray(product.evidence) || !product.evidence.length || !/交叉核对|交叉验证/u.test(product.review_status || '')) return [];
          const materials = (Array.isArray(product.parameters) ? product.parameters : []).filter(field => /材质/u.test(field?.name || '') && field.value)
            .map(field => ({ name: normalize(field.name), value: normalize(field.value) }));
          const { name, model, product_code, style, category, display_price_cny } = product;
          return [{ product: { name, model, product_code, style, category, display_price_cny }, index, materials }];
        });
      }
    } catch {}
    cache.set(document, { text: document.text, rows });
    return rows;
  }
  return (agentId, plan, customerContext) => {
    if (!plan || !(plan.style || plan.styleHint || plan.type || plan.body || plan.shade || plan.space || plan.spaceHint)) return [];
    if (plan.mode === 'choices') return [];
    if (plan.mode === 'guided' && (plan.next === 'photo_or_style' || plan.next === 'style_or_space')) return [];
    const style = plan.style || plan.styleHint;
    const space = plan.space || plan.spaceHint;
    const compatibleTypes = { 客厅: ['吊灯', '吸顶灯'], 餐厅: ['吊灯'], 卧室: ['吸顶灯', '壁灯'], 玄关: ['吸顶灯', '筒灯'] }[space] || [];
    const max = budgetCeiling(plan.budget);
    const found = [];
    const seen = new Set();
    for (const document of state.knowledge || []) {
      if (document.agent_id !== Number(agentId) || document.extraction_status !== 'ready' || !document.text?.startsWith('{')
        || !document.text.slice(0, 160).includes(catalogKind)
        || document.customer_scope && normalize(document.customer_scope) !== normalize(customerContext)) continue;
      for (const { product, index, materials } of indexed(document)) {
        const label = [product.category, product.name].join(' ');
        if (style && product.style !== style || plan.type && !label.includes(plan.type)) continue;
        if (!plan.type && compatibleTypes.length && !compatibleTypes.some(type => label.includes(type))) continue;
        if (max !== null && (!Number.isFinite(product.display_price_cny) || product.display_price_cny <= 0 || product.display_price_cny > max)) continue;
        const includes = (component, material) => {
          if (!material) return true;
          const specific = materials.filter(field => component.test(field.name));
          const relevant = specific.length ? specific : materials.filter(field => /^材质(?:工艺)?$/u.test(field.name));
          return relevant.some(field => material === '铜材' ? /全铜|黄铜|铜材|^铜$/u.test(field.value) : field.value.includes(material));
        };
        if (!includes(/灯体|灯身|主体|灯架/u, plan.body) || !includes(/灯罩/u, plan.shade)) continue;
        if (seen.has(product.model)) continue;
        seen.add(product.model);
        const source = document.file_name + ' / 原始记录 ' + (index + 1);
        const details = [
          '天昭当前目录候选',
          '产品型号：' + product.model,
          '商品编码：' + product.product_code,
          '名称：' + (product.name || product.model),
          '分类：' + (product.category || '未标注'),
          '目录风格：' + (product.style || '未标注'),
          ...materials.map(field => field.name + '：' + field.value),
          '仅为目录参考，价格与库存需另行确认；部位未标明的材质不可推断。',
        ];
        found.push({ id: document.id, file_name: document.file_name, source_locator: source, chunk_index: index, product_model: product.model,
          text: details.join('\n'), score: Number(Boolean(product.style && style)) + Number(Boolean(plan.type)) });
        if (found.length === 2) return found;
      }
    }
    return found;
  };
}
