import {queryTerms} from './knowledge-index.mjs';

export function assistantContext(store, messages) {
  const state = store.state, query = messages.at(-1)?.text || '';
  const terms = queryTerms(query);
  const recent = /最近|刚才|最新|上次|recent|latest/i.test(query);
  const history = /消息|聊天|回复|接待|群聊|对话|message|chat|repl/i.test(query);
  const archive = /整理|归档|总结|摘要|archive|summary/i.test(query);
  function choose(items, allowRecent, max) {
    return items.map(item => ({item, score:terms.reduce((s,[t,v])=>s+((item.title+' '+item.text).toLowerCase().includes(t)?v:0),0)}))
      .filter(row=>row.score || allowRecent).sort((a,b)=>b.score-a.score || b.item.time-a.item.time)
      .slice(0,max).map(({item})=>({source:item.title, text:item.text.slice(0,1000)}));
  }
  const kb = store.searchKnowledge(store.selectedAgent('wechat')?.id,query,4).map(k=>({source:'知识库 · '+k.file_name,text:String(k.text||k.content||'').slice(0,1000)}));
  const a=state.archive||{}, versions=new Map((a.versions||[]).map(v=>[v.id,v]));
  const records=(a.records||[]).filter(r=>!r.deleted_at).map(r=>({v:versions.get(r.version_id),title:r.title}));
  const latest=new Map();
  for(const v of a.versions||[]) latest.set(v.session_id,v);
  for(const s of a.sessions||[]) if(!s.deleted_at && latest.has(s.id) && !records.some(r=>r.v===latest.get(s.id))) records.push({v:latest.get(s.id),title:s.title});
  const organized=records.filter(r=>r.v).map(({v,title})=>({title:'聊天整理 · '+title,time:v.createtime,text:[v.content.summary,...(v.content.rows||[]).slice(0,18).map(r=>Object.values(r.values||{}).join(' '))].filter(Boolean).join('\n')}));
  const receipts=new Map((state.executions||[]).map(r=>[r.request_id,r.result||r.status]));
  const key=t=>t.normalize('NFKC').replace(/\s*\(\d+\)$/u,'').toLowerCase().trim();
  const requests=(history || recent) ? (state.requests||[]).filter(r=>r.platform==='wechat' && r.conversation_title && (r.incoming_summary||r.draft_text)) : [];
  const named=new Set(requests.map(r=>key(r.conversation_title)).filter(name=>name && key(query).includes(name)));
  const events=requests.filter(r=>!named.size||named.has(key(r.conversation_title))).sort((a,b)=>b.occurred_at-a.occurred_at).slice(0,450).map(r=>{
    const sent=['sent','success','reply_sent'].includes(receipts.get(r.model_request_id));
    return {title:'微信 · '+r.conversation_title,time:r.occurred_at,text:[r.incoming_summary && '来信 '+r.incoming_summary,r.draft_text && (sent||r.observed_direction==='outgoing'?'已发 ':'草稿 ')+r.draft_text].filter(Boolean).join('\n')};
  });
  return [...kb,...choose(organized,archive,3),...choose(events,recent&&history,6)];
}
