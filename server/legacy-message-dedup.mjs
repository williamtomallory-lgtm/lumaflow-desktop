import { indexConversations } from './inbox-identity.mjs';
import { messageContext } from './message-context.mjs';

const MAX_CONSECUTIVE_SECONDS = 120;
const MAX_BURST_SECONDS = 300;
const MIN_BATCH_CHARS = 40;
const MIN_BATCH_LINES = 2;

const text = value => String(value ?? '').replace(/\u0000/g, '').trim();
const normalize = value => text(value).normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/gu, '').replace(/\s+/gu, ' ').trim();
const keyText = value => normalize(value).toLocaleLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');

function requestId(record) {
  return text(record.model_request_id || record.id);
}

function contextOf(record) {
  try { return messageContext(record.message_context); } catch { return { conversation_type: 'unknown', sender_names: [], mentioned_names: [] }; }
}

function senderKey(record) {
  const names = contextOf(record).sender_names.map(normalize).filter(Boolean);
  return [...new Set(names)].sort((a, b) => a.localeCompare(b)).join('\u0001');
}

// The observation pipeline may add a dedicated row kind in a later schema. Keep
// this predicate deliberately broad so a new visible-only row is never mutated
// by a legacy cleanup pass.
function isObservedOnly(record) {
  const fields = [record.observed_only, record.observedOnly, record.record_type, record.recordType, record.message_kind, record.messageKind, record.source, record.visibility, record.row_type, record.rowType, record.observation_kind, record.observationKind, record.kind, record.type, record.status];
  return fields.some(value => value === true || /observed[_-]?only/iu.test(text(value)));
}

function displayedTime(record) {
  const candidates = [
    record.displayed_message_time, record.displayedMessageTime,
    record.displayed_time, record.displayedTime,
    record.message_time, record.messageTime,
    record.incoming_message_time, record.incomingMessageTime,
    record.display_time, record.displayTime,
    record.message_context?.displayed_message_time,
    record.message_context?.displayedMessageTime,
    record.message_context?.message_time,
    record.message_context?.messageTime,
  ];
  const value = candidates.find(candidate => candidate !== undefined && candidate !== null && text(candidate));
  return value === undefined ? '' : normalize(value);
}

