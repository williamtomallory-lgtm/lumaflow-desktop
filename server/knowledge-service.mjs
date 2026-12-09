import { productDetails } from './chat-product-search.mjs';
import path from 'node:path';
import { readFile, unlink } from 'node:fs/promises';
import { knowledgeChunks } from './knowledge-index.mjs';
import { createKnowledgeMedia } from './knowledge-media.mjs';

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
export function publicKnowledge(document) {
  const { text, chunks, storage_name, ...metadata } = document;
  return { ...metadata, product_count: new Set((chunks || []).filter(chunk => chunk.product_index !== undefined).map(chunk => chunk.product_index)).size };
}
export function createKnowledgeService({ store, extractDocument }) {
  const { state } = store;
  const media = createKnowledgeMedia(store.dataDirectory);
  const filePath = document => {
    if (!/^[a-f0-9-]{36}\.[a-z0-9]{1,12}$/i.test(document.storage_name)) throw fail('原件路径无效');
    return path.join(store.dataDirectory, 'files', document.storage_name);
  };
  return { async handle({ pathname, method, query, body = {} }) {
    if (pathname === '/local/knowledge' && method === 'GET') {
      const agentId = Number(query.get('agent_id'));
      const documents = state.knowledge.filter(document => !agentId || document.agent_id === agentId);
      const keyword = String(query.get('query') || '').trim();
      return { data: { documents: documents.map(publicKnowledge), agents: state.agents.map(agent => ({ id: agent.id, name: agent.name })),
        matches: keyword && agentId ? store.searchKnowledge(agentId, keyword, 20, { uniqueProducts: true }) : [],
        summary: { documents: documents.length, products: documents.reduce((sum, document) => sum + publicKnowledge(document).product_count, 0),
          chunks: documents.reduce((sum, document) => sum + (document.chunk_count || 0), 0), worksheets: documents.reduce((sum, document) => sum + (document.sheet_count || 0), 0) } } };
    }
    const match = pathname.match(/^\/local\/knowledge\/(\d+)(?:\/(preview|original|reindex)|\/products\/(\d+)\/(?:images\/(\d+)|details))?$/);
    if (!match) throw fail('资料接口不存在', 404);
    const document = state.knowledge.find(item => item.id === Number(match[1]));
    if (!document) throw fail('资料不存在或已被移除', 404);
    const operation = match[2];
    if (match[3] !== undefined) {
      if (method !== 'GET') throw fail('不支持此图片操作', 405);
      const chunk = (document.chunks || []).find(item => item.product_index === Number(match[3]));
      const images = await media.find(document, chunk);
      if (match[4] === undefined) {
        if (!images.length) throw fail('未找到对应的商品。', 404);
        return { data: productDetails(document, Number(match[3]), state.knowledge) };
      }
      return media.read(images[Number(match[4])]);
    }
    if (method === 'GET' && operation === 'original') return { bytes: await readFile(filePath(document)), contentType: 'application/octet-stream', fileName: document.file_name };
    if (method === 'GET' && operation === 'preview') {
      const chunks = document.chunks || [];
      const chunkIndex = query.get('chunk');
      const focus = /^\d+$/.test(chunkIndex || '') ? chunks[Number(chunkIndex)] : undefined;
      if (focus?.product_index !== undefined) {
        const images = await media.find(document, focus);
        const productChunks = chunks.flatMap((chunk, index) => chunk.product_index === focus.product_index ? [{ ...chunk, index }] : []);
        return { data: { document: publicKnowledge(document), chunks: productChunks, product: {
          model: focus.product_model, code: focus.product_code,
          images: images.map(({ role }, index) => ({ role, route: `/local/knowledge/${document.id}/products/${focus.product_index}/images/${index}` })),
        } } };
      }
      const page = focus ? Math.floor(Number(chunkIndex) / 12) + 1 : Math.max(1, Number(query.get('page')) || 1);
      const selected = chunks.slice((page - 1) * 12, page * 12);
      return { data: { document: publicKnowledge(document), page, pages: Math.max(1, Math.ceil(chunks.length / 12)), chunks: selected.map((chunk, index) => ({ ...chunk, index: (page - 1) * 12 + index })) } };
    }
    if (method === 'POST' && operation === 'reindex') {
      const extension = path.extname(document.file_name).slice(1).toLowerCase();
      let text; let extraction = { method: 'UTF-8文本读取', limitations: [] };
      if (Object.hasOwn(document, 'image_description')) {
        text = [document.file_name, document.image_description].filter(Boolean).join('\n');
        extraction = { method: '图片文件名与人工说明', limitations: [] };
      } else if (['xlsx', 'docx', 'pdf', 'pptx', 'rtf'].includes(extension)) {
        extraction = await extractDocument(filePath(document), extension); text = extraction.text;
        if (extraction.chunks) extraction.chunks = extraction.chunks.map(chunk => ({ ...chunk, text: chunk.text.replace('原始文件：' + document.storage_name, '原始文件：' + document.file_name) }));
      } else {
        text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(filePath(document)));
        if (extension === 'json') text = JSON.stringify(JSON.parse(text), null, 2);
      }
      const chunks = knowledgeChunks(text, extension, extraction);
      Object.assign(document, { text, chunks, chunk_count: chunks.length, extraction_method: extraction.method,
        extraction_limitations: extraction.limitations, updated_at: Date.now() / 1000,
        extraction_status: text.trim() ? 'ready' : 'empty', index_status: text.trim() ? 'ready' : 'empty', status: text.trim() ? 'ready' : 'empty' });
      store.save();
      return { data: { document: publicKnowledge(document) }, message: '已重新读取原件并建立索引' };
    }
    if (method === 'DELETE' && !operation) {
      // Keep the original if deletion fails; remove metadata only after the file operation succeeds.
      await unlink(filePath(document)).catch(error => { if (error.code !== 'ENOENT') throw error; });
      state.knowledge = state.knowledge.filter(item => item.id !== document.id); store.save();
      return { data: { removed: document.id }, message: '资料已从知识库移除' };
    }
    throw fail('不支持此资料操作', 405);
  } };
}
