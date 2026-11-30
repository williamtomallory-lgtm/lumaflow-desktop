import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { eligibleUnread, hasSelfMention } from './wechat-routing.mjs';
const require=createRequire(import.meta.url);
const {selectEligibleUnread}=require('../client/native-wechat/unread-router.cjs');
const {mergeRecognizedRows,rowsFromOCR}=require('../client/native-wechat/contacts-ocr.cjs');
const row=(title,chat_type='private',extra={})=>({title,title_complete:true,chat_type,unread:true,...extra});
const rule={reply_mode:'all',group_reply_enabled:true,self_names:['客服甲']};
test('an OCR omission of a trailing ellipsis does not turn a longer name into a duplicate contact', () => {
  const image = { width: 240, height: 320, data: Buffer.alloc(240 * 320 * 4, 255) };
  const lines = [40, 120].map(y => ({ words: [{ text: '客户', x: 74, y, width: 35, height: 16 }] }));
  function ink(x, y, width, height) {
    for (let row = y; row < y + height; row++) {
      image.data.fill(0, (row * image.width + x) * 4, (row * image.width + x + width) * 4);
    }
  }
  for (const line of lines) ink(74, line.words[0].y, 35, 16);
  assert.equal(rowsFromOCR(image, lines)[0].duplicate_title, true);
  for (const x of [127, 132, 137]) ink(x, 133, 2, 2);
  const rows = rowsFromOCR(image, lines);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, '客户');
  assert.equal(rows[0].duplicate_title, false);
});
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
test('local OCR keeps a fully visible title near the top of the sidebar crop',()=>{
  const image={width:100,height:600,data:Buffer.alloc(100*600*4)};
  const rows=rowsFromOCR(image,[{words:[{text:'合成首条',x:24,y:8,width:24,height:10}]}]);
  assert.equal(rows[0]?.title,'合成首条');
  assert.equal(rows[0].rect.y,0);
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
  const f=fixture([row('客户甲')]);f.runtime.ensureActive=()=>{if(f.trace.includes('inspect'))throw Error('stopped');};await assert.rejects(selectEligibleUnread(f.runtime,f.frame,1),/stopped/);assert.deepEqual(f.trace,['inspect']);
});
test('unavailable keyboard search never clicks a row without local unread evidence',async()=>{
  const candidate=row('客户甲','private',{rect:{x:0,y:.2,width:1,height:.1}}),f=fixture([candidate]);
  f.runtime.driver.openWechatTarget=async()=>{throw Error('微信搜索框位置或焦点无法核对，本轮未输入。');};f.runtime.driver.click=async(x,y)=>f.trace.push(['click',x,y]);
  assert.equal(await selectEligibleUnread(f.runtime,f.frame,1),null);
  assert.equal(f.trace.some(item=>Array.isArray(item)),false);assert.match(f.trace.at(-1).errorMessage,/焦点/);
  const changed=fixture([candidate]);changed.runtime.driver.openWechatTarget=f.runtime.driver.openWechatTarget;changed.runtime.driver.click=async()=>{throw Error('must not click changed list');};changed.runtime.driver.capture=async()=>({...changed.frame,image:{...changed.frame.image,data:Buffer.alloc(256,1)}});
  assert.equal(await selectEligibleUnread(changed.runtime,changed.frame,1),null);assert.match(changed.trace.at(-1).errorMessage,/列表已变化/);
  const wrongError=fixture([candidate]);wrongError.runtime.driver.openWechatTarget=async()=>{throw Error('clipboard changed');};await assert.rejects(selectEligibleUnread(wrongError.runtime,wrongError.frame,1),/clipboard changed/);
});
test('a verified existing unread badge opens its exact private conversation', async () => {
  const candidate = row('合成客户', 'private', { rect: { x: 0, y: .2, width: 1, height: .068 } });
  const f = fixture([candidate]);
  f.frame.image = { width: 720, height: 900, data: Buffer.alloc(720 * 900 * 4) };
  const region = { x: .1, y: .05, width: .3, height: .94 };
  f.runtime.visual.layout = () => ({ conversationList: region, header: {} });
  f.runtime.resolvedUnreadState = async () => ({
    hasGlobalIndicator: true, visibleTargets: [{ normalizedX: .17, normalizedY: .25 }]
  });
  f.runtime.driver.recognizeContactRows = async () => [{ ...candidate, source: 'local_ocr' }];
  f.runtime.driver.click = async (x, y) => f.trace.push(['click', x, y]);
  f.runtime.driver.openWechatTarget = async () => assert.fail('verified unread row should open directly');
  f.runtime.agent.navigationCandidates = async (_png, { localNavigation }) => {
    assert.equal(localNavigation.rows[0].unread, true);
    return { source: 'local_ocr', frame_hash: localNavigation.frame_hash, candidates: [candidate] };
  };
  const selected = await selectEligibleUnread(f.runtime, f.frame, 1);
  assert.equal(selected.wechatTargetTitle, '合成客户');
  assert.equal(f.trace.length, 1);
  assert.equal(f.trace[0][0], 'click');
  assert.ok(f.trace[0][1] > .17 && f.trace[0][1] < .4);
  assert.ok(f.trace[0][2] > .25 && f.trace[0][2] < .3);
});
test('a blank local title uses the normal reply observation instead of a second model request',async()=>{
  const accepted=fixture([row('客户甲')]);
  accepted.runtime.driver.recognizeChatTitle=async()=> '';
  accepted.runtime.agent.observe=async()=>assert.fail('unexpected extra model request');
  assert.equal((await selectEligibleUnread(accepted.runtime,accepted.frame,1)).wechatTargetTitle,'客户甲');
  accepted.runtime.wechatNavigationCache.lastAttemptAt=Date.now()-1600;
  await selectEligibleUnread(accepted.runtime,accepted.frame,1);
  assert.equal(accepted.trace.filter(item=>item==='inspect').length,1);
});
