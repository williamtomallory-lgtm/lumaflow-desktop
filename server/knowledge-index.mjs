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

export function queryTerms(query) {
  const text = String(query).toLowerCase();
  const terms = new Map();
  for (const word of text.match(/[a-z0-9][a-z0-9._/-]*/g) || []) if (word.length > 1) terms.set(word, word.length > 4 ? 12 : 3);
  for (const phrase of text.match(/[\p{Script=Han}]+/gu) || []) {
    if (phrase.length > 1) terms.set(phrase, 15);
    for (let i = 0; i + 1 < phrase.length; i++) terms.set(phrase.slice(i, i + 2), 2);
    for (let i = 0; i + 2 < phrase.length; i++) terms.set(phrase.slice(i, i + 3), 4);
  }
  return [...terms.entries()];
}

export function createKnowledgeSearch(state) {
  let stamp = ''; let indexed = [];
  return (agentId, query, limit = 10, { customerContext = query } = {}) => {
    const documents = state.knowledge.filter(document => document.agent_id === Number(agentId) && document.extraction_status === 'ready');
    const current = documents.map(document => `${document.id}:${document.sha256}:${document.updated_at}`).join('|');
    if (current !== stamp) {
      stamp = current;
      indexed = documents.flatMap(document => (document.chunks || knowledgeChunks(document.text || '', 'txt')).map((chunk, index) => ({ document, chunk, index,
        search: `${document.file_name}\n${chunk.product_model || ''}\n${chunk.product_code || ''}\n${chunk.text}`.toLowerCase() })));
    }
    const terms = queryTerms(query);
    return indexed.filter(({ document }) => !document.customer_scope || String(customerContext).includes(document.customer_scope)).map(({ document, chunk, index, search }) => {
      const score = terms.reduce((sum, [term, weight]) => sum + (search.includes(term) ? weight : 0), 0);
      const { text, chunks, storage_name, ...metadata } = document;
      return { ...metadata, ...chunk, chunk_index: index, score, source_locator: chunk.sheet ? `${document.file_name} / ${chunk.sheet} / 第${chunk.row}行` : `${document.file_name} / ${chunk.product_model || '片段' + (index + 1)}` };
    }).filter(chunk => !terms.length || chunk.score > 0).sort((a, b) => b.score - a.score).slice(0, Math.min(30, Math.max(1, limit)));
  };
}
