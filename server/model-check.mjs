import { readFile } from 'node:fs/promises';
import { generateText, handleReply } from './model-adapter.mjs';

export async function checkInference({ provider, mode, signal }) {
  const config = { provider, timeoutMs: 120000, maxOutputTokens: 1536 };
  const started = performance.now();
  let result;
  if (mode === 'vision') {
    const png = await readFile(new URL('../verification/synthetic-chat.png', import.meta.url));
    const reply = await handleReply({ config, signal,
      requestBody: { input: [{ role: 'user', content: [
        { type: 'input_text', text: '这是人工合成的聊天界面。请识别未回复的客户问题，使用提供的营业时间回答，并返回严格决策 JSON。' },
        { type: 'input_image', image_url: 'data:image/png;base64,' + png.toString('base64') },
      ] }], local_context: { conversation_title: '合成测试客户' } },
      agent: { id: 1, name: '连接测试', reply_style: '简洁', work_goal: '准确回答营业时间' },
      knowledge: [{ id: 'hours', agent_id: 1, file_name: '合成测试营业时间', status: 'ready', text: '营业时间为周一至周五09:00至17:00。这是合成测试数据。' }] });
    const text = (reply.local_decision.contents || []).map(row => row.text || '').join('\n');
    const verified = reply.local_decision.decision === 'reply'
      && /(?:09:00|9:00|9点|九点)/.test(text) && /(?:17:00|17点|十七点|下午5点|下午五点)/.test(text);
    result = { verified, model: reply.model, output: text, message: verified ? '视觉回复测试通过' : '模型已响应，但未通过合成截图的回答检查' };
  } else {
    const reply = await generateText({ config, signal, prompt: '这是连接测试，请只回复 LUMAFLOW_OK。' });
    const verified = reply.text.trim() === 'LUMAFLOW_OK';
    result = { verified, model: reply.model, output: reply.text.slice(0, 800), message: verified ? '文字回复测试通过' : '模型已响应，但未按测试要求返回' };
  }
  return { ...result, mode, providerId: provider.id, requestedModel: provider.model,
    elapsedMs: Math.round(performance.now() - started), checkedAt: new Date().toISOString(), syntheticOnly: true, messagesSent: false };
}
