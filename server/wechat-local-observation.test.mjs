import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { handleReply } from './model-adapter.mjs';
import { localWechatObservation } from './wechat-local-observation.mjs';

const require = createRequire(import.meta.url);
const { headerRegion, readWechatHeader } = require('../client/native-wechat/wechat-header.cjs');
const { latestPlainText } = require('../client/native-wechat/wechat-plain-text.cjs');
const { rowsFromOCR } = require('../client/native-wechat/contacts-ocr.cjs');
const config = { provider: { baseUrl: 'http://127.0.0.1:31415/v1', model: 'auto:smart' } };
const rule = { reply_mode: 'allowlist', allow_titles: ['合成客户'] };
const context = { expected_wechat_title: '合成客户', local_page: {
  source: 'wechat_plain_text_ocr', decision: 'reply', conversation: '合 成客 户', query: '您好',
  message_context: { conversation_type: 'private' },
} };

function paint(image, x, y, width, height, rgb) {
  for (let row = y; row < y + height; row++) for (let col = x; col < x + width; col++) {
    image.data.set([...rgb, 255], (row * image.width + col) * 4);
  }
}

test('dark sidebar recognizes full titles and rejects visually truncated names', () => {
  const image = { width: 220, height: 240, data: Buffer.alloc(220 * 240 * 4) };
  paint(image, 0, 0, 220, 240, [34, 34, 34]);
  paint(image, 64, 34, 40, 15, [218, 218, 218]);
  paint(image, 64, 110, 40, 15, [218, 218, 218]);
  for (const x of [112, 117, 122]) paint(image, x, 121, 2, 2, [218, 218, 218]);
  const lines = [34, 110].map((y, i) => ({ words: [{ text: ['完整私聊', '被截断群'][i], x: 64, y, width: 40, height: 15 }] }));
  assert.deepEqual(rowsFromOCR(image, lines).map(row => row.title), ['完整私聊']);
});

test('the expanded header covers the narrow live layout and still requires the exact expected title', async () => {
  const image = { width: 896, height: 648, dpiScale: 1 };
  const layout = { chat: { x: .34375 } };
  const region = headerRegion(image, layout);
  assert.ok(region.x <= .276 && region.y <= .04 && region.y + region.height >= .105);
  const driver = { recognizeChatTitle: async () => '文件 传输 助手' };
  assert.equal((await readWechatHeader(driver, { image }, layout, '文件传输助手')).title, '文件 传输 助手');
  assert.deepEqual(await readWechatHeader(driver, { image }, layout, '其他会话'), { title: '', hadText: true });
});

test('a plain-text branch requires a leading neutral bubble and a clear remainder of the page', () => {
  const image = { width: 320, height: 250, data: Buffer.alloc(320 * 250 * 4) };
  const line = { text: '请问营业时间是什么？', words: [{ x: 65, y: 70, width: 104, height: 15 }] };
  for (const [background, bubble] of [[251, 231], [28, 56]]) {
    paint(image, 0, 0, 320, 250, [background, background, background]);
    paint(image, 52, 63, 132, 32, [bubble, bubble, bubble]);
    assert.equal(latestPlainText(image, [line], 1), line.text);
    assert.equal(latestPlainText(image, [{ ...line, text: '看上面那款' }], 1), '');
    paint(image, 163, 141, 120, 42, [25, 170, 95]);
    assert.equal(latestPlainText(image, [line], 1), '');
  }
});

test('verified local OCR can answer a known greeting without any visual inference', async () => {
  assert.equal(localWechatObservation('wechat', rule, context).query, '您好');
  assert.equal(localWechatObservation('wechat', { ...rule, known_chat_types: [{ title: '合成客户', type: 'group' }] }, context), null);
  assert.equal(localWechatObservation('wechat', rule, { ...context, expected_wechat_title: '另一个客户' }), null);
  assert.equal(localWechatObservation('wechat', { ...rule, deny_titles: ['合成客户'] }, context), null);
  const reply = await handleReply({ config, rule, requestBody: {
    local_context: context, input: [{ role: 'user', content: [
      { type: 'input_image', image_url: 'data:image/png;base64,c3ludGhldGlj' },
    ] }],
  }, retrieveKnowledge: async query => { assert.equal(query, '您好'); return []; } });
  assert.equal(reply.local_decision.contents[0].text, '您好，有什么可以帮您？');
});
