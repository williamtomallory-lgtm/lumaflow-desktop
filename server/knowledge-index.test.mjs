import test from 'node:test';
import assert from 'node:assert/strict';
import { createKnowledgeSearch, knowledgeChunks } from './knowledge-index.mjs';

test('catalog indexing retains records without codes and repeats product identity across source segments', () => {
  const chunks = knowledgeChunks(JSON.stringify({ kind: 'lumaflow-website-library-v1', source_url: 'https://lumaflow-prototype.vercel.app/#knowledge',
    products: [{ model: 'A', product_code: '', description: '长'.repeat(4000) }, { model: 'B', product_code: 'code-b' }] }), 'json');
  assert.deepEqual([...new Set(chunks.map(chunk => chunk.product_index))], [0, 1]);
  assert(chunks.filter(chunk => chunk.product_model === 'A').length > 1);
  assert(chunks.every(chunk => chunk.text.includes('产品型号：' + chunk.product_model)));
});

test('Chinese questions retrieve matching product rows without splitting a source row', () => {
  const state = { knowledge: [{ id: 1, agent_id: 1, sha256: 'a', updated_at: 1, extraction_status: 'ready', file_name: '来源.xlsx', chunks: [
    { text: '型号：传奇款 功率30W 成品价18元 原始N7=18', sheet: '轨道灯', row: 7 },
    { text: '型号：其他款 功率20W 原始N8=99', sheet: '轨道灯', row: 8 },
  ] }] };
  const result = createKnowledgeSearch(state)(1, '请问传奇款30W在原始报价表里是多少');
  assert.equal(result[0].row, 7);
  assert.match(result[0].source_locator, /轨道灯.*第7行/);
  assert.match(result[0].text, /N7=18/);
});

test('customer-specific orders require the active conversation to match during automatic retrieval', () => {
  const search = createKnowledgeSearch({ knowledge: [{ id: 2, agent_id: 1, sha256: 'b', updated_at: 1, extraction_status: 'ready',
    customer_scope: '合成客户甲', file_name: '合成客户甲样品.xlsx', chunks: [{ text: '合成客户甲样品 私有价格资料' }] }] });
  assert.equal(search(1, '合成客户甲样品', 10, { customerContext: '其他客户' }).length, 0);
  assert.equal(search(1, '样品', 10, { customerContext: '合成客户甲' }).length, 1);
});
