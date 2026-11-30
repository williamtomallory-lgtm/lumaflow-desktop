// A cheap final guard for common invented commercial terms. It complements retrieval;
// it is not a semantic proof of every paraphrase and never makes another model call.
const commercialTerms = /预约|节假日|周末|紧急|加急|质保|保修|免费|包邮|优惠|打折|现货|库存|发货|到货|定制|安装|工作日|尽快回复|全天|休息/gu;
const normalize = value => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/gu, '').replace(/\b0(?=\d:)/gu, '');
const caveat = /需要.{0,8}(?:核实|确认)|(?:先|再|待|帮您|为您|进一步).{0,5}(?:核实|确认)|(?:是否|能否|请问)|(?:资料|原文).{0,8}(?:未|没有|不含)|不能确认|尚未确认/u;
const budgetPromise = /(?:符合|满足|适合)(?:您|你|客户)?(?:的|这个|该)?预算[。！!，,\s]*$|(?:价格|费用|款式|款|它).{0,12}(?:预算内|预算范围内|不会超预算)[。！!，,\s]*$/u;

export function groundReply(decision, knowledge = [], { lighting = false } = {}) {
  if (decision.decision !== 'reply') return { decision, removed: 0 };
  const evidence = normalize(knowledge.map(item => `${item.text || item.content || ''}\n${item.usage_note || ''}`).join('\n'));
  let removed = 0;
  const contents = decision.contents.map(item => {
    if (item.type !== 'text') return item;
    const clauses = item.text.match(/[^。！？!?；;\n，,]+[。！？!?；;\n，,]?/gu) || [];
    const kept = clauses.filter(clause => {
      if (caveat.test(clause)) return true;
      const terms = clause.match(commercialTerms) || [];
      const numbers = clause.match(/\d+(?:[.:]\d+)*(?:\s*(?:w|k|mm|cm|元|块|天|年|个月|小时|分钟|%))?/giu) || [];
      const unsupported = (lighting && budgetPromise.test(clause))
        || terms.some(term => !evidence.includes(normalize(term))) || numbers.some(number => {
        const token = normalize(number), escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return !new RegExp('(?<![\\d.])' + escaped + '(?![\\d.])', 'u').test(evidence);
      });
      if (unsupported) removed++;
      return !unsupported;
    });
    let text = kept.join('').replace(/[，,；;]+$/u, '。').trim();
    // A greeting alone does not answer a business question whose entire factual answer failed the guard.
    if (removed && (!text || /^(?:您好|你好|好的|收到|谢谢)[！!。\s]*$/u.test(text))) text = '我们先核实一下这个信息，再和您确认。';
    return { ...item, text };
  });
  return { decision: { ...decision, contents }, removed };
}