function senderPrefixPattern(names) {
  const escaped = names.filter(Boolean).sort((a, b) => b.length - a.length).map(name => name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'));
  return escaped.length ? new RegExp('^@?(?:' + escaped.join('|') + ')\\s*[：:]\\s*', 'u') : null;
}

function normalizedLines(record) {
  const context = contextOf(record);
  const prefix = senderPrefixPattern(context.sender_names.map(normalize));
  return text(record.incoming_summary).split(/\r?\n/gu).map(line => {
    let value = normalize(line);
    if (prefix) value = value.replace(prefix, '').trim();
    return value;
  }).filter(Boolean);
}

function batchSignature(record) {
  const lines = normalizedLines(record);
  if (lines.length < MIN_BATCH_LINES) return null;
  // Count the captured batch as stored, including sender labels. Prefixes are
  // removed only for anchor/tail comparison; the 40-character guard protects
  // against short greetings and one-line observations.
  const totalChars = normalize(record.incoming_summary).replace(/\s/gu, '').length;
  if (totalChars < MIN_BATCH_CHARS) return null;
  // A short first greeting is common in a group. The first long line is the
  // stable anchor that survives share-thumbnail/OCR differences in the middle.
  const anchor = lines.find(line => keyText(line).length >= 16);
  const last = lines.at(-1);
  if (!anchor || !last) return null;
  const anchorKey = keyText(anchor);
  const lastKey = keyText(last);
  if (anchorKey.length < 16 || lastKey.length < 6) return null;
  const display = displayedTime(record);
  return {
    sender: senderKey(record),
    // Inline thumbnail OCR may be attached to this line in one capture and
    // split into separate lines in another. A long exact prefix keeps the
    // stable customer text while excluding that variable tail.
    anchor: anchorKey.slice(0, 24),
    last: lastKey,
    display,
    displayKey: display ? keyText(display) : '',
    totalChars,
    lineCount: lines.length,
  };
}

function sameSignature(left, right) {
  if (!left || !right || left.sender !== right.sender || left.last !== right.last) return false;
  // Keep up to 24 normalized characters, but allow a shorter capture to be
  // the exact prefix of a longer one: inline thumbnail OCR may trail the core
  // line while another capture puts that OCR on later lines.
  const anchorPrefixMatches = left.anchor.length >= 16 && right.anchor.length >= 16
    && (left.anchor.startsWith(right.anchor) || right.anchor.startsWith(left.anchor));
  if (!anchorPrefixMatches) return false;
  // If the source captured displayed message time, a different displayed time
  // is evidence of a real repeated message rather than an observation replay.
  if (left.displayKey || right.displayKey) return Boolean(left.displayKey && right.displayKey && left.displayKey === right.displayKey);
  return true;
}

function outcome(value) {
  return text(value?.result || value?.status || value?.outcome || value?.execution_status).toLocaleLowerCase();
}

function hasProtectedReply(record, receipts) {
  if (text(record.draft_text)) return true;
  const id = requestId(record);
  return receipts.some(receipt => text(receipt.request_id || receipt.model_request_id || receipt.id) === id && ['sent', 'success', 'reply_sent'].includes(outcome(receipt)));
}

function eligibleRecord(record, receipts, index) {
  const context = contextOf(record);
  const id = requestId(record);
  if (!id || isObservedOnly(record) || record.error || text(record.decision).toLocaleLowerCase() !== 'no_reply') return false;
  if (context.conversation_type !== 'group' || hasProtectedReply(record, receipts)) return false;
  if (record.hiddenIncoming || index === undefined || !Number.isFinite(Number(record.occurred_at)) || Number(record.occurred_at) <= 0) return false;
  if (record.deleted === true || text(record.incoming_summary).length === 0) return false;
  return Boolean(batchSignature(record));
}

function score(record, signature) {
  // Prefer the most complete OCR batch, then the newest observation. The
  // latest/most-complete record remains visible; older re-observations vanish.
  return [signature.totalChars, signature.lineCount, Number(record.occurred_at) || 0];
}

function compareScore(left, right) {
  for (let i = 0; i < left.length; i += 1) if (left[i] !== right[i]) return left[i] - right[i];
  return 0;
}

function copyState(target, source) {
  const snapshot = structuredClone(source);
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, snapshot);
}

/**
 * Remove only high-confidence legacy repeated group observations.
 *
 * The operation is intentionally local and deterministic. It never removes a
 * request or execution receipt; it hides only the duplicate incoming part and
 * invalidates memories that included that incoming text.
 */
