import { createHash } from 'node:crypto';
import { messageContext } from './message-context.mjs';

const clean = value => String(value ?? '').replace(/\u0000/g, '').trim();
function describe(record) {
  let context; try { context = messageContext(record.message_context); } catch { context = messageContext(); }
  const title = clean(record.conversation_title).slice(0, 300);
  return { record, platform: record.platform, account: clean(record.account_label).slice(0, 300),
    external: clean(record.conversation_external_id).slice(0, 500), kind: context.conversation_type,
    title, name: (context.conversation_type === 'group' || context.conversation_type === 'unknown' && /[（(]\d+[)）]\s*$/.test(title) ? title.replace(/\s*[（(]\d+[)）]\s*$/, '') : title).normalize('NFKC').replace(/\s+/gu,' ') };
}
export function conversationIdentity(record) {
  const item = describe(record);
  const scope = [item.platform, item.account || 'unnamed-account', item.external ? 'external:' + item.external : 'title:' + item.kind + ':' + item.title].join('\0');
  return 'conv_' + createHash('sha256').update(scope).digest('hex').slice(0, 40);
}

// Resolve incomplete observations only when the stronger identity is unique.
// Source records and execution routing remain intact; this index is for the inbox.
export function indexConversations(records, manualAliases = {}) {
  const items = records.map(describe), groups = new Map();
  const accountsByExternal=new Map();
  for(const item of items)if(item.external&&item.account){const key=JSON.stringify([item.platform,item.external]);if(!accountsByExternal.has(key))accountsByExternal.set(key,new Set());accountsByExternal.get(key).add(item.account);}
  for (const item of items) {
    if (!item.account && item.external) {
      const accounts = accountsByExternal.get(JSON.stringify([item.platform,item.external]))||new Set();
      if (accounts.size === 1) item.account = [...accounts][0];
    }
  }
  const buckets=new Map(),summaries=new Map();
  const bucketKey=item=>JSON.stringify([item.platform,item.account,item.name]);
  for(const item of items){const key=bucketKey(item);if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(item);}
  for(const [key,bucket] of buckets)for(const kind of ['private','group','unknown']){
    const compatible=bucket.filter(other=>kind===other.kind||kind==='unknown'||other.kind==='unknown');
    summaries.set(key+kind,{identities:new Set(compatible.filter(x=>x.external).map(x=>x.external)),kinds:new Set(compatible.filter(x=>x.external&&x.kind!=='unknown').map(x=>x.kind)),known:new Set(compatible.filter(x=>!x.external&&x.kind!=='unknown').map(x=>x.kind))});
  }
  for (const item of items) {
    let external = item.external, kind = item.kind;
    if (!external) {
      const {identities,kinds,known}=summaries.get(bucketKey(item)+item.kind);
      if (identities.size === 1 && kinds.size <= 1) external = [...identities][0];
      if (!external && kind === 'unknown') {
        if (known.size === 1) kind = [...known][0];
      }
    }
    const key = JSON.stringify([item.platform, item.account, external ? ['external', external] : ['title', kind, item.name]]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  const byRecord = new Map(), aliases = new Map();
  for (const group of groups.values()) {
    // The oldest ID remains the visible ID when later observations add detail.
    group.sort((a, b) => (Number(a.record.occurred_at) || 0) - (Number(b.record.occurred_at) || 0) || conversationIdentity(a.record).localeCompare(conversationIdentity(b.record)));
    const id = conversationIdentity(group[0].record);
    for (const item of group) { byRecord.set(item.record, { id, account: item.account }); aliases.set(conversationIdentity(item.record), id); }
  }
  const resolve=id=>{const visited=new Set();let next=id;while(manualAliases[next]&&manualAliases[next]!==next){if(visited.has(next)||visited.size>100)return id;visited.add(next);next=manualAliases[next];}return next;};
  for(const [record,value] of byRecord)byRecord.set(record,{...value,id:resolve(value.id)});
  for(const [alias,id] of aliases)aliases.set(alias,resolve(manualAliases[alias]?alias:id));
  for(const alias of Object.keys(manualAliases))aliases.set(alias,resolve(alias));
  return { byRecord, aliases };
}
