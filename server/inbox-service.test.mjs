import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createStore } from './store.mjs';
import { createInboxService, conversationIdentity } from './inbox-service.mjs';
import { parseDecision } from './model-adapter.mjs';
import { createLocalServer } from './app-server.mjs';
import http from 'node:http';

const record = (id, values = {}) => ({ id, model_request_id: id, platform: 'wechat', account_label: '接待A', conversation_title: '客户同名', incoming_summary: '合成来信', draft_text: '合成草稿', decision: 'reply', occurred_at: 100, message_context: { conversation_type: 'private', sender_names: ['发言人A'], mentioned_names: [] }, ...values });
const service = requests => createInboxService({ store: { state: { requests, executions: [] }, save() {} } });

test('one contact keeps all reception records when account, visual identity and classification become available', () => {
  const records = [
    record('old', { account_label: '', conversation_external_id: 'same-header', message_context: undefined, occurred_at: 90 }),
    record('title-only', { message_context: undefined, occurred_at: 100 }),
    record('identified', { conversation_external_id: 'same-header', occurred_at: 110 }),
    record('later', { conversation_external_id: 'same-header', message_context: undefined, occurred_at: 120 }),
  ];
  const state = { requests: records, executions: [{ request_id: 'identified', result: 'sent' }], conversationLabels: { [conversationIdentity(records[2])]: { customerName: '已关联公司', kind: 'private', updatedAt: 10 } } };
  const original = JSON.stringify(records), inbox = createInboxService({ store: { state, save() {} } });
  const [row] = inbox.conversations(); assert.equal(inbox.conversations().length, 1);
  assert.equal(row.id, conversationIdentity(records[0])); assert.equal(row.accountLabel, '接待A');
  assert.equal(row.kind, 'private'); assert.equal(row.customerName, '已关联公司');
  assert.deepEqual(row.records.map(item => item.id), ['old', 'title-only', 'identified', 'later']);
  assert.equal(row.records[2].replyState, 'sent'); assert.equal(JSON.stringify(records), original);
  const get = alias => inbox.handle({ pathname: '/local/inbox/' + alias, method: 'GET', query: new URLSearchParams() });
  assert.equal(get(conversationIdentity(records[2])).totalRecords, 4);
  inbox.handle({ pathname: '/local/inbox/' + row.id, method: 'DELETE', query: new URLSearchParams(), body: { recordId: 'title-only' } });
  assert.equal(get(row.id).totalRecords, 3);
  inbox.handle({ pathname: '/local/inbox/' + row.id, method: 'DELETE', query: new URLSearchParams(), body: { deleteVersion: get(row.id).conversation.deleteVersion } });
  assert.equal(state.requests.length, 0); assert.equal(state.executions.length, 0); assert.deepEqual(state.conversationLabels, {});
});

test('ambiguous missing accounts or same-name identities stay separate', () => {
  const records = [record('a', { conversation_external_id: 'same' }), record('b', { conversation_external_id: 'same', account_label: '接待B' }), record('unknown', { conversation_external_id: 'same', account_label: '' })];
  assert.equal(service(records).conversations().length, 3);
  assert.equal(service([record('title'), record('one', { conversation_external_id: 'one' }), record('two', { conversation_external_id: 'two' })]).conversations().length, 3);
});

