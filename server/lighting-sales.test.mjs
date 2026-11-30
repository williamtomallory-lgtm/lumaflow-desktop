import assert from 'node:assert/strict';
import test from 'node:test';
import { createLightingCatalogSearch, lightingReplyInstructions, planLightingReply } from './lighting-sales.mjs';
import { groundReply } from './answer-grounding.mjs';

test('lighting intake asks for an image or style and ordinary or model-specific messages keep their existing path', () => {
  const intake = planLightingReply('家里装修，客厅想配灯，有合适的吗？');
  assert.equal(intake.next, 'photo_or_style');
  assert.match(lightingReplyInstructions(intake, false), /装修效果图或实景图/);
  assert.equal(planLightingReply('你好！'), null);
  assert.equal(planLightingReply('衣柜的材质有哪些？'), null);
  assert.equal(planLightingReply('A120是什么材质？'), null);
});

test('lighting follow-ups keep the stated requirements and accept changes', () => {
  const plan = planLightingReply('没有效果图，灯罩换玻璃，直接给我推荐吧', {
    earlier: '选客厅新中式吊灯，灯体用铜材、灯罩用玉石，预算1500元以内。',
  });
  assert.deepEqual(
    [plan.mode, plan.reference, plan.style, plan.space, plan.type, plan.body, plan.shade, plan.budget, plan.next],
    ['quick', 'declined', '新中式', '客厅', '吊灯', '铜材', '玻璃', '预算1500元以内', ''],
  );
  assert.match(lightingReplyInstructions(plan, false), /给符合客户明确条件的首选/);
  const choice = planLightingReply('红木和铁艺灯体应该怎么选？');
  assert.equal(choice.mode, 'choices');
  assert.equal(choice.body, '');
  assert.equal(planLightingReply('想要新中式铁艺吊灯，灯罩用玻璃').next, 'budget');
  assert.equal(planLightingReply('不要新中式，看看北欧吊灯').style, '北欧');
});

test('verified current catalogue rows respect authorized scope, budget ceiling and stated material components', () => {
  const base = {
    name: '合成新中式客厅吊灯', product_code: 'fixture', style: '新中式', category: '吊灯', catalog_membership: 'current',
    raw_record: {}, evidence: [{}], review_status: '信息已交叉核对', display_price_cny: 1200,
    parameters: [{ name: '灯体材质', value: '铁艺' }, { name: '灯罩材质', value: '玻璃' }],
  };
  const document = (id, agent_id, products, customer_scope) => ({
    id, agent_id, customer_scope, extraction_status: 'ready', file_name: id,
    text: JSON.stringify({ kind: 'lumaflow-website-library-v1', products }),
  });
  const documents = [
    document('other-agent', 2, [{ ...base, model: 'OTHER-2' }]),
    document('other-customer', 1, [{ ...base, model: 'OTHER-3' }], '另一合成客户'),
    document('catalogue', 1, [
      { ...base, model: 'HIST-1', catalog_membership: 'historical' },
      { ...base, model: 'EXP-1', display_price_cny: 3000 },
      { ...base, model: 'WRONG-1', parameters: [{ name: '灯体材质', value: '红木' }, { name: '材质', value: '铁艺+玻璃' }] },
      { ...base, model: 'RIGHT-1' },
    ]),
  ];
  const find = createLightingCatalogSearch({ knowledge: documents });
  assert.deepEqual(find(1, planLightingReply('刚装修，在给客厅配灯')), []);
  const plan = planLightingReply('帮我选新中式客厅吊灯，铁艺灯体，玻璃灯罩，1500元以内');
  const matches = find(1, plan, '合成客户');
  assert.deepEqual(matches.map(row => row.product_model), ['RIGHT-1']);
  assert.match(matches[0].text, /灯体材质：铁艺/);
  assert.doesNotMatch(matches[0].text, /1200/);
  assert.equal(matches[0].source_locator, 'catalogue / 原始记录 4');
});

test('a design recommendation does not turn a snapshot price into a promise to meet the budget', () => {
  const choice = { decision: 'reply', contents: [{ type: 'text', text: '可以先看新中式铁艺吊灯，符合您的预算。' }] };
  const grounded = groundReply(choice, [], { lighting: true });
  assert.equal(grounded.decision.contents[0].text, '可以先看新中式铁艺吊灯。');
  assert.equal(grounded.removed, 1);
});
