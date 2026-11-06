import fs from 'node:fs';
import path from 'node:path';

export const messageHidden = (state, id, part) => Boolean(state.deletedMessageParts?.[id]?.includes(part));
export const historyPartHidden = (state,row,part) => messageHidden(state,row.model_request_id||row.id,part) || (!row.observed_only && Boolean((part==='incoming'?row.visible_incoming_ids:row.visible_reply_ids)?.length));

export function messageDeletionPatch(state,parts){
  const targets=new Map();const add=(id,part)=>{const value=targets.get(id)||new Set();value.add(part);targets.set(id,value);};
  for(const {requestId,part} of parts){
    if(typeof requestId!=='string'||!/^[a-zA-Z0-9_-]{1,200}$/.test(requestId)||!['incoming','reply'].includes(part))throw Object.assign(new Error('消息标识无效。'),{statusCode:400});
    add(requestId,part);
    for(const row of state.requests.filter(record=>(record.model_request_id||record.id)===requestId))for(const id of (part==='incoming'?row.visible_incoming_ids:row.visible_reply_ids)||[])add(id,part);
    for(const row of state.requests)if((part==='incoming'?row.visible_incoming_ids:row.visible_reply_ids)?.includes(requestId))add(row.model_request_id||row.id,part);
  }
  const deletedMessageParts={...state.deletedMessageParts};for(const [id,values] of targets)deletedMessageParts[id]=[...new Set([...(deletedMessageParts[id]||[]),...values])];
  const affected=state.requests.filter(row=>targets.has(row.model_request_id||row.id));
  return {deletedMessageParts,requests:state.requests.map(row=>{const values=targets.get(row.model_request_id||row.id);return values?{...row,...(values.has('incoming')?{incoming_summary:'',retrieval_query:''}:{}),...(values.has('reply')?{draft_text:''}:{})}:row;}),
    memories:(state.memories||[]).map(memory=>affected.some(row=>row.platform===memory.platform&&row.conversation_title===memory.conversation_title)?{...memory,invalidated_by_deletion:true}:memory)};
}

export function deleteHistoryMessage(store, { requestId, part } = {}) {
  if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,200}$/.test(requestId) || !['incoming', 'reply'].includes(part)) {
    throw Object.assign(new Error('消息标识无效。'), { statusCode: 400 });
  }
  const { state } = store;
  const before = { deleted: state.deletedMessageParts, requests: state.requests, memories: state.memories };
  Object.assign(state,messageDeletionPatch(state,[{requestId,part}]));
  try { store.save(); } catch (error) {
    state.deletedMessageParts = before.deleted; state.requests = before.requests; state.memories = before.memories; throw error;
  }
  return { deleted: true, requestId, part, excludedFromHistory: true };
}

export function createDailyMessageHistory(dataDirectory) {
  const directory = path.join(dataDirectory, 'message-history');
  const cache = new Map();
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' });
  let days = [];
  function sync(state) {
    const receipts = new Map((state.executions || []).filter(row => row.request_id).map(row => [row.request_id, row]));
    const grouped = new Map(), seen = new Set();
    for (const row of state.requests || []) {
      if (row.error || !row.conversation_title || !Number.isFinite(row.occurred_at) || !row.occurred_at) continue;
      const id = row.model_request_id || row.id;
      if (!id) continue;
      const day = date.format(new Date(row.occurred_at * 1000));
      const messages = grouped.get(day) || [];
      const common = { requestId: id, platform: row.platform, conversation: row.conversation_title,
        occurredAt: row.occurred_at, conversationType: row.message_context?.conversation_type || 'unknown',...(row.history_order_at?{orderAt:row.history_order_at}:{}),...(row.observed_only?{source:'visible-window',displayTime:row.observed_display_time||'',kind:row.observed_kind,partial:row.observed_partial===true}:{}) };
      if (row.incoming_summary && !historyPartHidden(state,row,'incoming') && !seen.has(id + ':incoming')) {
        messages.push({ ...common, id: id + ':incoming', direction: 'incoming', text: row.incoming_summary,
          senderNames: row.message_context?.sender_names || [], replyDecision: row.decision || 'unknown' }); seen.add(id + ':incoming');
      }
      const receipt = receipts.get(id), outcome = receipt?.result || receipt?.status || receipt?.outcome;
      if (row.draft_text && (['sent', 'success', 'reply_sent'].includes(outcome)||row.observed_only&&row.observed_direction==='outgoing') && !historyPartHidden(state,row,'reply') && !seen.has(id + ':reply')) {
        messages.push({ ...common, id: id + ':reply', direction: 'outgoing', text: row.draft_text }); seen.add(id + ':reply');
      }
      grouped.set(day, messages);
    }
    fs.mkdirSync(directory, { recursive: true });
    // A deletion can empty a previously archived day; replace that day's file too.
    for (const name of fs.readdirSync(directory)) if (/^\d{4}-\d{2}-\d{2}\.json$/.test(name) && !grouped.has(name.slice(0, 10))) grouped.set(name.slice(0, 10), []);
    days = [];
    for (const [day, messages] of grouped) {
      messages.sort((a, b) => (a.orderAt||a.occurredAt) - (b.orderAt||b.occurredAt) || a.id.localeCompare(b.id));
      const text = JSON.stringify({ day, timeZone: 'America/Toronto', scope: 'observed-hosting-records', messages }, null, 2);
      if (cache.get(day) !== text) {
        const file = path.join(directory, day + '.json'), temporary = file + '.tmp';
        fs.writeFileSync(temporary, text, { mode: 0o600 }); fs.renameSync(temporary, file); cache.set(day, text);
      }
      if (messages.length) days.push({ day, messageCount: messages.length });
    }
    days.sort((a, b) => b.day.localeCompare(a.day));
  }
  return { sync, status: () => ({ automatic: true, timeZone: 'America/Toronto', scope: 'observed-hosting-records', days }) };
}
