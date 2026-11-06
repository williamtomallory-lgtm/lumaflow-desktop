import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { eligibleUnread, hasSelfMention } from './wechat-routing.mjs';
const require=createRequire(import.meta.url);
const {selectEligibleUnread}=require('../client/native-wechat/unread-router.cjs');
const {mergeRecognizedRows}=require('../client/native-wechat/contacts-ocr.cjs');
const row=(title,chat_type='private',extra={})=>({title,title_complete:true,chat_type,unread:true,...extra});
const rule={reply_mode:'all',group_reply_enabled:true,self_names:['客服甲']};
test('unread routing only accepts direct contacts or groups with explicit self mention evidence',()=>{
  const rows=[row('客户甲'),row('普通群','group'),row('其他@群','group',{mentioned_self:true,mention_text:'@客服乙 你好'}),row('提及我的群','group',{mentioned_self:true,mention_text:'[有人@我]'}),row('称呼群','group',{mentioned_self:true,mention_text:'@客服甲 请看下'}),row('未知','unknown'),row('微信支付'),row('订阅','service'),row('截断…'),row('错识别群 (12)')];
  assert.deepEqual(eligibleUnread(rows,rule).map(x=>x.title),['客户甲','提及我的群','称呼群']);
  assert.equal(eligibleUnread([row('群','group',{mentioned_self:true,mention_text:'[有人@我]'})],{...rule,group_reply_enabled:false}).length,0);
  assert.equal(hasSelfMention('有人@我',rule.self_names),false);
  assert.equal(hasSelfMention('@客服甲乙 你好',rule.self_names),false);
  assert.equal(hasSelfMention('@客服甲：你好',rule.self_names),true);
});
test('contact selection uses local text positions rather than a model rectangle spanning several conversations',()=>{
  const local=[{title:'客户甲',type:'unknown',rect:{x:0,y:.3,width:1,height:.06}},{title:'客户乙',type:'unknown',rect:{x:0,y:.36,width:1,height:.06}}];
  const merged=mergeRecognizedRows(local,[{title:'客户甲',type:'private',rect:{x:0,y:.2,width:1,height:.5}}],[{title:'客户乙',type:'group'}]);
  assert.deepEqual(merged.map(x=>x.rect),local.map(x=>x.rect));assert.deepEqual(merged.map(x=>x.type),['private','group']);
});
test('exact scope and confirmed chat types override guesses without resolving truncated names',()=>{
  const rows=[row('客户甲'),row('客户甲乙'),row('屏蔽'),row('已知群'),row('不完整','private',{title_complete:false}),row('已读','private',{unread:false})];
  assert.deepEqual(eligibleUnread(rows,{...rule,reply_mode:'allowlist',allow_titles:['客户甲','屏蔽','已知群'],deny_titles:['屏蔽']},[{title:'已知群',type:'group'}]).map(x=>x.title),['客户甲']);
  assert.equal(eligibleUnread([row('冲突')],rule,[{title:'冲突',type:'private'},{title:'冲突',type:'group'}]).length,0);
});
function fixture(candidates){
  const trace=[],frame={png:Buffer.from('synthetic'),image:{width:8,height:8,data:Buffer.alloc(8*8*4)}};
  const runtime={agent:{navigationCandidates:async()=>{trace.push('inspect');return {candidates};}},driver:{openWechatTarget:async title=>trace.push(['open',title]),capture:async()=>frame,recognizeChatTitle:async()=>candidates[0]?.title},visual:{layout:()=>({conversationList:{x:0,y:0,width:.3,height:1},header:{}}),hasComposer:()=>true},ensureActive(){},publish:value=>trace.push(value)};
  return {runtime,frame,trace};
}
test('native routing does not cycle red dots; only a filtered target is searched and verified',async()=>{
  const skipped=fixture([row('群','group')]);assert.equal(await selectEligibleUnread(skipped.runtime,skipped.frame,1),null);assert.deepEqual(skipped.trace,['inspect']);
  await selectEligibleUnread(skipped.runtime,skipped.frame,1);assert.deepEqual(skipped.trace,['inspect']);
  const accepted=fixture([row('客户甲')]);assert.equal(await selectEligibleUnread(accepted.runtime,accepted.frame,1),accepted.frame);assert.deepEqual(accepted.trace,['inspect',['open','客户甲']]);
  const mismatch=fixture([row('客户甲')]);mismatch.runtime.driver.recognizeChatTitle=async()=>'客户甲乙';assert.equal(await selectEligibleUnread(mismatch.runtime,mismatch.frame,1),null);assert.match(mismatch.trace.at(-1).errorMessage,/不一致/);
});
test('cancellation after recognition prevents native target switching',async()=>{
  const f=fixture([row('客户甲')]);f.runtime.ensureActive=()=>{throw Error('stopped');};await assert.rejects(selectEligibleUnread(f.runtime,f.frame,1),/stopped/);assert.deepEqual(f.trace,['inspect']);
});
test('unavailable search accessibility can only fall back to an eligible row on an unchanged fresh sidebar',async()=>{
  const candidate=row('客户甲','private',{rect:{x:0,y:.2,width:1,height:.1}}),f=fixture([candidate]);
  f.runtime.driver.openWechatTarget=async()=>{throw Error('微信搜索框位置或焦点无法核对，本轮未输入。');};f.runtime.driver.click=async(x,y)=>f.trace.push(['click',x,y]);
  assert.equal(await selectEligibleUnread(f.runtime,f.frame,1),f.frame);assert.deepEqual(f.trace,['inspect',['click',.15,.25]]);
  const changed=fixture([candidate]);changed.runtime.driver.openWechatTarget=f.runtime.driver.openWechatTarget;changed.runtime.driver.click=async()=>{throw Error('must not click changed list');};changed.runtime.driver.capture=async()=>({...changed.frame,image:{...changed.frame.image,data:Buffer.alloc(256,1)}});
  assert.equal(await selectEligibleUnread(changed.runtime,changed.frame,1),null);assert.match(changed.trace.at(-1).errorMessage,/列表已变化/);
  const wrongError=fixture([candidate]);wrongError.runtime.driver.openWechatTarget=async()=>{throw Error('clipboard changed');};await assert.rejects(selectEligibleUnread(wrongError.runtime,wrongError.frame,1),/clipboard changed/);
});

