import test from 'node:test';
import assert from 'node:assert/strict';
import guard from '../client/native-wechat/draft-guard.cjs';
const { samePendingText, verifyWechatDraft } = guard;
const decision = { conversation: '小号', incomingSummary: '你好' };
const observation = { decision: 'reply', conversation: '小号', query: '你好', message_context: { conversation_type: 'private' } };
test('visual-only recovery requires the same private chat and the same complete text, never media or group summaries', () => {
  assert.equal(samePendingText(decision, observation), true);
  for (const next of [{ ...observation, decision: 'no_reply' }, { ...observation, query: '你好\n加一条新消息' }, { ...observation, conversation: '另一个人' }, { ...observation, query: '[图片]' }, { ...observation, message_context: { conversation_type: 'group' } }]) assert.equal(samePendingText(decision, next), false);
  assert.equal(samePendingText({ conversation: '小号', incomingSummary: '[图片]' }, { ...observation, query: '[图片]' }), false);
});
const frame = () => ({ png: Buffer.from('fixture'), image: { width: 100, height: 100, header: 'same' }, window: { handle: 'one' } });
function setup() {
  return { driver: { platform: 'wechat', capture: async () => frame() }, agent: { observe: async () => observation }, ensureActive() {}, visual: { layout: () => ({ messages: { x: 0, y: 10, width: 100, height: 60 } }), hasComposer: () => true, difference: () => 0 } };
}
const fingerprint = image => image.header;
test('an unchanged fresh capture after transcription permits a reply without generating a second draft', async () => {
  const result = await verifyWechatDraft(setup(), decision, frame(), frame(), 1, fingerprint);
  assert.equal(result.current, true); assert.equal(result.reason, 'visual_change_only'); assert.equal(result.metrics.semantic_recheck, true);
});
test('conversation switches, new messages during verification and unavailable observation remain blocked', async () => {
  const runtime = setup(), other = frame(); other.image.header = 'other';
  assert.equal((await verifyWechatDraft(runtime, decision, frame(), other, 1, fingerprint)).reason, 'conversation_changed');
  runtime.visual.difference = () => .01; assert.equal((await verifyWechatDraft(runtime, decision, frame(), frame(), 1, fingerprint)).current, false);
  runtime.agent.observe = async () => { throw Error('offline'); }; assert.equal((await verifyWechatDraft(runtime, decision, frame(), frame(), 1, fingerprint)).reason, 'verification_unavailable');
});
test('stop during semantic verification cannot resume the old send', async () => {
  const runtime = setup(); runtime.ensureActive = () => { throw Error('stopped'); };
  await assert.rejects(verifyWechatDraft(runtime, decision, frame(), frame(), 1, fingerprint), /stopped/);
});
