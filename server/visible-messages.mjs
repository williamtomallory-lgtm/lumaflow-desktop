import {createHash,randomUUID} from 'node:crypto';
import {indexConversations} from './inbox-identity.mjs';

const text=value=>String(value??'').replace(/\u0000/g,'').trim();
const normalized=value=>text(value).normalize('NFKC').replace(/(?<=\p{Script=Han})\s+|\s+(?=\p{Script=Han})/gu,'').replace(/\s+/gu,' ');
const digest=value=>createHash('sha256').update(value).digest('hex');
const dayFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Toronto',year:'numeric',month:'2-digit',day:'2-digit'});
const minuteFormatter=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Toronto',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
export function normalizeVisibleMessages(value){
 if(!Array.isArray(value)||value.length>60)throw Error('可见消息清单格式无效');
 let length=0;
 return value.map(message=>{
  if(!message||typeof message!=='object'||Array.isArray(message)||Object.keys(message).some(key=>!['sender','direction','text','kind','display_time','partial'].includes(key))||!['incoming','outgoing'].includes(message.direction)||typeof message.text!=='string'||!message.text.trim()||message.text.length>4000||typeof message.sender!=='string'||message.sender.length>120||typeof message.display_time!=='string'||message.display_time.length>100||!['text','image','file','voice','link','emoji','unknown'].includes(message.kind)||(message.partial!==undefined&&typeof message.partial!=='boolean'))throw Error('可见消息归属或内容格式无效');
  length+=message.text.length;if(length>20000)throw Error('可见消息清单过长');
  return {sender:text(message.sender),direction:message.direction,text:text(message.text),kind:message.kind,display_time:text(message.display_time),partial:message.partial===true};
 });
}
function signature(message){return digest(JSON.stringify([message.direction,normalized(message.sender),normalized(message.text),message.partial]));}
function align(previous,current,previousTimes=[],currentTimes=[]){
 const same=(i,j)=>previous[i]===current[j]&&(!previousTimes[i]||!currentTimes[j]||previousTimes[i]===currentTimes[j]);
 const dp=Array.from({length:previous.length+1},()=>new Uint8Array(current.length+1));
 for(let i=previous.length-1;i>=0;i--)for(let j=current.length-1;j>=0;j--)dp[i][j]=same(i,j)?1+dp[i+1][j+1]:Math.max(dp[i+1][j],dp[i][j+1]);
 const matched=new Map();let i=0,j=0;
 while(i<previous.length&&j<current.length){if(same(i,j)){matched.set(j,i);i++;j++;}else if(dp[i+1][j]>=dp[i][j+1])i++;else j++;}
 return matched;
}
function pendingIds(messages,ids,pending,senders){
 const names=[...new Set([...senders,...messages.map(message=>message.sender)].filter(Boolean))].map(name=>name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
 const prefix=names.length?new RegExp('^(?:'+names.join('|')+')[：:]\\s*','u'):null;
 const flatten=value=>normalized(String(value||'').split(/\n/u).map(line=>prefix?line.replace(prefix,''):line).join('')).replace(/\s+/gu,'');
 const target=flatten(pending);if(!target)return [];
 const incoming=messages.map((message,index)=>({message,id:ids[index],index})).filter(item=>item.message.direction==='incoming');
 for(let end=incoming.length;end>0;end--)for(let start=end-1;start>=0;start--){const group=incoming.slice(start,end);if(flatten(group.map(item=>item.message.text).join(''))===target)return group.map(item=>item.id);}
 return [];
}
function coveredBatchIds(record,messages,ids){
 const content=text(record.incoming_summary);if(record.decision!=='no_reply'||content.length<40||content.split('\n').length<2)return [];
 const senders=record.message_context?.sender_names||[];if(!senders.length)return [];
 const canonical=value=>normalized(value).toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
 const cleanLine=line=>{let value=text(line);for(const sender of senders)for(const prefix of [sender+'：',sender+':'])if(value.startsWith(prefix))value=value.slice(prefix.length).trim();return canonical(value);};
 const lines=content.split('\n').map(cleanLine).filter(Boolean),anchor=lines.find(line=>line.length>=16),tail=lines.at(-1);
 if(!anchor||!tail||tail.length<6)return [];
 for(let start=0;start<messages.length;start++)for(let end=start+1;end<messages.length;end++){
  const block=messages.slice(start,end+1);if(block.some(message=>message.direction!=='incoming'||message.partial||!senders.includes(message.sender)))continue;
  const first=block.map(message=>canonical(message.text)).find(value=>value.length>=16),last=canonical(block.at(-1).text),prefixLength=Math.min(24,anchor.length,first?.length||0);
  if(first&&prefixLength>=16&&anchor.slice(0,prefixLength)===first.slice(0,prefixLength)&&tail===last)return ids.slice(start,end+1);
 }
 return [];
}
export function ingestVisibleMessages(store,{sourceRecord,messages,snapshotId,pendingIncoming='',observedAt=Date.now()/1000,deferMessageHistory=false}={}){
 const parsed=normalizeVisibleMessages(messages);
 if(!sourceRecord?.conversation_title||!parsed.length||typeof snapshotId!=='string'||!/^[a-f0-9]{64}$/i.test(snapshotId))return {inserted:0,reused:0,incomingIds:[],ids:[]};
 const {state}=store,before={requests:state.requests,snapshots:state.visibleSnapshots};
 const source={...sourceRecord,model_request_id:sourceRecord.model_request_id||sourceRecord.id};
 const index=indexConversations([...state.requests,source],state.conversationMergeAliases||{}),conversationId=index.byRecord.get(source).id;
 const previous=state.visibleSnapshots?.[conversationId];
 const normalizedMessages=parsed.map(message=>({...message,sender:message.direction==='outgoing'?(source.account_label||message.sender||'本账号'):(message.sender||(source.message_context?.conversation_type==='private'?source.conversation_title:''))}));
 const signatures=normalizedMessages.map(signature);
 // Identical source pixels cannot contain a new event just because a second
 // transcription chose a different time, media label, spelling or line break.
 if(previous?.snapshotId===snapshotId)return {inserted:0,reused:previous.ids.length,ids:previous.ids,incomingIds:normalizedMessages.length===previous.ids.length?pendingIds(normalizedMessages,previous.ids,pendingIncoming,source.message_context?.sender_names||[]):[],conversationId,observedAt};
 const previousRows=previous?.ids.map(id=>state.requests.find(row=>(row.model_request_id||row.id)===id))||[];
 const previousSignatures=previous?.version===2?previous.signatures:previousRows.map((row,i)=>row&&(row.incoming_summary||row.draft_text)?signature({direction:row.observed_direction,sender:row.message_context?.sender_names?.[0]||'',text:row.incoming_summary||row.draft_text,partial:row.observed_partial===true}):previous.signatures[i]);
 const previousTimes=previous?.displayTimes||previousRows.map(row=>normalized(row?.observed_display_time));
 const currentTimes=normalizedMessages.map(message=>normalized(message.display_time));
 const uniqueAnchor=signatures.some((sig,i)=>(normalizedMessages[i].display_time||normalizedMessages[i].text.length>=8)&&signatures.indexOf(sig)===i&&signatures.lastIndexOf(sig)===i&&previousSignatures?.filter(value=>value===sig).length===1);
 const matched=previous&&uniqueAnchor?align(previousSignatures,signatures,previousTimes,currentTimes):new Map();
 let inserted=0,reused=0;const additions=[],ids=normalizedMessages.map((message,position)=>{
  if(matched.has(position)){reused++;return previous.ids[matched.get(position)];}
  const id='visible_'+randomUUID();inserted++;
  additions.push({id,model_request_id:id,platform:source.platform,conversation_title:source.conversation_title,conversation_external_id:source.conversation_external_id||'',account_label:source.account_label||'',
   occurred_at:observedAt+position/1000,decision:'observed',observed_only:true,observed_direction:message.direction,observed_kind:message.kind,observed_display_time:message.display_time,observed_partial:message.partial,observed_signature:signatures[position],source_snapshot_id:snapshotId,
   incoming_summary:message.direction==='incoming'?message.text:'',draft_text:message.direction==='outgoing'?message.text:'',
   message_context:{conversation_type:source.message_context?.conversation_type||'unknown',sender_names:message.sender?[message.sender]:[],mentioned_names:[]}});
  return id;
 });
 let records=[...state.requests,...additions];
 const currentIndex=indexConversations([...records,source],state.conversationMergeAliases||{}),scope=currentIndex.byRecord.get(source).id;
 const receipts=new Map((state.executions||[]).map(receipt=>[receipt.request_id,receipt]));
 const outgoing=normalizedMessages.map((message,i)=>({message,id:ids[i]})).filter(item=>item.message.direction==='outgoing').reverse(),used=new Set();
 const links=new Map();
 const incomingLinks=new Map();
 const sameDay=(left,right)=>dayFormatter.format(new Date(left*1000))===dayFormatter.format(new Date(right*1000));
 for(const record of records.filter(row=>!row.observed_only&&row.draft_text&&currentIndex.byRecord.get(row)?.id===scope&&!row.visible_reply_ids?.length&&observedAt-Number(row.occurred_at)>=0&&observedAt-Number(row.occurred_at)<21600).sort((a,b)=>b.occurred_at-a.occurred_at)){
  const receipt=receipts.get(record.model_request_id);if(!['sent','success','reply_sent'].includes(String(receipt?.result||receipt?.status||receipt?.outcome||'').toLowerCase()))continue;
  const match=outgoing.find(item=>!used.has(item.id)&&normalized(item.message.text)===normalized(record.draft_text));
  if(match){used.add(match.id);links.set(record.id,match.id);}
 }
 for(const record of records.filter(row=>!row.observed_only&&row.incoming_summary&&!row.visible_incoming_ids?.length&&currentIndex.byRecord.get(row)?.id===scope&&sameDay(observedAt,Number(row.occurred_at)||observedAt))){
  if(source.message_context?.conversation_type==='group'){
   const covered=coveredBatchIds(record,normalizedMessages,ids);if(covered.length){incomingLinks.set(record.id,covered);continue;}
  }
  const receipt=receipts.get(record.model_request_id);
  if(!['sent','success','reply_sent'].includes(String(receipt?.result||receipt?.status||receipt?.outcome||'').toLowerCase()))continue;
  const pairedReply=links.get(record.id)||record.visible_reply_ids?.find(id=>ids.includes(id));
  const pairedIndex=ids.indexOf(pairedReply);
  if(pairedIndex>0){
   const pairedIncoming=pendingIds(normalizedMessages.slice(0,pairedIndex),ids.slice(0,pairedIndex),record.incoming_summary,record.message_context?.sender_names||[]);
   if(pairedIncoming.length){incomingLinks.set(record.id,pairedIncoming);continue;}
  }
  const minute=minuteFormatter.format(new Date(record.occurred_at*1000));
  const matchedIds=pendingIds(normalizedMessages,ids,record.incoming_summary,record.message_context?.sender_names||[]);
  if(matchedIds.length===1){const i=ids.indexOf(matchedIds[0]);if(/^\d{1,2}:\d{2}$/.test(normalizedMessages[i].display_time)&&normalizedMessages[i].display_time.padStart(5,'0')===minute)incomingLinks.set(record.id,matchedIds);}
 }
 const executionByVisible=new Map([...links].map(([id,visibleId])=>[visibleId,records.find(row=>row.id===id)?.model_request_id]));
 records=records.map(row=>({...row,...(links.has(row.id)?{visible_reply_ids:[links.get(row.id)]}:{}),...(incomingLinks.has(row.id)?{visible_incoming_ids:incomingLinks.get(row.id)}:{}),...(used.has(row.model_request_id)?{observed_execution_request_id:executionByVisible.get(row.model_request_id)}:{})}));
 const incomingIds=pendingIds(normalizedMessages,ids,pendingIncoming,source.message_context?.sender_names||[]);
 state.requests=records;
 state.visibleSnapshots={...(state.visibleSnapshots||{}),[conversationId]:{version:2,snapshotId,signatures,displayTimes:currentTimes,ids,observedAt}};
 const entries=Object.entries(state.visibleSnapshots).sort((a,b)=>b[1].observedAt-a[1].observedAt);state.visibleSnapshots=Object.fromEntries(entries.slice(0,250));
 try{store.save({deferMessageHistory});}catch(error){state.requests=before.requests;state.visibleSnapshots=before.snapshots;throw error;}
 return {inserted,reused,incomingIds,ids,conversationId,observedAt,coveredLegacyParts:incomingLinks.size+links.size};
}
