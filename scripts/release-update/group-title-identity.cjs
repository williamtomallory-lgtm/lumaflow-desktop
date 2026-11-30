const fs=require('node:fs'),cp=require('node:child_process')
function withCount(title){return /[（(]\s*\d+\s*[）)]\s*$/u.test(String(title||'').normalize('NFKC'))}
function latestGroupTurn(retrieval,receipt) {
  let items=afterLastReply(retrieval.group_tail,receipt)
  // Some vision routes omit bubble metadata or merge several bubbles into one field.
  // Restrict that fallback to an explicit incoming observation and a single new line.
  if(!Array.isArray(retrieval.group_tail) && retrieval.decision==='reply') {
    const raw=String(retrieval.observed_incoming || retrieval.query || '').trim()
    const normalize=t=>String(t||'').normalize('NFKC').replace(/[\s\p{P}]/gu,'')
    const old=normalize(receipt?.incoming_summary),own=normalize(receipt?.draft_text)
    const last=raw.split(/[\r\n]+/).map(s=>s.trim()).filter(Boolean).at(-1)
    if(last && !old.includes(normalize(last)) && own!==normalize(last))items=[{side:'in',text:last}]
  }
  const newest=items.at(-1)
  if(!newest)return []
  const lastLine=newest.text.split(/[\r\n]+/).map(s=>s.trim()).filter(Boolean).at(-1)
  return lastLine?[{...newest,text:lastLine}]:[]
}
function apply(source){
  function one(a,b){if(source.split(a).length!==2)throw Error('Missing '+a);source=source.replace(a,()=>b)}
  one('function afterLastReply(',withCount.toString()+'\n'+latestGroupTurn.toString()+'\nfunction afterLastReply(')
  one('const groupReview = localContext.wechat_group_review?.plain_dot','const groupReview = withCount(retrieval?.conversation) || withCount(localContext.expected_wechat_title) || localContext.wechat_group_review?.plain_dot')
  one('const fresh=afterLastReply(retrieval.group_tail,lastGroupReceipt?.(retrieval.conversation));','const fresh=latestGroupTurn(retrieval,lastGroupReceipt?.(retrieval.conversation));')
  one('群聊必须另返回group_tail数组。','无论会话类型都另返回group_tail数组。标题末尾带人数如Test (3)就是群聊，必须将conversation_type记为group。')
  return source
}
if(require.main===module){
 if(process.env.COMPUTERNAME!=='2HONG')throw Error('Wrong host')
 const p='D:/LumaFlow/server/model-adapter.mjs',s=fs.readFileSync(p,'utf8'),n=apply(s)
 cp.execFileSync(process.execPath,['--input-type=module','--check'],{input:n});fs.copyFileSync(p,p+'.before-group-title-'+Date.now()+'.bak');fs.writeFileSync(p+'.stage',n,{flag:'wx'});fs.renameSync(p+'.stage',p);console.log('GROUP IDENTITY OK')
}
module.exports={apply,withCount}