test('unknown-to-private classification and group member count changes do not split an unambiguous title', () => {
  assert.equal(service([record('old', { message_context: undefined }), record('known')]).conversations().length, 1);
  const group = { conversation_type: 'group', sender_names: [], mentioned_names: [] };
  const rows = service([record('g1', { conversation_title: '项目群 (8)', message_context: group }), record('g2', { conversation_title: '项目群（9）', message_context: group })]).conversations();
  assert.equal(rows.length, 1); assert.equal(rows[0].records.length, 2);
});
test('message context preserves observed authors and mentions and cannot add execution commands', () => {
  const base = { decision: 'no_reply', conversation: '合成群', incoming_summary: '@客服 你好', message_context: { conversation_type: 'group', sender_names: ['A', 'A'], mentioned_names: ['客服'] } };
  const result = parseDecision(JSON.stringify(base)); assert.deepEqual(result.message_context.sender_names, ['A']); assert.equal(result.message_context.conversation_type, 'group');
  assert.throws(() => parseDecision(JSON.stringify({ ...base, message_context: { ...base.message_context, execute: 'send' } })), /归属/);
  assert.throws(() => parseDecision(JSON.stringify({ ...base, message_context: { conversation_type: 'guess' } })), /归属/);
});
test('same titles never merge across known groups, private chats, receiving accounts or visual identities', () => {
  const rows = [record('p1'), record('g1', { message_context: { conversation_type: 'group', sender_names: ['群成员'], mentioned_names: ['客服'] } }), record('p2', { account_label: '接待B' }), record('e1', { conversation_external_id: 'verified-one' }), record('e2', { conversation_external_id: 'verified-two' })];
  assert.equal(new Set(rows.map(conversationIdentity)).size, 5); const result = service(rows).handle({ pathname: '/local/inbox', method: 'GET', query: new URLSearchParams() }); assert.equal(result.total, 5); assert.equal(result.counts.group, 1);
});
test('observed no-reply messages are retained, request retries are deduplicated and drafts are never labeled sent without a receipt', () => {
  const first = record('one'), second = record('two', { decision: 'no_reply', draft_text: '', occurred_at: 101 });
  const state = { requests: [first, first, second], executions: [] }, inbox = createInboxService({ store: { state, save() {} } });
  let row = inbox.conversations()[0]; assert.equal(row.records.length, 2); assert.equal(row.records[0].replyState, 'draft'); assert.equal(row.records[1].replyState, 'no_reply');
  state.executions.push({ request_id: 'one', result: 'sent' }); row = inbox.conversations()[0]; assert.equal(row.records[0].replyState, 'sent');
  assert.equal(service([record('old', { message_context: undefined })]).conversations()[0].kind, 'unknown');
});
test('customer and group labels survive a real store restart without mutating routing, source messages or another customer', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lumaflow-inbox-test-'));
  try {
    const store = createStore(directory); store.state.requests.push(record('one'), record('two', { account_label: '接待B' })); store.save(); const before = JSON.stringify(store.state.requests);
    const inbox = createInboxService({ store }), id = conversationIdentity(store.state.requests[0]);
    inbox.handle({ pathname: '/local/inbox/' + id + '/label', method: 'PUT', query: new URLSearchParams(), body: { customerName: '合成客户公司', kind: 'private' } });
    const reloaded = createInboxService({ store: createStore(directory) }), result = reloaded.handle({ pathname: '/local/inbox/' + id, method: 'GET', query: new URLSearchParams() });
    assert.equal(result.conversation.customerName, '合成客户公司'); assert.equal(JSON.stringify(store.state.requests), before); assert.equal(reloaded.conversations().filter(row => row.customerName).length, 1);
    assert.throws(() => inbox.handle({ pathname: '/local/inbox/' + id + '/label', method: 'PUT', query: new URLSearchParams(), body: { customerName: 'wrong', kind: 'admin' } }), /有效/);
  } finally { assert(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep + 'lumaflow-inbox-test-')); await rm(directory, { recursive: true, force: true }); }
});

test('history pages include older reception records without repeating the boundary item', () => {
  const inbox = service(Array.from({ length: 421 }, (_, index) => record('item-' + index, { occurred_at: index + 1 })));
  const id = inbox.conversations()[0].id, pages = [];
  let before = '';
  do { const page = inbox.handle({ pathname: '/local/inbox/' + id, method: 'GET', query: new URLSearchParams(before ? { before } : {}) }); pages.push(...page.records); if (!page.hasEarlier) break; before = page.records[0].id; } while (true);
  assert.equal(pages.length, 421); assert.equal(new Set(pages.map(row => row.id)).size, 421);
});

