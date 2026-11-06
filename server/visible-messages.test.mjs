import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createStore} from './store.mjs';
import {ingestVisibleMessages,normalizeVisibleMessages} from './visible-messages.mjs';
import {createInboxService} from './inbox-service.mjs';
import {deleteHistoryMessage} from './message-history.mjs';
const source={id:'synthetic-source',platform:'wechat',conversation_title:'合成客户',account_label:'合成客服',occurred_at:100,message_context:{conversation_type:'private',sender_names:['合成客户'],mentioned_names:[]}};
const message=(text,direction='incoming',display_time='')=>({text,direction,sender:direction==='outgoing'?'合成客服':'合成客户',kind:'text',display_time,partial:false});
const messages=[message('请问这款新中式灯具有现货吗','incoming','17:00'),message('您好，您需要什么尺寸？','outgoing','17:01'),message('我需要七十厘米的圆形款式','incoming','17:02')];
async function setup(t){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'lumaflow-visible-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));return createStore(dir);}
const sync=(store,items=messages,snapshotId='a'.repeat(64),extra={})=>ingestVisibleMessages(store,{sourceRecord:source,messages:items,snapshotId,observedAt:1000,...extra});
test('visible snapshot parsing rejects inferred operations and keeps the original text/time/direction',()=>{
 assert.deepEqual(normalizeVisibleMessages(messages),messages);
 assert.throws(()=>normalizeVisibleMessages([{...messages[0],click:'send'}]));
 assert.throws(()=>normalizeVisibleMessages([{...messages[0],direction:'assumed'}]));
 assert.throws(()=>normalizeVisibleMessages(Array(61).fill(messages[0])));
});
test('all incoming and outgoing visible bubbles are stored, repeated/overlapping views reuse the same events',async t=>{
 const store=await setup(t),first=sync(store);assert.equal(first.inserted,3);
 assert.equal(sync(store).inserted,0);assert.equal(sync(store,messages,'b'.repeat(64)).reused,3);
 const next=sync(store,[...messages,message('好'),message('好')],'c'.repeat(64));
 assert.equal(next.inserted,2);assert.notEqual(next.ids[3],next.ids[4]);assert.equal(store.state.requests.length,5);
 const inbox=createInboxService({store}).conversations()[0];assert.equal(inbox.records.length,5);assert.equal(inbox.records[1].draft,messages[1].text);assert.equal(inbox.records[1].replyState,'observed');
 assert.equal(store.report().request_count,0);assert.equal(store.report().sent_count,0);
 const day=store.messageHistoryStatus().days[0].day,daily=JSON.parse(await fs.readFile(path.join(store.dataDirectory,'message-history',day+'.json'),'utf8'));
 assert.equal(daily.messages.length,5);assert.equal(daily.messages.filter(row=>row.direction==='outgoing').length,1);
});
test('repeated short confirmations at distinct times and different contacts/accounts are retained',async t=>{
 const store=await setup(t);
 sync(store,[message('好','incoming','17:00')]);
 assert.equal(sync(store,[message('好','incoming','17:01')],'b'.repeat(64)).inserted,1);
 assert.equal(sync(store,[message('好')],'c'.repeat(64),{sourceRecord:{...source,conversation_title:'另一个合成客户'}}).inserted,1);
 assert.equal(sync(store,[message('好')],'d'.repeat(64),{sourceRecord:{...source,account_label:'另一个客服'}}).inserted,1);
 assert.equal(createInboxService({store}).conversations().length,3);
});
test('the current reply request links to visible incoming history without another copy or inflated model counts',async t=>{
 const store=await setup(t),result=sync(store,messages,'a'.repeat(64),{pendingIncoming:messages[2].text});
 assert.deepEqual(result.incomingIds,[result.ids[2]]);
 store.state.requests.push({...source,model_request_id:'actual-reply',decision:'reply',incoming_summary:messages[2].text,draft_text:'这是尚未发送的新草稿',visible_incoming_ids:result.incomingIds,history_order_at:1001});store.save();
 const inbox=createInboxService({store}).conversations()[0];assert.equal(inbox.records.filter(row=>row.incoming===messages[2].text).length,1);assert.equal(inbox.records.at(-1).draft,'这是尚未发送的新草稿');
 assert.equal(store.report().request_count,1);assert.equal(store.report().sent_count,0);
 deleteHistoryMessage(store,{requestId:'actual-reply',part:'incoming'});
 assert.equal(createInboxService({store}).conversations()[0].records.some(row=>row.incoming===messages[2].text),false);
 sync(store);assert.equal(createInboxService({store}).conversations()[0].records.some(row=>row.incoming===messages[2].text),false);
});
test('real sent receipts are preserved and attached to one visible outgoing bubble',async t=>{
 const store=await setup(t);store.state.requests.push({...source,id:'sent-internal',model_request_id:'sent-request',decision:'reply',incoming_summary:'旧问题',draft_text:messages[1].text,occurred_at:900});store.state.executions.push({request_id:'sent-request',result:'sent'});
 sync(store);const records=createInboxService({store}).conversations()[0].records;
 assert.equal(records.filter(row=>row.draft===messages[1].text).length,1);assert.equal(records.find(row=>row.draft===messages[1].text).replyState,'sent');assert.equal(store.state.executions.length,1);
});
test('deleting one archive message does not remove its neighbors and does not restore it on the next view',async t=>{
 const store=await setup(t),first=sync(store),inbox=createInboxService({store}),row=inbox.conversations()[0];
 inbox.handle({pathname:'/local/inbox/'+row.id,method:'DELETE',body:{recordId:first.ids[0]}});
 assert.equal(inbox.conversations()[0].records.length,2);sync(store);assert.equal(inbox.conversations()[0].records.length,2);
});
test('a failed canonical save rolls back snapshot alignment and imported messages',async t=>{
 const store=await setup(t),before=structuredClone(store.state.requests);store.save=()=>{throw Error('disk unavailable');};
 assert.throws(()=>sync(store),/disk unavailable/);assert.deepEqual(store.state.requests,before);assert.equal(store.state.visibleSnapshots,undefined);
});
test('the identical source snapshot remains idempotent even when another transcript changes metadata or line breaking',async t=>{
 const store=await setup(t),first=sync(store);
 const changed=messages.map((row,i)=>i===1?{...row,kind:'link',display_time:''}:row);
 const next=sync(store,changed);assert.equal(next.inserted,0);assert.deepEqual(next.ids,first.ids);assert.equal(store.state.requests.length,3);
});
test('overlapping windows tolerate a missing time or a media label change while distinct explicit times remain different events',async t=>{
 const store=await setup(t);sync(store);
 const changed=messages.map((row,i)=>i===1?{...row,kind:'link',display_time:''}:row);
 assert.equal(sync(store,changed,'b'.repeat(64)).inserted,0);
 assert.equal(sync(store,[...changed,message(messages[0].text,'incoming','18:00')],'c'.repeat(64)).inserted,1);
});
test('a verified visible batch supersedes a repeated legacy group summary without hiding other messages',async t=>{
 const store=await setup(t),groupSource={...source,conversation_title:'合成项目群',message_context:{conversation_type:'group',sender_names:['合成员'],mentioned_names:[]}};
 const content=['好','vibe coding不烦躁了，力量训练不无聊了\n分享卡片的可见标题','和我想的一模一样'];
 const observed=content.map(value=>({...message(value),sender:'合成员'}));
 const at=Date.parse('2026-11-06T22:50:00Z')/1000;
 store.state.requests.push({...groupSource,id:'old-batch',model_request_id:'old-batch',decision:'no_reply',occurred_at:at-100,incoming_summary:'合成员：好\n合成员：vibe coding不烦躁了，力量训练不无聊了\n合成员：和我想的一模一样',draft_text:''});
 const result=sync(store,observed,'a'.repeat(64),{sourceRecord:groupSource,observedAt:at});assert.equal(result.coveredLegacyParts,1);
 assert.equal(createInboxService({store}).conversations()[0].records.length,3);
 assert.equal(store.state.requests.find(row=>row.id==='old-batch').incoming_summary.includes('vibe'),true);
});
test('a visible sent reply binds its preceding request even without a timestamp, preserving later same-chat messages',async t=>{
 const store=await setup(t);store.state.requests.push({...source,id:'sent-pair',model_request_id:'sent-pair',decision:'reply',incoming_summary:messages[0].text,draft_text:messages[1].text,occurred_at:900});store.state.executions.push({request_id:'sent-pair',result:'sent'});
 sync(store,messages.map(row=>({...row,display_time:''})));
 const records=createInboxService({store}).conversations()[0].records;
 assert.equal(records.length,3);assert.equal(records.filter(row=>row.incoming===messages[0].text).length,1);assert.equal(records.at(-1).incoming,messages[2].text);assert.equal(store.state.executions.length,1);
});
