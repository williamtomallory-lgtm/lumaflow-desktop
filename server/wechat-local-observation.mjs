const titleKey = value => String(value ?? '').normalize('NFKC').replace(/\s+/gu, '');
const excluded = ['文件传输助手', '微信团队', '服务通知', '订阅号消息', '微信支付'];

export function localWechatObservation(platform, rule, context) {
  const page = context.local_page;
  if (platform !== 'wechat' || page?.source !== 'wechat_plain_text_ocr' ||
      page.decision !== 'reply' || page.message_context?.conversation_type !== 'private' ||
      typeof page.conversation !== 'string' || page.conversation.length > 120 ||
      typeof page.query !== 'string' || !page.query.trim() || page.query.length > 100 ||
      /[\r\n\u0000]/u.test(page.query)) return null;
  const title = titleKey(page.conversation);
  if (!title || title !== titleKey(context.expected_wechat_title) || /…|\.{2,}|\(\d+\)$/u.test(title) ||
      (rule.known_chat_types || []).some(row => row.type === 'group' && titleKey(row.title).replace(/\(\d+\)$/u, '') === title)) return null;
  if ([...excluded, ...(rule.deny_titles || [])].some(value => titleKey(value) === title) ||
      (rule.reply_mode !== 'all' && !(rule.allow_titles || []).some(value => titleKey(value) === title))) return null;
  return {
    source: 'wechat_plain_text_ocr', decision: 'reply', conversation: context.expected_wechat_title.trim(), query: page.query.trim(),
    observed_incoming: page.query.trim(),
    message_context: { conversation_type: 'private', sender_names: [], mentioned_names: [] },
  };
}
