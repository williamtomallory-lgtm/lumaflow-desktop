import assert from 'node:assert/strict';
import test from 'node:test';
import { handleReply } from './model-adapter.mjs';
import { quickInklingReply } from './local-inkling-quick-reply.mjs';

const code = 'tzdp423456';
const product = 'LF-套餐9001';
const config = { provider: { baseUrl: 'http://127.0.0.1:18080/v1', model: 'inkling-2-mini-ud-q4-k-m' } };
const title = '合成测试客户';
const question = `商品编码 ${code} 对应的产品型号是什么？`;
const source = { id: 'catalogue', product_index: 1, product_code: code, product_model: product, text: `产品型号：${product}\n商品编码：${code}` };

test('a synthetic exact product lookup returns the indexed model without a second model call', async () => {
  const result = await handleReply({
    requestBody: {
      local_context: { conversation_title: title, operation_mode: 'assisted' },
      messages: [{ role: 'user', content: JSON.stringify({ conversation: title, message: question, chat_type: 'private' }) }],
    },
    customerMessage: question, config, retrieveKnowledge: () => [source],
    signal: AbortSignal.timeout(100),
  });
  assert.equal(result.local_timing.model_ms, 0);
  assert.equal(result.local_timing.direct_reply, true);
  assert.equal(result.local_retrieval.sources[0].id, 'catalogue');
  assert.match(result.local_decision.contents[0].text, /LF-套餐9001/u);
  assert.equal(result.local_control.actions_executed, false);
});

test('group messages, ambiguous products and custom instructions fall through', () => {
  const args = {
    config, platform: 'wechat', agent: {}, localContext: {}, customerMessage: undefined,
    messages: [], retrieval: { decision: 'reply', query: question, message_context: { conversation_type: 'private' } },
    title, question, knowledge: [source],
  };
  assert.equal(quickInklingReply(args).decision, 'reply');
  assert.equal(quickInklingReply({ ...args, retrieval: { ...args.retrieval, message_context: { conversation_type: 'group' } } }), null);
  assert.equal(quickInklingReply({ ...args, knowledge: [source, { ...source, product_model: 'CONFLICT99' }] }), null);
  assert.equal(quickInklingReply({ ...args, agent: { reply_policy: { extra_prompt: '型号人工复核' } } }), null);
  assert.equal(quickInklingReply({ ...args, question: question + '也查价格', retrieval: { ...args.retrieval, query: question + '也查价格' } }), null);
});
