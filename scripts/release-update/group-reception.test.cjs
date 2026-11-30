const { test } = require('node:test')
const assert = require('node:assert/strict')
const { inScope, tier, rankedRows, chooseAcrossPages, turnAtEdge } = require('./group-reception.cjs')

const rule = { reply_mode: 'all', group_self_names: ['Brian'], deny_titles: ['屏蔽联系人', '屏蔽群'] }

test('a numeric badge wins even when a higher row mentions the account', async () => {
  const names = ['普通讨论', '提及群', '未读联系人', '屏蔽联系人', '屏蔽群']
  const driver = { recognizeContactRows: async () => names.map((title, i) => ({
    title, preview_text: i === 1 ? '[有人@我] 这款可以自提吗？' : '',
    rect: { x: 0, y: i / 5, width: 1, height: .2 }
  })) }
  const markers = names.map((_, i) => ({ normalizedX: .3, normalizedY: (i + .5) / 5, badgeKind: i === 2 ? 'number' : 'dot' }))
  const ranked = await rankedRows(driver, {}, { x: 0, y: 0, width: 1, height: 1 }, markers, rule)
  assert.deepEqual(ranked.map(r => r.title), ['未读联系人', '提及群', '普通讨论'])
})

test('the sweep defers plain dots until it checks other pages for badges and self mentions', () => {
  const state = { tier: 0, edges: 0, direction: 'down' }
  const plain = { tier: 2 }, mention = { tier: 1 }, numbered = { tier: 0 }
  assert.equal(chooseAcrossPages(state, [plain]), null)
  turnAtEdge(state)
  assert.equal(chooseAcrossPages(state, [mention]), null)
  assert.equal(chooseAcrossPages(state, [numbered]), numbered)
  turnAtEdge(state)
  assert.equal(chooseAcrossPages(state, [plain]), null)
  assert.equal(chooseAcrossPages(state, [mention]), mention)
})

test('blocklist overrides allowlist for both kinds of conversation, including a group member count', () => {
  const restricted = { ...rule, reply_mode: 'allowlist', allow_titles: ['Test', ...rule.deny_titles] }
  assert.ok(inScope(restricted, 'Test（3）'))
  for (const title of ['屏蔽联系人', '屏蔽群 (6)', '其他人', 'Te…']) assert.ok(!inScope(restricted, title))
})

test('mention of another member or a longer nickname cannot promote the dot', () => {
  const dot = { badgeKind: 'dot' }
  assert.equal(tier(dot, '@Brian，店里有这款吗？', rule), 1)
  assert.equal(tier(dot, 'Alex: @Brian2 今天几点？', rule), 2)
  assert.equal(tier(dot, '@其他群友', rule), 2)
})

const { afterLastReply, lastSent } = require('./group-message-boundary.cjs')
test('a confirmed outgoing bubble separates an answered pickup question from later member chatter', () => {
  const old = {side:'in',text:'店家，能自提吗？'}, answer={side:'out',text:'可以自提。'}, latest={side:'in',text:'小林，球很好看。'}
  const receipt={incoming_summary:old.text,draft_text:answer.text}
  assert.deepEqual(afterLastReply([old,answer,latest],receipt),[latest])
  assert.deepEqual(afterLastReply([old,latest],receipt),[latest])
  assert.deepEqual(afterLastReply([old,answer,old],receipt),[old])
  assert.deepEqual(afterLastReply([old,answer],receipt),[])
})
test('the reply boundary uses a sent receipt for the same conversation', () => {
  const record={platform:'wechat',conversation_title:'Test (3)',model_request_id:'good',conversation_external_id:'one'}
  const state={requests:[record,{...record,model_request_id:'failed'},{...record,conversation_title:'Other'}],executions:[{request_id:'good',result:'sent'},{request_id:'failed',result:'failed'}]}
  assert.equal(lastSent(state,'wechat','Test','one'),record)
  assert.equal(lastSent(state,'wechat','Test','two'),undefined)
})