test('deletion is persisted, scoped to one conversation, and refuses stale whole-conversation confirmation', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lumaflow-inbox-test-'));
  try {
    const store = createStore(directory); store.state.requests = [record('one'), record('two', { occurred_at: 102 }), record('other', { account_label: '接待B' })]; store.state.executions = [{ request_id: 'one', result: 'sent' }, { request_id: 'other', result: 'sent' }]; store.save();
    const inbox = createInboxService({ store }), id = conversationIdentity(store.state.requests[0]);
    const call = (method, body) => inbox.handle({ pathname: '/local/inbox/' + id, method, query: new URLSearchParams(), body });
    assert.throws(() => call('DELETE', { recordId: 'other' }), /不属于/);
    const version = call('GET').conversation.deleteVersion;
    store.state.requests.push(record('arrived-during-confirmation', { occurred_at: 103 }));
    assert.throws(() => call('DELETE', { deleteVersion: version }), error => error.statusCode === 409);
    assert.equal(call('DELETE', { recordId: 'one' }).deleted, 1);
    assert.equal(createStore(directory).state.requests.length, 3); assert.deepEqual(store.state.executions.map(row => row.request_id), ['other']);
    assert.equal(call('DELETE', { deleteVersion: call('GET').conversation.deleteVersion }).deleted, 2);
    const reloaded = createStore(directory); assert.deepEqual(reloaded.state.requests.map(row => row.model_request_id), ['other']); assert.equal(createInboxService({ store: reloaded }).conversations().length, 1);
  } finally { assert(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep + 'lumaflow-inbox-test-')); await rm(directory, { recursive: true, force: true }); }
});

test('failed disk deletion keeps visible records and receipts intact', () => {
  const state = { requests: [record('one')], executions: [{ request_id: 'one', result: 'sent' }] };
  const inbox = createInboxService({ store: { state, save() { throw new Error('disk failed'); } } });
  assert.throws(() => inbox.handle({ pathname: '/local/inbox/' + conversationIdentity(state.requests[0]), method: 'DELETE', query: new URLSearchParams(), body: { recordId: 'one' } }), /disk failed/);
  assert.equal(state.requests.length, 1); assert.equal(state.executions.length, 1); assert.equal(inbox.conversations().length, 1);
});

test('authenticated HTTP reception flows into categorization and scoped deletion', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lumaflow-inbox-test-')); let app;
  try {
    app = createLocalServer({ dataDirectory: directory, replyHandler: async () => ({ local_decision: { request_id: 'http-synthetic', decision: 'no_reply', conversation: '合成项目群', incoming_summary: '@客服 合成测试', message_context: { conversation_type: 'group', sender_names: ['合成员工'], mentioned_names: ['客服'] } } }) });
    app.store.state.config = { selectedProviderId: 'synthetic', providers: [{ id: 'synthetic' }] };
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve)); const base = 'http://127.0.0.1:' + app.server.address().port;
    const request = (route, method = 'GET', body, authorized = true) => new Promise((resolve, reject) => { const data = body ? JSON.stringify(body) : undefined; const req = http.request(base + route, { method, headers: { host: '127.0.0.1:18745', ...(authorized ? { authorization: 'Bearer ' + app.store.token } : {}), ...(data ? { 'content-length': Buffer.byteLength(data) } : {}), 'content-type': 'application/json' } }, response => { let text = ''; response.on('data', chunk => text += chunk); response.on('end', () => resolve({ status: response.statusCode, json: () => JSON.parse(text) })); }); req.on('error', reject); req.end(data); });
    assert.equal((await request('/local/inbox', 'GET', undefined, false)).status, 401);
    assert.equal((await request('/client/yijian/reply/responses?platform=wechat', 'POST', {})).status, 200);
    const index = (await (await request('/local/inbox?kind=group')).json()).data;
    assert.equal(index.total, 1); assert.equal(index.conversations[0].title, '合成项目群'); assert.deepEqual(index.conversations[0].senderNames, ['合成员工']);
    const deletion = await request('/local/inbox/' + index.conversations[0].id, 'DELETE', { deleteVersion: index.conversations[0].deleteVersion }); assert.equal(deletion.status, 200);
    assert.equal((await (await request('/local/inbox')).json()).data.total, 0);
  } finally { if (app) await new Promise(resolve => app.server.close(resolve)); assert(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep + 'lumaflow-inbox-test-')); await rm(directory, { recursive: true, force: true }); }
});
