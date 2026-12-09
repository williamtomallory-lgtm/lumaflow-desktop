export function knowledgeChunks(text, extension, extraction = {}) {
  if (Array.isArray(extraction.chunks)) return extraction.chunks;
  if (extension === 'json') {
    const value = JSON.parse(text);
    if (value.kind === 'lumaflow-website-library-v1' && Array.isArray(value.products)) {
      if (value.products.length > 20000) throw new Error('Product catalog is too large');
      return value.products.flatMap((product, index) => {
        const prefix = `网站资料：${value.source_url}\n原始记录：${index + 1}\n产品型号：${product.model || '未记录'}\n商品编码：${product.product_code || '未记录'}\n采集日期：${product.capture_date || '未记录'}\n历史资料价格不代表当前可成交价格；空字段未补写。\n`;
        const raw = JSON.stringify(product);
        return (raw.match(/[\s\S]{1,1500}/g) || ['']).map((part, section) => ({ text: prefix + part,
          product_index: index, product_model: product.model || '', product_code: product.product_code || '', section }));
      });
    }
  }
  return text.split(/\n\s*\n/).reduce((chunks, paragraph) => {
    for (const part of paragraph.match(/[\s\S]{1,1600}/g) || []) {
      if (chunks.length && chunks.at(-1).text.length + part.length < 1600) chunks.at(-1).text += '\n\n' + part;
      else chunks.push({ text: part });
    }
    return chunks;
  }, []);
}

const aliases = [
  [/暖白(?:光|色)?|暖光/gu, '暖白光 暖光'], [/自然(?:白|光)|中性光/gu, '自然光 中性光'],
  [/正白(?:光|色)?|冷白(?:光|色)?/gu, '正白光 冷白光'],
  [/瓦(?:数)?/gu, 'w'], [/毫米/gu, 'mm'], [/厘米/gu, 'cm'],
];
function normalized(value) { return String(value || '').normalize('NFKC').toLowerCase().replace(/(\d)\s+(w|k|mm|cm)\b/gu, '$1$2'); }
function searchText(value) { let text = normalized(value); for (const [pattern, replacement] of aliases) text = text.replace(pattern, match => match + ' ' + replacement); return text; }

export function queryTerms(query) {
  const text = searchText(String(query).slice(0, 1800));
  const terms = new Map();
  for (const word of text.match(/[a-z0-9][a-z0-9._/-]*/g) || []) if (word.length > 1) terms.set(word, word.length > 4 ? 12 : 3);
  for (const phrase of text.match(/[\p{Script=Han}]+/gu) || []) {
    if (phrase.length > 1) terms.set(phrase, 15);
    for (let i = 0; i + 1 < phrase.length; i++) terms.set(phrase.slice(i, i + 2), 2);
    for (let i = 0; i + 2 < phrase.length; i++) terms.set(phrase.slice(i, i + 3), 4);
  }
  return [...terms.entries()].filter(([term]) => !['请问', '这个', '那个', '一下', '我们', '你们', '客户', '多少', '什么', '可以', '谢谢', '你好', '怎么', '是否', '能否', '告诉', '资料', '产品'].includes(term));
}

export function createKnowledgeSearch(state) {
  const agents = new Map();
  return (agentId, query, limit = 10, { customerContext = query, uniqueProducts = false } = {}) => {
    const documents = state.knowledge.filter(document => document.agent_id === Number(agentId) && document.extraction_status === 'ready');
    const current = documents.map(document => `${document.id}:${document.sha256}:${document.updated_at}:${document.customer_scope}:${document.usage_note}`).join('|');
    let cache = agents.get(Number(agentId));
    if (!cache || cache.stamp !== current || documents.some((doc, i) => doc !== cache.documents[i] || doc.chunks !== cache.chunks[i])) {
      cache = { stamp: current, documents, chunks: documents.map(doc => doc.chunks), results: new Map(), indexed: documents.flatMap(document => (document.chunks || knowledgeChunks(document.text || '', 'txt')).map((chunk, index) => ({ document, chunk, index,
        search: searchText(`${chunk.product_model || ''}\n${chunk.product_code || ''}\n${chunk.text}`), name: searchText(document.file_name), identity: normalized(`${chunk.product_model || ''} ${chunk.product_code || ''}`) }))) };
      agents.set(Number(agentId), cache);
      if (agents.size > 8) agents.delete(agents.keys().next().value);
    }
    const cacheKey = JSON.stringify([query, customerContext, limit, uniqueProducts]);
    if (cache.results.has(cacheKey)) return structuredClone(cache.results.get(cacheKey));
    const terms = queryTerms(query);
    const identifiers = normalized(query).match(/\b[a-z]{1,12}[-_.\/]?\d+[a-z0-9._\/-]*\b/gu) || [];
    const containsId = (text, id) => text.includes(id) && new RegExp('(^|[^a-z0-9])' + id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=$|[^a-z0-9])', 'u').test(text);
    const matches = cache.indexed.filter(({ document, search, identity }) => (!document.customer_scope || normalized(customerContext).trim() === normalized(document.customer_scope).trim())
      && (!identifiers.length || identifiers.some(id => containsId(search, id) || containsId(identity, id)))).map(({ document, chunk, index, search, name, identity }) => {
      const bodyScore = terms.reduce((sum, [term, weight]) => sum + (search.includes(term) ? weight : 0), 0);
      const score = bodyScore ? bodyScore + terms.reduce((sum, [term, weight]) => sum + (name.includes(term) ? weight * .15 : 0) + (identity.includes(term) ? weight * 3 : 0), 0) : 0;
      const { text, chunks, storage_name, ...metadata } = document;
      return { ...metadata, ...chunk, chunk_index: index, score, source_locator: chunk.sheet ? `${document.file_name} / ${chunk.sheet} / 第${chunk.row}行` : `${document.file_name} / ${chunk.product_model || '片段' + (index + 1)}` };
    }).filter(chunk => !String(query).trim() || (terms.length && chunk.score > 0)).sort((a, b) => b.score - a.score);
    const seen = new Set();
    const result = (uniqueProducts ? matches.filter(chunk => {
      if (chunk.product_index === undefined) return true;
      const key = chunk.id + ':' + chunk.product_index;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }) : matches).slice(0, Math.min(30, Math.max(1, limit)));
    cache.results.set(cacheKey, result);
    if (cache.results.size > 64) cache.results.delete(cache.results.keys().next().value);
    return structuredClone(result);
  };
}
