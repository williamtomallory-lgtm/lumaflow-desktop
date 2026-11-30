import { createHash } from 'node:crypto';
import { messageContext } from './message-context.mjs';
import { indexConversations } from './inbox-identity.mjs';
import { historyPartHidden, deleteHistoryMessage, messageDeletionPatch } from './message-history.mjs';
import {deduplicateLegacyMessages} from './legacy-message-dedup.mjs';
export { conversationIdentity } from './inbox-identity.mjs';

const clean = (value, max = 300) => String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);
const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
export function createInboxService({ store }) {
  const { state } = store;
  let index;
  let lastCleanup;
  let cleanupTimer;
  function cleanup(options = {}) {
    if (!options.dryRun) {
      clearTimeout(cleanupTimer);
      cleanupTimer = undefined;
    }
    const result = deduplicateLegacyMessages(store, options);
    if (!options.dryRun && (!lastCleanup || result.removedIncoming)) {
      lastCleanup = { ...result, automatic: true, cleanedAt: Date.now() / 1000 };
    }
    return result;
  }
  function flushCleanup() {
    if (!cleanupTimer) return;
    try { cleanup(); } catch {}
  }
  function scheduleCleanup() {
    cleanupTimer ??= setTimeout(flushCleanup, 250).unref();
  }
  cleanup();
  function conversations() {
    flushCleanup();
    const rows = new Map(), receipts = new Map();
    const visible = record => (!historyPartHidden(state,record,'incoming') && clean(record.incoming_summary,8000)) || (!historyPartHidden(state,record,'reply') && clean(record.draft_text,8000));
    const eligible = (state.requests || []).filter(record => !record.error && clean(record.conversation_title) && visible(record) && ['wechat', 'wecom', 'qq', 'whatsapp'].includes(record.platform) && (record.model_request_id || record.id));
    index = indexConversations(eligible,state.conversationMergeAliases||{});
    const labels = new Map();
    for (const [alias, id] of index.aliases) {
      const label = state.conversationLabels?.[alias];
      if (label && (!labels.has(id) || (label.updatedAt || 0) > (labels.get(id).updatedAt || 0))) labels.set(id, label);
    }
    for (const receipt of state.executions || []) if (receipt.request_id) receipts.set(receipt.request_id, receipt);
    for (const record of state.requests || []) {
      if (record.error || !clean(record.conversation_title) || !visible(record) || !['wechat', 'wecom', 'qq', 'whatsapp'].includes(record.platform)) continue;
      const recordId = record.model_request_id || record.id; if (!recordId) continue;
      const { id, account } = index.byRecord.get(record), label = labels.get(id) || {};
      let context; try { context = messageContext(record.message_context); } catch { context = messageContext(); }
      let row = rows.get(id);
      if (!row) { row = { id, platform: record.platform, title: clean(record.conversation_title), accountLabel: label.accountLabel||account, kind: label.kind || context.conversation_type, customerName: clean(label.customerName), manuallyClassified: Boolean(label.kind), identitySource: record.conversation_external_id ? 'visual-reference' : 'title-only', records: new Map(), updatedAt: 0, senderNames: new Set() }; rows.set(id, row); }
      if (record.conversation_external_id) row.identitySource = 'visual-reference';
      const receipt = receipts.get(record.observed_execution_request_id||record.model_request_id), outcome = clean(receipt?.result || receipt?.status || receipt?.outcome || receipt?.execution_status, 50).toLowerCase();
      const item = { id: recordId, incoming: historyPartHidden(state,record,'incoming')?'':clean(record.incoming_summary, 8000), draft: historyPartHidden(state,record,'reply')?'':clean(record.draft_text, 8000), occurredAt: Number(record.occurred_at) || 0, orderAt:Number(record.history_order_at)||Number(record.occurred_at)||0, senderNames: context.sender_names, mentionedNames: context.mentioned_names, replyReason: clean(receipt?.reason, 500), replyReasonCode: clean(receipt?.reason_code,80), observedOnly:record.observed_only===true,direction:record.observed_direction||'',displayTime:clean(record.observed_display_time,100),partial:record.observed_partial===true,
        replyState: ['sent', 'success', 'reply_sent'].includes(outcome) ? 'sent' : record.observed_only?'observed': ['failed', 'error', 'partially_sent'].includes(outcome) ? 'failed' : ['discarded', 'skipped', 'no_reply'].includes(outcome) ? 'skipped' : record.decision === 'no_reply' ? 'no_reply' : 'draft', classificationSource: row.manuallyClassified ? 'manual' : context.conversation_type === 'unknown' ? 'unknown' : 'model-observed' };
      row.records.set(recordId, item); context.sender_names.forEach(name => row.senderNames.add(name));
      if (item.occurredAt >= row.updatedAt) { row.updatedAt = item.occurredAt; row.latest = item; row.title = label.displayTitle||clean(record.conversation_title); if (!row.manuallyClassified && context.conversation_type !== 'unknown') row.kind = context.conversation_type; }
    }
    const duplicates=new Map();for(const row of rows.values()){const key=JSON.stringify([row.platform,row.accountLabel,row.kind,row.title.normalize('NFKC').replace(/\s*[（(]\d+[)）]\s*$/u,'')]);row.duplicateKey=key;duplicates.set(key,(duplicates.get(key)||0)+1);}
    return [...rows.values()].map(({duplicateKey,...row}) => ({ ...row,possibleDuplicateCount:duplicates.get(duplicateKey)-1,mergedSources:(state.conversationMergeHistory||[]).filter(x=>x.targetId===row.id).reduce((sum,x)=>sum+x.sourceIds.length-1,0),senderNames: [...row.senderNames].slice(-20), records: [...row.records.values()].sort((a,b) => a.orderAt - b.orderAt) })).sort((a,b) => b.updatedAt - a.updatedAt);
  }
  const summary = row => { const { records, ...result } = row; return { ...result, recordCount: records.length, deleteVersion: createHash('sha256').update(JSON.stringify({records:records.map(item=>item.id).sort(),title:row.title,kind:row.kind,account:row.accountLabel,customer:row.customerName})).digest('hex') }; };
  return { conversations, cleanup, scheduleCleanup, flushCleanup, handle({ pathname, method, query, body = {} }) {
    if(pathname==='/local/inbox/deduplicate'&&method==='POST')return cleanup({dryRun:body.dryRun===true});
    flushCleanup();
    if(pathname==='/local/inbox/deduplicate'&&method==='GET')return lastCleanup;
    if(pathname==='/local/inbox/message'&&method==='DELETE')return deleteHistoryMessage(store,body);
    if(pathname==='/local/inbox/days'&&method==='GET')return store.messageHistoryStatus();
    const all = conversations();
    if(pathname==='/local/inbox/merge'&&method==='POST'){
      const ids=body.ids;
      if(!Array.isArray(ids)||ids.length<2||ids.length>20||new Set(ids).size!==ids.length||!ids.includes(body.targetId)||ids.some(id=>!/^conv_[a-f0-9]{40}$/.test(id)))throw fail('请选择2至20个不同会话，并指定保留的会话。');
      const selected=ids.map(id=>all.find(row=>row.id===id));if(selected.some(row=>!row))throw fail('会话列表已变化，请重新选择。',409);
      if(new Set(selected.map(row=>row.platform)).size!==1||new Set(selected.map(row=>row.accountLabel).filter(Boolean)).size>1||new Set(selected.map(row=>row.kind).filter(x=>x!=='unknown')).size>1)throw fail('只能合并同一平台、同一接待账号且类型相容的会话。');
      if(selected.some(row=>body.versions?.[row.id]!==summary(row).deleteVersion))throw fail('会话已有新记录或归属变化，请刷新后重新确认合并。',409);
      const target=selected.find(row=>row.id===body.targetId),before={aliases:state.conversationMergeAliases,labels:state.conversationLabels,history:state.conversationMergeHistory};
      const aliases={...(state.conversationMergeAliases||{})};for(const [alias,id] of index.aliases)if(ids.includes(id)&&alias!==target.id)aliases[alias]=target.id;for(const id of ids)if(id!==target.id)aliases[id]=target.id;delete aliases[target.id];
      state.conversationMergeAliases=aliases;
      state.conversationLabels={...(state.conversationLabels||{}),[target.id]:{...(state.conversationLabels?.[target.id]||{}),displayTitle:target.title,customerName:target.customerName||selected.find(x=>x.customerName)?.customerName||'',kind:selected.find(x=>x.kind!=='unknown')?.kind||'unknown',accountLabel:selected.find(x=>x.accountLabel)?.accountLabel||'',updatedAt:Date.now()}};
      state.conversationMergeHistory=[...(state.conversationMergeHistory||[]),{targetId:target.id,sourceIds:ids,sourceTitles:selected.map(x=>x.title),createdAt:Date.now(),recordCount:selected.reduce((sum,x)=>sum+x.records.length,0)}].slice(-200);
      try{store.save();}catch(error){state.conversationMergeAliases=before.aliases;state.conversationLabels=before.labels;state.conversationMergeHistory=before.history;throw error;}
      return {conversation:summary(conversations().find(row=>row.id===target.id)),merged:ids.length,recordsPreserved:true};
    }
    if (pathname === '/local/inbox' && method === 'GET') {
      const platform = clean(query.get('platform'), 30), kind = clean(query.get('kind'), 20) || 'all', keyword = clean(query.get('query'), 200).normalize('NFKC').toLocaleLowerCase();
      const scoped = all.filter(row => !platform || row.platform === platform), filtered = scoped.filter(row => (kind === 'all' || row.kind === kind) && (!keyword || [row.title, row.customerName, row.accountLabel, ...row.senderNames, row.latest?.incoming].join(' ').normalize('NFKC').toLocaleLowerCase().includes(keyword)));
      return { conversations: filtered.map(summary), total: filtered.length, counts: { all: scoped.length, private: scoped.filter(row => row.kind === 'private').length, group: scoped.filter(row => row.kind === 'group').length, unknown: scoped.filter(row => row.kind === 'unknown').length }, scope: 'observed-hosting-records' };
    }
    const match = pathname.match(/^\/local\/inbox\/(conv_[a-f0-9]{40})(?:\/(label))?$/);
    if (!match) throw fail('会话地址无效。', 404);
    const row = all.find(item => item.id === (index.aliases.get(match[1]) || match[1])); if (!row) throw fail('会话记录不存在。', 404);
    if (method === 'GET' && !match[2]) { const before = query.get('before'), index = before ? row.records.findIndex(record => record.id === before) : row.records.length; if (index < 0) throw fail('记录位置已变化，请刷新会话。'); const records = row.records.slice(Math.max(0, index - 200), index); const hiddenRecordIds=[...new Set([...state.requests.filter(record=>(historyPartHidden(state,record,'incoming')||!clean(record.incoming_summary,8000))&&(historyPartHidden(state,record,'reply')||!clean(record.draft_text,8000))).map(record=>record.model_request_id||record.id),...Object.entries(state.deletedMessageParts||{}).filter(([,parts])=>parts.includes('incoming')&&parts.includes('reply')).map(([id])=>id)])]; return { conversation: summary(row), records, hiddenRecordIds,totalRecords: row.records.length, hasEarlier: index > 200 }; }
    if (method === 'DELETE' && !match[2]) {
      if (body.recordId !== undefined && (typeof body.recordId !== 'string' || !row.records.some(item => item.id === body.recordId))) throw fail('待删除记录不属于此会话。', 404);
      if (body.recordId === undefined && body.deleteVersion !== summary(row).deleteVersion) throw fail('会话已有新记录，请刷新并重新确认删除。', 409);
      const ids = new Set(body.recordId ? [body.recordId] : row.records.map(item => item.id));
      const removed = state.requests.filter(record => index.byRecord.get(record)?.id === row.id && ids.has(record.model_request_id || record.id));
      const removedRequests = new Set(removed.map(record => record.model_request_id).filter(Boolean));
      const before = { requests: state.requests, executions: state.executions, labels: state.conversationLabels, deletedMessageParts:state.deletedMessageParts,memories:state.memories };
      const patch=messageDeletionPatch(state,[...ids].flatMap(requestId=>['incoming','reply'].map(part=>({requestId,part}))));
      Object.assign(state,patch);state.requests=patch.requests.filter((record,i)=>!removed.includes(before.requests[i]));
      // A request identifier shared by another conversation is never removed from that conversation's receipts.
      const retainedRequests = new Set(state.requests.map(record => record.model_request_id));
      state.executions = (state.executions || []).filter(receipt => !removedRequests.has(receipt.request_id) || retainedRequests.has(receipt.request_id));
      const removedConversation = !before.requests.some(record => !removed.includes(record)&&index.byRecord.get(record)?.id===row.id);
      if (removedConversation) { state.conversationLabels = { ...(state.conversationLabels || {}) }; for (const [alias, id] of index.aliases) if (id === row.id) delete state.conversationLabels[alias]; }
      try { store.save(); } catch (error) { state.requests = before.requests; state.executions = before.executions; state.conversationLabels = before.labels; state.deletedMessageParts=before.deletedMessageParts;state.memories=before.memories;throw error; }
      return { deleted: ids.size, removedConversation };
    }
    if (method === 'PUT' && match[2] === 'label') {
      if (typeof body.customerName !== 'string' || body.customerName.length > 200 || !['private', 'group', 'unknown'].includes(body.kind)) throw fail('请填写有效的客户名称与会话类型。');
      const before=state.conversationLabels;state.conversationLabels={...(before||{}),[row.id]:{...before?.[row.id],customerName: clean(body.customerName, 200), kind: body.kind, updatedAt: Date.now() }};try{store.save();}catch(error){state.conversationLabels=before;throw error;}
      return { saved: true };
    }
    throw fail('不支持此会话操作。', 405);
  } };
}
