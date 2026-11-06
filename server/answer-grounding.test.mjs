import test from 'node:test';
import assert from 'node:assert/strict';
import { groundReply } from './answer-grounding.mjs';
const reply = text => ({ decision: 'reply', contents: [{ type: 'text', text }] });
const hours = [{ text: '营业时间为周一至周五09:00至17:00。' }];
test('unsupported holiday and appointment clauses are removed without a second model call', () => {
  const result = groundReply(reply('我们这边营业时间是周一至周五 9:00 至17:00，周末及节假日休息。如有紧急事项可提前预约。'), hours);
  assert.equal(result.decision.contents[0].text, '我们这边营业时间是周一至周五 9:00 至17:00。'); assert.equal(result.removed, 2);
});
test('unsupported commercial numbers do not become product facts or quotes', () => {
  assert.match(groundReply(reply('单价38元。'), [{ text: '单价18元' }]).decision.contents[0].text, /核实/);
  assert.equal(groundReply(reply('我们这款30W。'), [{ text: '功率30 W' }]).removed, 0);
  assert.equal(groundReply(reply('提供两年质保。'), [{ text: '此产品提供两年质保' }]).removed, 0);
});
test('requests to confirm missing facts and ordinary greetings remain usable', () => {
  for (const text of ['库存需要核实。', '请问需要什么安装方式？', '我们这边先确认一下交期。', '您好！']) assert.equal(groundReply(reply(text), []).removed, 0);
});
