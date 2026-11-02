import { createHash } from 'node:crypto';
import { messageContext } from './message-context.mjs';

const clean = (value, max = 300) => String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);
const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
export function conversationIdentity(record) {
  let context; try { context = messageContext(record.message_context); } catch { context = messageContext(); }
  const account = clean(record.account_label), title = clean(record.conversation_title), external = clean(record.conversation_external_id, 500);
  const scope = [record.platform, account || 'unnamed-account', external ? 'external:' + external : 'title:' + context.conversation_type + ':' + title].join('\0');
  return 'conv_' + createHash('sha256').update(scope).digest('hex').slice(0, 40);
}
export function createInboxService({ store }) {
  const { state } = store;
  function conversations() {
    const rows = new Map(), receipts = new Map();
    for (const receipt of state.executions || []) if (receipt.request_id) receipts.set(receipt.request_id, receipt);
    for (const record of state.requests || []) {
      if (record.error || !clean(record.conversation_title) || !clean(record.incoming_summary, 1000) || !['wechat', 'wecom', 'qq', 'whatsapp'].includes(record.platform)) continue;
      const recordId = record.model_request_id || record.id; if (!recordId) continue;
      const id = conversationIdentity(record), label = state.conversationLabels?.[id] || {};
      let context; try { context = messageContext(record.message_context); } catch { context = messageContext(); }
      let row = rows.get(id);
      if (!row) { row = { id, platform: record.platform, title: clean(record.conversation_title), accountLabel: clean(record.account_label), kind: label.kind || context.conversation_type, customerName: clean(label.customerName), manuallyClassified: Boolean(label.kind), identitySource: record.conversation_external_id ? 'visual-reference' : 'title-only', records: new Map(), updatedAt: 0, senderNames: new Set() }; rows.set(id, row); }
      const receipt = receipts.get(record.model_request_id), outcome = clean(receipt?.result || receipt?.status || receipt?.outcome || receipt?.execution_status, 50).toLowerCase();
      const item = { id: recordId, incoming: clean(record.incoming_summary, 1000), draft: clean(record.draft_text, 8000), occurredAt: Number(record.occurred_at) || 0, senderNames: context.sender_names, mentionedNames: context.mentioned_names,
        replyState: ['sent', 'success', 'reply_sent'].includes(outcome) ? 'sent' : ['failed', 'error', 'partially_sent'].includes(outcome) ? 'failed' : ['discarded', 'skipped', 'no_reply'].includes(outcome) ? 'skipped' : record.decision === 'no_reply' ? 'no_reply' : 'draft', classificationSource: row.manuallyClassified ? 'manual' : context.conversation_type === 'unknown' ? 'unknown' : 'model-observed' };
      row.records.set(recordId, item); context.sender_names.forEach(name => row.senderNames.add(name));
      if (item.occurredAt >= row.updatedAt) { row.updatedAt = item.occurredAt; row.latest = item; row.title = clean(record.conversation_title); if (!row.manuallyClassified && context.conversation_type !== 'unknown') row.kind = context.conversation_type; }
    }
    return [...rows.values()].map(row => ({ ...row, senderNames: [...row.senderNames].slice(-20), records: [...row.records.values()].sort((a,b) => a.occurredAt - b.occurredAt) })).sort((a,b) => b.updatedAt - a.updatedAt);
  }
  const summary = row => { const { records, ...result } = row; return { ...result, recordCount: records.length, deleteVersion: createHash('sha256').update(JSON.stringify(records.map(item => item.id).sort())).digest('hex') }; };
  return { conversations, handle({ pathname, method, query, body = {} }) {
    const all = conversations();
    if (pathname === '/local/inbox' && method === 'GET') {
      const platform = clean(query.get('platform'), 30), kind = clean(query.get('kind'), 20) || 'all', keyword = clean(query.get('query'), 200).normalize('NFKC').toLocaleLowerCase();
      const scoped = all.filter(row => !platform || row.platform === platform), filtered = scoped.filter(row => (kind === 'all' || row.kind === kind) && (!keyword || [row.title, row.customerName, row.accountLabel, ...row.senderNames, row.latest?.incoming].join(' ').normalize('NFKC').toLocaleLowerCase().includes(keyword)));
      return { conversations: filtered.map(summary), total: filtered.length, counts: { all: scoped.length, private: scoped.filter(row => row.kind === 'private').length, group: scoped.filter(row => row.kind === 'group').length, unknown: scoped.filter(row => row.kind === 'unknown').length }, scope: 'observed-hosting-records' };
    }
    const match = pathname.match(/^\/local\/inbox\/(conv_[a-f0-9]{40})(?:\/(label))?$/);
    if (!match) throw fail('会话地址无效。', 404);
    const row = all.find(item => item.id === match[1]); if (!row) throw fail('会话记录不存在。', 404);
    if (method === 'GET' && !match[2]) { const before = query.get('before'), index = before ? row.records.findIndex(record => record.id === before) : row.records.length; if (index < 0) throw fail('记录位置已变化，请刷新会话。'); const records = row.records.slice(Math.max(0, index - 200), index); return { conversation: summary(row), records, totalRecords: row.records.length, hasEarlier: index > 200 }; }
    if (method === 'DELETE' && !match[2]) {
      if (body.recordId !== undefined && (typeof body.recordId !== 'string' || !row.records.some(item => item.id === body.recordId))) throw fail('待删除记录不属于此会话。', 404);
      if (body.recordId === undefined && body.deleteVersion !== summary(row).deleteVersion) throw fail('会话已有新记录，请刷新并重新确认删除。', 409);
      const ids = new Set(body.recordId ? [body.recordId] : row.records.map(item => item.id));
      const removed = state.requests.filter(record => conversationIdentity(record) === row.id && ids.has(record.model_request_id || record.id));
      const removedRequests = new Set(removed.map(record => record.model_request_id).filter(Boolean));
      const before = { requests: state.requests, executions: state.executions, labels: state.conversationLabels };
      state.requests = state.requests.filter(record => !removed.includes(record));
      // A request identifier shared by another conversation is never removed from that conversation's receipts.
      const retainedRequests = new Set(state.requests.map(record => record.model_request_id));
      state.executions = (state.executions || []).filter(receipt => !removedRequests.has(receipt.request_id) || retainedRequests.has(receipt.request_id));
      const removedConversation = !state.requests.some(record => conversationIdentity(record) === row.id);
      if (removedConversation) { state.conversationLabels = { ...(state.conversationLabels || {}) }; delete state.conversationLabels[row.id]; }
      try { store.save(); } catch (error) { state.requests = before.requests; state.executions = before.executions; state.conversationLabels = before.labels; throw error; }
      return { deleted: ids.size, removedConversation };
    }
    if (method === 'PUT' && match[2] === 'label') {
      if (typeof body.customerName !== 'string' || body.customerName.length > 200 || !['private', 'group', 'unknown'].includes(body.kind)) throw fail('请填写有效的客户名称与会话类型。');
      state.conversationLabels ||= {}; state.conversationLabels[row.id] = { customerName: clean(body.customerName, 200), kind: body.kind, updatedAt: Date.now() }; store.save();
      return { saved: true };
    }
    throw fail('不支持此会话操作。', 405);
  } };
}
