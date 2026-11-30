import assert from 'node:assert/strict';
import test from 'node:test';
import { deduplicateLegacyMessages } from './legacy-message-dedup.mjs';
import { createInboxService } from './inbox-service.mjs';

const baseSummary = '马鲁斯：好\n马鲁斯：vibe coding不烦躁了，力量训练不无聊了\n马鲁斯：和我想的一模一样';
const ocrVariant = '马鲁斯：好\n马鲁斯：vibe coding不烦躁了，力量训练不无聊了\n@克莱尔的红薯 的笔记 110人分享\n小红书\n马鲁斯：和我想的一模一样';
const completeVariant = '马鲁斯：好\n马鲁斯：vibe coding不烦躁了，力量训练不无聊了\n@克莱尔的红薯 的笔记 110人分享\n小红书\n第一个发现 vibe coding 自测评估的人\n马鲁斯：和我想的一模一样';
const inlineShareVariant = '马鲁斯：好\n马鲁斯：vibe coding不烦躁了，力量训练不无聊了（分享小红书笔记）\n马鲁斯：和我想的一模一样';
const splitShareVariant = '马鲁斯：好\n马鲁斯：vibe coding不烦躁了，力量训练不无聊了\n@克莱尔的红薯 的笔记 110人分享\n小红书\n马鲁斯：和我想的一模一样';

const record = (id, occurredAt, incomingSummary, overrides = {}) => ({
  id,
  model_request_id: id,
  platform: 'wechat',
  account_label: 'William',
  conversation_title: '小号、马鲁斯、灯饰照明 袁生13250... (8)',
  incoming_summary: incomingSummary,
  retrieval_query: '',
  draft_text: '',
  decision: 'no_reply',
  occurred_at: occurredAt,
  message_context: { conversation_type: 'group', sender_names: ['马鲁斯'], mentioned_names: [] },
  ...overrides,
});

function storeWith(requests, extras = {}) {
  let saves = 0;
  const state = { requests, executions: [], memories: [], ...extras };
  return { state, get saves() { return saves; }, save() { saves += 1; } };
}

test('replies can schedule cleanup without scanning until an inbox read needs it', () => {
  const store = storeWith([]);
  const inbox = createInboxService({ store });
  store.state.requests.push(record('first', 1000, baseSummary), record('second', 1060, ocrVariant), record('third', 1110, completeVariant));
  inbox.scheduleCleanup();
  inbox.scheduleCleanup();
  assert.equal(store.saves, 0);
  assert.equal(store.state.requests[0].incoming_summary, baseSummary);
  const cleanup = inbox.handle({ pathname: '/local/inbox/deduplicate', method: 'GET' });
  assert.equal(cleanup.removedIncoming, 2);
  assert.equal(store.saves, 1);
  inbox.flushCleanup();
  assert.equal(store.saves, 1);
});

test('dry-run plans only the legacy OCR replay batch and leaves state untouched', () => {
  const requests = [
    record('dup-1', 1000, baseSummary),
    record('dup-2', 1060, ocrVariant),
    record('dup-3', 1110, completeVariant),
    record('new-last', 1170, '马鲁斯：好\n马鲁斯：vibe coding不烦躁了，力量训练不无聊了\n马鲁斯：今天晚上继续聊。'),
  ];
  const store = storeWith(requests);
  const before = structuredClone(store.state);
  const result = deduplicateLegacyMessages(store, { dryRun: true });
  assert.equal(result.dryRun, true);
  assert.equal(result.removedIncoming, 2);
  assert.equal(result.affectedConversations, 1);
  assert.deepEqual(result.duplicates.map(item => ({ requestId: item.requestId, keptRequestId: item.keptRequestId, part: item.part })), [
    { requestId: 'dup-1', keptRequestId: 'dup-3', part: 'incoming' },
    { requestId: 'dup-2', keptRequestId: 'dup-3', part: 'incoming' },
  ]);
  assert.deepEqual(store.state, before);
  assert.equal(store.saves, 0);
});

test('mutation hides only duplicate incoming parts, keeps canonical/new/reply/audit data, invalidates memory, and is idempotent', () => {
  const requests = [record('dup-1', 1000, baseSummary), record('dup-2', 1060, ocrVariant), record('dup-3', 1110, completeVariant), record('new-last', 1170, '马鲁斯：好\n马鲁斯：vibe coding不烦躁了，力量训练不无聊了\n马鲁斯：今天晚上继续聊。')];
  requests.push(record('with-draft', 1300, completeVariant, { draft_text: '保留的回复草稿', decision: 'reply' }));
  const execution = { request_id: 'with-receipt', result: 'sent' };
  requests.push(record('with-receipt', 1400, completeVariant));
  const store = storeWith(requests, { executions: [execution], memories: [{ platform: 'wechat', conversation_title: requests[0].conversation_title, summary: '旧摘要' }, { platform: 'wechat', conversation_title: '别的群', summary: '不应失效' }] });
  const result = deduplicateLegacyMessages(store);
  assert.equal(result.removedIncoming, 2);
  assert.equal(store.saves, 1);
  assert.equal(store.state.requests.find(row => row.id === 'dup-1').incoming_summary, '');
  assert.equal(store.state.requests.find(row => row.id === 'dup-1').retrieval_query, '');
  assert.deepEqual(store.state.deletedMessageParts['dup-1'], ['incoming']);
  assert.equal(store.state.requests.find(row => row.id === 'dup-3').incoming_summary, completeVariant);
  assert.equal(store.state.requests.find(row => row.id === 'new-last').incoming_summary.includes('今天晚上继续聊'), true);
  assert.equal(store.state.requests.find(row => row.id === 'with-draft').draft_text, '保留的回复草稿');
  assert.equal(store.state.requests.find(row => row.id === 'with-receipt').incoming_summary, completeVariant);
  assert.deepEqual(store.state.executions, [execution]);
  assert.equal(store.state.memories[0].invalidated_by_deletion, true);
  assert.equal(store.state.memories[1].invalidated_by_deletion, undefined);
  const second = deduplicateLegacyMessages(store);
  assert.equal(second.removedIncoming, 0);
  assert.equal(store.saves, 1);
});

