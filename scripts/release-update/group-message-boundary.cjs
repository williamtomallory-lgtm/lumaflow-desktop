const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process')
function afterLastReply(tail,receipt){
  if(!Array.isArray(tail)||!tail.length||tail.length>10)return []
  const normalize=s=>String(s||'').normalize('NFKC').replace(/[\s\p{P}]/gu,'').toLowerCase()
  if(tail.some(r=>!['in','out'].includes(r?.side)||typeof r.text!=='string'||!r.text.trim()||r.text.length>1200))return []
  const sent=normalize(receipt?.draft_text)
  const boundary=tail.findLastIndex(r=>r.side==='out' || (sent && normalize(r.text)===sent))
  const pending=tail.slice(boundary+1)
  if(boundary<0 && receipt?.incoming_summary){
    const previous=normalize(receipt.incoming_summary)
    // Without a visible reply boundary, do not reuse lines already acknowledged.
    const seen=pending.findLastIndex(r=>previous.includes(normalize(r.text)))
    return pending.slice(seen+1)
  }
  return pending
}
function lastSent(state,platform,title,externalID){
  const key=t=>String(t||'').normalize('NFKC').replace(/\s+/gu,'').replace(/\(\d+\)$/u,'')
  const sent=new Set(state.executions.slice(-500).filter(e=>['sent','success','reply_sent'].includes(String(e.status||e.outcome||e.result||e.execution_status).toLowerCase())).map(e=>e.request_id))
  return state.requests.slice(-500).findLast(r=>r.platform===platform && sent.has(r.model_request_id) && key(r.conversation_title)===key(title) && (!r.conversation_external_id || !externalID || r.conversation_external_id===externalID))
}
function patch(root){
  const model=path.join(root,'server/model-adapter.mjs'),app=path.join(root,'server/app-server.mjs')
  function change(s,a,b){if(s.split(a).length!==2)throw Error('Unknown release near '+a.slice(0,75));return s.replace(a,()=>b)}
  let m=fs.readFileSync(model,'utf8'),a=fs.readFileSync(app,'utf8')
  a=change(a,'const result = await handler({ requestBody: body, platform,', 'const result = await handler({ lastGroupReceipt: name=>('+lastSent.toString()+')(state,platform,name,body.local_context?.conversation_external_id), requestBody: body, platform,')
  m=change(m,'export async function handleReply({ reviewedGroupPreview=false,',afterLastReply.toString()+'\nexport async function handleReply({ lastGroupReceipt, reviewedGroupPreview=false,')
  m=change(m,'    ...(syncVisible?[', "    ...(allGroupUnread(rule)?[{role:'system',content:[{type:'text',text:'群聊必须另返回group_tail数组。按从上到下顺序，仅抄聊天区底部最后最多8个气泡，直到最后一条；每个气泡一项 {\"side\":\"in或out\",\"speaker\":\"发言人或空串\",\"text\":\"这个气泡逐字原话\"}。即使no_reply也提供此数组。左右不要混合。右方绿色是out，左方是in。只判断最后一个out后面的新发言，绝不把较早的问话与后来的群友闲聊拼成同一条。'}]}]:[]),\n    ...(syncVisible?[")
  m=change(m,"'group_address', 'visible_messages'","'group_address', 'group_tail', 'visible_messages'")
  m=change(m,'group_address: value.group_address,','group_tail: value.group_tail, group_address: value.group_address,')
  const insert="if(allGroupUnread(rule) && groupReview && retrieval && !excludedUnreadTitle(rule,retrieval.conversation)){\n    const fresh=afterLastReply(retrieval.group_tail,lastGroupReceipt?.(retrieval.conversation));\n    const query=fresh.map(r=>r.text.trim()).join('\\n').slice(-1200);\n    const who=fresh.map(r=>String(r.speaker||'').slice(0,55)+': '+r.text).join('\\n').slice(-1500);\n    const directed=Boolean(query) && await classifyGroupPreview(who,rule,config,signal);\n    retrieval={...retrieval,query:directed?query:'',observed_incoming:query,decision:directed?'reply':'no_reply',group_address:directed?'self_request':'member_discussion',message_context:{...retrieval.message_context,conversation_type:'group'}};\n    delete retrieval.group_tail;\n  }\n  "
  m=change(m,'const skipGroup = !reviewedGroupPreview',insert+'const skipGroup = !reviewedGroupPreview')
  return new Map([[model,m],[app,a]])
}
if(require.main===module){
  if(process.env.COMPUTERNAME!=='2HONG')throw Error('Wrong machine')
  const files=patch('D:/LumaFlow'),suffix='.before-group-tail-'+Date.now(),written=[]
  try{for(const [p,s] of files){cp.execFileSync(process.execPath,['--input-type=module','--check'],{input:s});fs.copyFileSync(p,p+suffix,fs.constants.COPYFILE_EXCL)}
    for(const [p,s] of files){fs.writeFileSync(p+'.group-stage',s,{flag:'wx'});fs.renameSync(p+'.group-stage',p);written.push(p)}
  }catch(e){for(const p of written)fs.copyFileSync(p+suffix,p);throw e}
  console.log('GROUP TAIL INSTALLED')
}
module.exports={afterLastReply,lastSent,patch}