test('a locally omitted first row needs a unique verified unread badge before using its visual row', async()=>{
  const {unreadAlignedRect}=require('../client/native-wechat/unread-router.cjs');
  const region={x:.1,y:.05,width:.3,height:.9},rect={x:0,y:.02,width:1,height:.07},rows=[{rect:{x:0,y:.1,width:1,height:.07}}];
  const unread={visibleTargets:[{normalizedX:.15,normalizedY:.09}]};
  assert(unreadAlignedRect(rect,rows,unread,region));assert.equal(unreadAlignedRect(rect,rows,{visibleTargets:[]},region),null);
  assert.equal(unreadAlignedRect({...rect,height:.3},rows,unread,region),null);
  const f=fixture([row('客户甲','private',{rect:{x:0,y:.05,width:1,height:.1}})]);
  f.runtime.resolvedUnreadState=async()=>({visibleTargets:[{normalizedX:.03,normalizedY:.06}]});
  f.runtime.driver.recognizeContactRows=async()=>[{title:'其他行',rect:{x:0,y:.3,width:1,height:.1}}];
  f.runtime.driver.openWechatTarget=async()=>{throw Error('微信搜索框位置或焦点无法核对');};f.runtime.driver.click=async()=>f.trace.push('aligned-click');
  assert.equal(await selectEligibleUnread(f.runtime,f.frame,1),f.frame);assert(f.trace.includes('aligned-click'));
});