test('matches inline versus split share-card OCR through a long anchor prefix, but keeps a newly appended final line', () => {
  const requests = [
    record('share-inline', 1500, inlineShareVariant),
    record('share-split', 1560, splitShareVariant),
    record('share-complete', 1620, completeVariant),
    record('share-new-message', 1680, '马鲁斯：好\n马鲁斯：vibe coding不烦躁了，力量训练不无聊了\n@克莱尔的红薯 的笔记 110人分享\n马鲁斯：今天晚上继续聊。'),
  ];
  const store = storeWith(requests);
  const result = deduplicateLegacyMessages(store, { dryRun: true });
  assert.equal(result.removedIncoming, 2);
  assert.deepEqual(result.duplicates.map(item => item.requestId), ['share-inline', 'share-split']);
  assert.equal(result.duplicates.every(item => item.keptRequestId === 'share-complete'), true);
  assert.equal(store.state.requests.find(row => row.id === 'share-new-message').incoming_summary.includes('今天晚上继续聊'), true);
  assert.equal(store.saves, 0);
});

test('preserves short greetings, different displayed times, cross-account/type, sent receipts, drafts, and observed_only rows', () => {
  const requests = [
    record('short-1', 2000, '马鲁斯：你好'),
    record('short-2', 2060, '马鲁斯：你好'),
    record('short-3', 2120, '马鲁斯：你好'),
    record('time-1', 2200, baseSummary, { displayed_message_time: '10:00' }),
    record('time-2', 2260, ocrVariant, { displayed_message_time: '10:01' }),
    record('time-3', 2320, completeVariant, { displayed_message_time: '10:02' }),
    record('other-account-1', 2400, baseSummary, { account_label: '接待B', conversation_title: '另一个群A (1)' }),
    record('other-account-2', 2460, ocrVariant, { account_label: '接待B', conversation_title: '另一个群B (1)' }),
    record('other-account-3', 2520, completeVariant, { account_label: '接待B', conversation_title: '另一个群C (1)' }),
    record('private-1', 2600, baseSummary, { conversation_title: '马鲁斯私聊', message_context: { conversation_type: 'private', sender_names: ['马鲁斯'], mentioned_names: [] } }),
    record('private-2', 2660, ocrVariant, { conversation_title: '马鲁斯私聊', message_context: { conversation_type: 'private', sender_names: ['马鲁斯'], mentioned_names: [] } }),
    record('private-3', 2720, completeVariant, { conversation_title: '马鲁斯私聊', message_context: { conversation_type: 'private', sender_names: ['马鲁斯'], mentioned_names: [] } }),
    record('sent-1', 2800, baseSummary),
    record('sent-2', 2860, ocrVariant),
    record('sent-3', 2920, completeVariant),
    record('sent-4', 2980, completeVariant),
    record('draft-1', 3000, baseSummary, { draft_text: '不能删除这条来信的回复草稿' }),
    record('draft-2', 3060, ocrVariant, { draft_text: '不能删除这条来信的回复草稿' }),
    record('draft-3', 3120, completeVariant, { draft_text: '不能删除这条来信的回复草稿' }),
    record('observed-1', 3200, baseSummary, { observed_only: true }),
    record('observed-2', 3260, ocrVariant, { observed_only: true }),
    record('observed-3', 3320, completeVariant, { observed_only: true }),
  ];
  const store = storeWith(requests, { executions: [{ request_id: 'sent-2', result: 'sent' }] });
  const result = deduplicateLegacyMessages(store);
  assert.equal(result.removedIncoming, 0);
  assert.equal(store.saves, 0);
  assert.equal(store.state.deletedMessageParts, undefined);
  assert.equal(store.state.requests.every(row => row.incoming_summary), true);
});

test('requires a contiguous nearby burst and rolls back all memory/state changes if save fails', () => {
  const requests = [record('late-1', 4000, baseSummary), record('late-2', 4121, ocrVariant), record('late-3', 4242, completeVariant)];
  const store = storeWith(requests);
  assert.equal(deduplicateLegacyMessages(store).removedIncoming, 0, '120 秒边界不应视为连续近邻');

  const rollbackRequests = [record('roll-1', 5000, baseSummary), record('roll-2', 5060, ocrVariant), record('roll-3', 5120, completeVariant)];
  const rollbackStore = storeWith(rollbackRequests, { memories: [{ platform: 'wechat', conversation_title: rollbackRequests[0].conversation_title, summary: '旧摘要' }] });
  const before = structuredClone(rollbackStore.state);
  rollbackStore.save = () => { throw new Error('disk failed'); };
  assert.throws(() => deduplicateLegacyMessages(rollbackStore), /disk failed/);
  assert.deepEqual(rollbackStore.state, before);
});