export function deduplicateLegacyMessages(store, { dryRun = false } = {}) {
  if (!store?.state || !Array.isArray(store.state.requests)) throw new TypeError('需要带有 state.requests 的本地 store。');
  const { state } = store;
  const records = state.requests;
  const conversationIndex = indexConversations(records, state.conversationMergeAliases || {});
  const receipts = state.executions || [];
  const grouped = new Map();
  const protectedTimes = new Map();
  let eligibleCount = 0;

  for (const record of records) {
    const indexed = conversationIndex.byRecord.get(record);
    const id = indexed?.id;
    const context = contextOf(record);
    const scope = id && context.conversation_type === 'group'
      ? JSON.stringify([id, record.platform || '', text(record.account_label), context.conversation_type]) : '';
    if (scope && hasProtectedReply(record, receipts) && Number.isFinite(Number(record.occurred_at))) {
      const times = protectedTimes.get(scope) || [];
      times.push(Number(record.occurred_at));
      protectedTimes.set(scope, times);
    }
    const signature = batchSignature(record);
    if (!eligibleRecord(record, receipts, indexed) || !id || !signature) continue;
    eligibleCount += 1;
    // indexConversations is the identity authority. Keep account/platform/type
    // in the bucket too, so an ambiguous future row cannot cross scopes.
    const bucket = grouped.get(scope) || [];
    bucket.push({ record, id, signature, occurredAt: Number(record.occurred_at) || 0 });
    grouped.set(scope, bucket);
  }

  const plans = [];
  for (const [scope, bucket] of grouped) {
    bucket.sort((left, right) => left.occurredAt - right.occurredAt || requestId(left.record).localeCompare(requestId(right.record)));
    let cluster = [];
    const flush = () => {
      const start = cluster[0]?.occurredAt, end = cluster.at(-1)?.occurredAt;
      const crossesProtectedReply = (protectedTimes.get(scope) || []).some(occurredAt => occurredAt >= start && occurredAt <= end);
      if (cluster.length >= 3 && !crossesProtectedReply) {
        const canonical = cluster.reduce((best, item) => compareScore(score(item.record, item.signature), score(best.record, best.signature)) >= 0 ? item : best);
        const duplicates = cluster.filter(item => item !== canonical);
        if (duplicates.length) plans.push({
          scope,
          conversationId: cluster[0].id,
          kept: canonical,
          duplicates,
          reason: '至少三条同一群聊的近邻 no_reply 观察，首个长内容锚点、末条实质消息和发言人一致；保留最新/最完整批次。',
        });
      }
      cluster = [];
    };
    for (const item of bucket) {
      const previous = cluster.at(-1);
      const gap = previous ? item.occurredAt - previous.occurredAt : 0;
      const span = cluster.length ? item.occurredAt - cluster[0].occurredAt : 0;
      if (!previous || (sameSignature(previous.signature, item.signature) && gap >= 0 && gap < MAX_CONSECUTIVE_SECONDS && span <= MAX_BURST_SECONDS)) cluster.push(item);
      else { flush(); cluster.push(item); }
    }
    flush();
  }

  const duplicates = plans.flatMap(plan => plan.duplicates.map(item => ({
    requestId: requestId(item.record),
    keptRequestId: requestId(plan.kept.record),
    part: 'incoming',
    reason: plan.reason,
  })));
  const affectedIds = new Set(plans.map(plan => plan.conversationId));
  const result = {
    dryRun: Boolean(dryRun),
    scannedRequests: records.length,
    eligibleRequests: eligibleCount,
    duplicateBatches: plans.map(plan => ({ conversationId: plan.conversationId, keptRequestId: requestId(plan.kept.record), requestIds: plan.duplicates.map(item => requestId(item.record)), reason: plan.reason })),
    removedIncoming: duplicates.length,
    affectedConversations: affectedIds.size,
    duplicates,
  };
  if (dryRun || !duplicates.length) return result;

  const before = structuredClone(state);
  try {
    state.deletedMessageParts = { ...(state.deletedMessageParts || {}) };
    const duplicateIds = new Set(duplicates.map(item => item.requestId));
    for (const record of records) {
      const id = requestId(record);
      if (!duplicateIds.has(id)) continue;
      record.incoming_summary = '';
      record.retrieval_query = '';
      state.deletedMessageParts[id] = [...new Set([...(state.deletedMessageParts[id] || []), 'incoming'])];
    }
    const affectedRecords = records.filter(record => affectedIds.has(conversationIndex.byRecord.get(record)?.id));
    if (Array.isArray(state.memories)) state.memories = state.memories.map(memory => {
      const related = affectedRecords.some(record => memory.platform === record.platform
        && memory.conversation_title === record.conversation_title
        && (!memory.account_label || !record.account_label || memory.account_label === record.account_label));
      return related ? { ...memory, invalidated_by_deletion: true } : memory;
    });
    store.save();
  } catch (error) {
    copyState(state, before);
    throw error;
  }
  return result;
}

export const legacyMessageDedupInternals = { batchSignature, sameSignature, isObservedOnly };
