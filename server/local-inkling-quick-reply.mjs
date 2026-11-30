const modelAlias = 'inkling-2-mini-ud-q4-k-m';
const catalogueQuestion = /^(?:您好[，,]?\s*)?(?:请问\s*)?(?:商品|产品)编码\s*[:：]?\s*(tzdp\d{3,12})\s*对应的?(?:产品)?型号(?:是)?(?:什么|哪个|多少)[？?。\s]*$/iu;
const greeting = /^(?:你好|您好|你好呀|您好呀|哈喽)[！!。\s]*$/u;

export function isDedicatedInkling(config) {
  if (config.modelPool?.enabled) return false;
  const provider = config.provider ?? config.providers?.find(item => item.id === config.selectedProviderId);
  return provider?.baseUrl?.replace(/\/+$/, '') === 'http://127.0.0.1:18080/v1' && provider.model === modelAlias;
}

function typedPrivate(messages, question, title) {
  const user = messages.filter(message => message.role === 'user');
  if (user.length !== 1 || user[0].content.length !== 1 || user[0].content[0].type !== 'text') return false;
  try {
    const input = JSON.parse(user[0].content[0].text);
    return input.chat_type === 'private' && input.conversation === title && input.message === question;
  } catch {
    return false;
  }
}

export function quickInklingReply({ config, platform, agent, localContext, customerMessage, messages, retrieval, title, question, knowledge, lighting }) {
  if (platform !== 'wechat' || !title || lighting || typeof question !== 'string' ||
    (retrieval?.source !== 'wechat_plain_text_ocr' && !isDedicatedInkling(config))) return null;
  if (agent.reply_policy?.extra_prompt?.trim() || agent.operation_instructions?.length ||
    ['instructions', 'system_prompt', 'prompt', 'boundaries'].some(key => String(agent[key] ?? '').trim())) return null;
  const observedPrivate = retrieval?.decision === 'reply' && retrieval.message_context?.conversation_type === 'private'
    && retrieval.query === question && (!retrieval.observed_incoming || retrieval.observed_incoming === question);
  const previewPrivate = !retrieval && localContext.operation_mode === 'assisted' && customerMessage === question
    && typedPrivate(messages, question, title);
  if (!observedPrivate && !previewPrivate) return null;

  const input = question.normalize('NFKC').trim();
  const requestedCode = input.match(catalogueQuestion)?.[1]?.toLowerCase();
  let answer;
  if (requestedCode) {
    const matching = knowledge.filter(item => String(item.product_code ?? '').normalize('NFKC').trim().toLowerCase() === requestedCode);
    if (!matching.length) return null;
    const models = new Set(matching.map(item => String(item.product_model ?? '').trim()));
    if (models.size !== 1) return null;
    const [model] = models;
    if (!/^[\p{L}\p{N}][\p{L}\p{N}._/ +()-]{1,79}$/u.test(model) || /^(?:未记录|未知|无)$/u.test(model)) return null;
    const confirmed = matching.some(item => {
      const lines = String(item.text ?? '').split(/\r?\n/u, 8);
      return Number.isInteger(item.product_index) && item.product_index >= 0
        && lines.includes('产品型号：' + model)
        && lines.some(line => line.toLowerCase() === '商品编码：' + requestedCode);
    });
    if (!confirmed) return null;
    answer = `这个商品编码对应的型号是 ${model}。`;
  } else if (greeting.test(input) && !retrieval?.recent_context) {
    answer = '您好，有什么可以帮您？';
  } else {
    return null;
  }
  return {
    decision: 'reply', conversation: title, incoming_summary: question,
    message_context: retrieval?.message_context ?? { conversation_type: 'private', sender_names: [], mentioned_names: [] },
    contents: [{ type: 'text', text: answer }],
  };
}
