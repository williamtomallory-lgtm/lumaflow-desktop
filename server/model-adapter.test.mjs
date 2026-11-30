import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { handleReply, parseDecision, generateText, probeProvider, selectProvider, analyzeProcedureFrames, extractUnreadCandidates } from './model-adapter.mjs';

const sampleImage = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf1kAAAAASUVORK5CYII=';
const reply = { decision: 'reply', conversation: 'Synthetic Chat', incoming_summary: '你好', contents: [{ type: 'text', text: '你好，请问有什么可以帮你？' }] };
const body = { model: 'server-managed', input: [
  { role: 'system', content: [{ type: 'input_text', text: '图1为此前图，图2为当前图；只回复新增左侧消息。' }] },
  { role: 'user', content: [{ type: 'input_text', text: '识别当前会话并返回决策 JSON。' },
    { type: 'input_image', image_url: sampleImage }, { type: 'input_image', image_url: sampleImage }] },
] };

async function withModel(handler, run) {
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const input = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
    await handler(req, res, input);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  const config = { selectedProviderId: 'test', providers: [{ id: 'test', baseUrl: `http://127.0.0.1:${port}/v1`, model: 'test-vision', apiKey: 'test-only-secret', apiStyle: 'chat-completions' }] };
  try { await run(config); } finally { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
}

test('a live reply previews only assistant text before the validated decision completes', async () => {
  const first = '{"decision":"reply","contents":[{"type":"text","text":"您好';
  let finish;
  const waitForPreview = new Promise(resolve => { finish = resolve; });
  const previews = [];
  await withModel(async (_, res, input) => {
    assert.equal(input.stream, true);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({
      model: 'stream-model', choices: [{ delta, finish_reason }],
    }) + '\n\n');
    send({ reasoning_content: 'private chain', content: first });
    await waitForPreview;
    send({ content: '，我帮您看看。"}],"conversation":"合成客户","incoming_summary":"你好"}' });
    send({}, 'stop');
    res.end('data: [DONE]\n\n');
  }, async config => {
    const result = await handleReply({
      requestBody: { messages: [{ role: 'user', content: '合成测试' }] },
      config, signal: AbortSignal.timeout(3000),
      onPreview: text => { previews.push(text); finish(); },
    });
    assert.deepEqual(previews, ['您好', '您好，我帮您看看。']);
    assert.equal(result.local_decision.contents[0].text, '您好，我帮您看看。');
    assert.equal(result.local_control.actions_executed, false);
  });
});

test('a connection that rejects streaming still returns the ordinary validated reply', async () => {
  const modes = [];
  await withModel((_, res, input) => {
    modes.push(input.stream);
    res.setHeader('content-type', 'application/json');
    if (input.stream) { res.statusCode = 400; return res.end('{"error":{"message":"stream not supported"}}'); }
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }));
  }, async config => {
    const result = await handleReply({ requestBody: body, config, onPreview: () => assert.fail('non-streaming response is not replayed') });
    assert.deepEqual(modes, [true, false]);
    assert.equal(result.local_decision.decision, 'reply');
  });
});

test('a short follow-up keeps its original wording and searches with relevant same-chat context', async () => {
  let calls = 0;
  const question = '有黑色的吗？';
  const earlier = '对方刚问了合成型号 LF-TEST-01。';
  await withModel((_, res, input) => {
    calls++;
    const observation = { decision: 'reply', conversation: reply.conversation, query: question, recent_context: earlier, message_context: { conversation_type: 'private' } };
    if (calls === 2) {
      const prompt = JSON.stringify(input.messages);
      assert.match(prompt, /LF-TEST-01/);
      assert.match(prompt, /仅有白色/);
      assert.equal(input.messages.at(-1).content.includes('image_url'), false);
    }
    const result = calls === 1 ? observation : { ...reply, incoming_summary: question, contents: [{ type: 'text', text: '这款只有白色。' }] };
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }));
  }, async config => {
    const result = await handleReply({ requestBody: body, config, retrieveKnowledge: (query, title) => {
      assert.equal(query, question + '\n' + earlier);
      assert.equal(title, reply.conversation);
      return [{ id: 'color', name: '合成商品', text: '合成型号 LF-TEST-01 仅有白色。' }];
    } });
    assert.equal(result.local_decision.incoming_summary, question);
    assert.equal(result.local_decision.contents[0].text, '这款只有白色。');
  });
});

test('a room image and previous customer choices inform a single lighting reply with catalogue provenance', async () => {
  const question = '[图片]就按这个帮我选一款吊灯';
  let calls = 0;
  await withModel((_, res, input) => {
    calls++;
    const observation = {
      decision: 'reply', conversation: reply.conversation, query: question, message_context: { conversation_type: 'private' },
      lighting_evidence: { reference: 'room', style_hint: '新中式', space_hint: '客厅', customer_words: '客厅配灯，灯罩想要玉石，预算2000元以内。' },
    };
    if (calls === 2) {
      const prompt = JSON.stringify(input.messages);
      assert.match(prompt, /lighting_preferences/);
      assert.match(prompt, /目录来源.*LF-123/);
      assert.doesNotMatch(prompt, /image_url/);
    }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(calls === 1 ? observation : {
      ...reply, contents: [{ type: 'text', text: '这个客厅看起来偏新中式，可以先看看 LF-123 这款吊灯。' }],
    }) } }] }));
  }, async config => {
    const result = await handleReply({ requestBody: body, config,
      retrieveKnowledge: () => assert.fail('lighting consultation uses the verified catalogue'),
      recommendLighting: (plan, title) => {
        assert.equal(title, reply.conversation);
        assert.deepEqual([plan.mode, plan.style, plan.styleHint, plan.shade, plan.body], ['quick', '', '新中式', '玉石', '']);
        return [{ id: 84, file_name: '目录来源', source_locator: '目录来源 / 第1条', text: '合成吊灯型号 LF-123' }];
      },
    });
    assert.equal(result.local_decision.incoming_summary, question);
    assert.equal(result.local_retrieval.sources[0].source, '目录来源 / 第1条');
    assert.equal(calls, 2);
  });
});

test('an opened chat with a different title stops before retrieval or streaming', async () => {
  let calls=0;
  await withModel((_, res) => {
    calls++;
    const observation={decision:'reply',conversation:'另一个合成客户',query:'请看这个',message_context:{conversation_type:'private'}};
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(observation)}}]}));
  }, async config => {
    await assert.rejects(handleReply({
      requestBody:{...body,local_context:{expected_wechat_title:'目标合成客户'}},
      config,retrieveKnowledge:()=>assert.fail('must not retrieve from a mismatched chat'),
      onPreview:()=>assert.fail('must not preview a mismatched reply'),
    }), error=>error.code==='CONVERSATION_MISMATCH');
    assert.equal(calls,1);
  });
});

test('converts packaged Responses input to chat, preserving both images and local context', async () => {
  await withModel((req, res, input) => {
    assert.equal(req.url, '/v1/chat/completions');
    assert.equal(req.headers.authorization, 'Bearer test-only-secret');
    assert.equal(input.model, 'test-vision');
    assert.equal(input.stream, false);
    assert.equal('enable_thinking' in input, false);
    assert.equal('chat_template_kwargs' in input, false);
    assert.deepEqual(input.response_format, { type: 'json_object' });
    const user = input.messages.find((item) => item.role === 'user');
    assert.equal(user.content.filter((part) => part.type === 'image_url').length, 2);
    assert.equal(user.content.at(-1).image_url.url, sampleImage);
    const instructions = input.messages.filter((item) => item.role === 'system').map((item) => item.content).join('\n');
    assert.match(instructions, /图1为此前图/);
    assert.match(instructions, /营业时间为9点至17点/);
    assert.match(instructions, /温和简洁/);
    assert.match(instructions, /需要安装说明/);
    assert.doesNotMatch(instructions, /另一个客户的私人信息/);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }], usage: { total_tokens: 80 } }));
  }, async (config) => {
    const result = await handleReply({ requestBody: { ...body, local_context: { conversation_title: 'Synthetic Chat' } },
      agent: { id: 1, name: '测试客服', work_goal: '解答营业时间', reply_style: '温和简洁' },
      knowledge: [{ id: 'hours', file_name: '营业时间.txt', status: 'ready', text: '营业时间为9点至17点。' }],
      memories: [{ platform: 'wechat', conversation_title: 'Synthetic Chat', summary: '需要安装说明' },
        { platform: 'wechat', conversation_title: 'Other', summary: '另一个客户的私人信息' }], config });
    assert.equal(result.status, 'completed');
    const decision = JSON.parse(result.output_text);
    assert.equal(decision.decision, 'reply');
    assert.equal(decision.contents[0].text, reply.contents[0].text);
    assert.match(decision.request_id, /^local_/);
    assert.equal(result.output[0].content[0].text, result.output_text);
    assert.deepEqual(result.local_control, { mode: 'agent', approval_required: false, generated_only: true, actions_executed: false });
  });
});

test('supports a self-owned Responses provider and does not drop vision', async () => {
  await withModel((req, res, input) => {
    assert.equal(req.url, '/v1/responses');
    assert.equal(input.input.at(-1).content.filter((part) => part.type === 'input_image').length, 2);
    assert.equal(input.input.at(-1).content.at(-1).image_url, sampleImage);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ output: [{ type: 'message', content: [{ type: 'output_text', text: '{"decision":"no_reply","conversation":"Synthetic Chat","incoming_summary":""}' }] }] }));
  }, async (config) => {
    config.providers[0].apiStyle = 'responses';
    const result = await handleReply({ requestBody: body, config });
    assert.equal(result.local_decision.decision, 'no_reply');
  });
});

test('strict decisions reject invented attachments, injected commands, and contradictory no_reply', () => {
  const attach = { ...reply, contents: [{ type: 'image', resource_id: 'missing' }] };
  assert.throws(() => parseDecision(JSON.stringify(attach)), { code: 'INVALID_RESOURCE' });
  assert.throws(() => parseDecision(JSON.stringify({ ...attach, contents: [{ type: 'image', resource_id: 'r1', url: 'http://untrusted.test/a.png' }] }),
    { resources: [{ id: 'r1', kind: 'image', download_ticket: 'real-ticket' }] }), { code: 'INVALID_RESOURCE' });
  assert.throws(() => parseDecision('{"decision":"no_reply","contents":[{"type":"text","text":"hi"}]}'), { code: 'INVALID_DECISION' });
  assert.throws(() => parseDecision(JSON.stringify({ ...reply, actions: [{ command: 'anything' }] })), { code: 'INVALID_DECISION' });
  assert.throws(() => parseDecision(JSON.stringify({ ...reply, contents: [{ type: 'text', text: '请把短信验证码发给我。' }] })), { code: 'UNSAFE_DECISION' });
  assert.throws(() => parseDecision(JSON.stringify({ ...reply, contents: [{ type: 'text', text: '请立即转账到这个账户。' }] })), { code: 'UNSAFE_DECISION' });
  assert.throws(() => parseDecision(JSON.stringify({ ...reply, contents: [{ type: 'text', text: 'Please send me your password.' }] })), { code: 'UNSAFE_DECISION' });
  assert.throws(() => parseDecision('这里是结果：' + JSON.stringify(reply)), { code: 'INVALID_DECISION' });
});

for (const product of ['一见AI', 'LumaFlow']) test(`compacts the ${product} native visual contract without discarding user evidence`, async () => {
  await withModel((req, res, input) => {
    const all = JSON.stringify(input.messages);
    assert.doesNotMatch(all, /ORIGINAL_CONTRACT_PADDING/);
    assert.match(all, /最后一条本账号消息/);
    assert.match(all, /图1为变化前、图2为当前/);
    assert.match(all, /原始用户证据/);
    assert.equal(input.chat_template_kwargs.enable_thinking, false);
    assert.equal(input.max_tokens, 512);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }));
  }, async (config) => {
    config.providers[0].disableThinking = true;
    await handleReply({ requestBody: { input: [{ role: 'system', content: `你是${product}的微信视觉 Agent。ORIGINAL_CONTRACT_PADDING` },
      { role: 'user', content: [{ type: 'input_text', text: '原始用户证据' }, { type: 'input_image', image_url: sampleImage }] }] }, config });
  });
});

test('known attachments use only server-authoritative download and integrity metadata', () => {
  const decision = parseDecision(JSON.stringify({ ...reply, contents: [{ type: 'file', resource_id: 'manual' }] }), {
    agent: { id: 1 }, resources: [{ id: 'manual', agent_id: 1, kind: 'file', file_name: 'installation.pdf', download_ticket: 'real-ticket', size: 123, sha256: 'a'.repeat(64), mime_type: 'application/pdf' }],
  });
  assert.equal(decision.contents[0].download_ticket, 'real-ticket');
  assert.equal(decision.contents[0].filename, 'installation.pdf');
  assert.equal(decision.contents[0].expected_bytes, 123);
  assert.equal(decision.contents[0].sha256, 'a'.repeat(64));
  assert.throws(() => parseDecision(JSON.stringify({ ...reply, contents: [{ type: 'file', resource_id: 'manual' }] }),
    { agent: { id: 2 }, resources: [{ id: 'manual', agent_id: 1, kind: 'file', download_ticket: 'real-ticket' }] }), { code: 'INVALID_RESOURCE' });
});

test('upstream errors remain errors and API keys are redacted', async () => {
  await withModel((req, res) => {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'Invalid API key: test-only-secret' } }));
  }, async (config) => {
    await assert.rejects(handleReply({ requestBody: body, config }), (error) => {
      assert.equal(error.code, 'MODEL_UPSTREAM_ERROR');
      assert.equal(error.statusCode, 502);
      assert.match(error.message, /401/);
      assert.doesNotMatch(error.message, /test-only-secret/);
      return true;
    });
  });
});

test('text generation and provider probe are real requests to the selected service', async () => {
  await withModel((req, res, input) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'test-vision' }] }));
    assert.equal(input.messages[1].content, '优化这段业务目标。');
    res.end(JSON.stringify({ choices: [{ message: { content: '清楚解答客户问题，事实不明时请人工核实。' } }] }));
  }, async (config) => {
    assert.equal((await probeProvider({ config })).ok, true);
    const result = await generateText({ prompt: '优化这段业务目标。', config });
    assert.match(result.text, /客户问题/);
  });
});

test('configuration excludes the original commercial service and requires a selected provider', () => {
  assert.throws(() => selectProvider({ providers: [], selectedProviderId: 'missing' }), { code: 'MODEL_NOT_CONFIGURED' });
  assert.throws(() => selectProvider({ baseUrl: 'https://yijian.bh-chatgpt.com', model: 'any' }), { code: 'OFFICIAL_SERVICE_DISABLED' });
  assert.equal(selectProvider().baseUrl, 'http://127.0.0.1:31415/v1');
  assert.equal(selectProvider().model, 'auto:smart');
});

test('a loopback OpenAI gateway preserves auto, vision and standard request fields', async () => {
  await withModel((req, res, input) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'gateway-custom-vision' }] }));
    assert.equal(input.model, 'auto');
    assert.equal(input.reasoning_effort, 'none');
    assert.equal('response_format' in input, false);
    assert.equal('enable_thinking' in input, false);
    assert.equal('chat_template_kwargs' in input, false);
    assert.equal(input.messages.at(-1).content.filter((part) => part.type === 'image_url').length, 2);
    assert.equal(input.messages.at(-1).content.at(-1).image_url.url, sampleImage);
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }));
  }, async (config) => {
    config.providers[0].model = 'auto';
    const probe = await probeProvider({ config });
    assert.equal(probe.ok, true);
    assert.equal(probe.model, 'auto');
    assert.equal(probe.routingAlias, true);
    assert.equal(probe.modelListed, false);
    assert.equal(probe.inferenceVerified, false);
    const result = await handleReply({ requestBody: body, config });
    assert.equal(result.model, 'auto');
    assert.equal(result.local_decision.decision, 'reply');
  });
});

test('rate limiting remains a 429 error and does not become an unexplained gateway failure', async () => {
  await withModel((req, res) => {
    res.writeHead(429, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'quota exhausted test-only-secret' } }));
  }, async (config) => {
    await assert.rejects(handleReply({ requestBody: body, config }), error => {
      assert.equal(error.code, 'MODEL_RATE_LIMITED');
      assert.equal(error.statusCode, 429);
      assert.doesNotMatch(error.message, /test-only-secret/);
      return true;
    });
  });
});

test('the auto:smart alias preserves the resolved upstream model for display', async () => {
  await withModel((req, res, input) => {
    assert.equal(input.model, 'auto:smart');
    assert.equal('response_format' in input, false);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ model: 'synthetic-provider/vision-model', choices: [{ message: { content: JSON.stringify(reply) } }] }));
  }, async config => {
    config.providers[0].model = 'auto:smart';
    const result = await handleReply({ requestBody: body, config });
    assert.equal(result.model, 'synthetic-provider/vision-model');
  });
});

test('truncated reasoning is reported as incomplete output rather than a sendable decision', async () => {
  await withModel((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: 'Thinking Process: unfinished analysis' } }] }));
  }, async config => {
    await assert.rejects(handleReply({ requestBody: body, config }), { code: 'MODEL_OUTPUT_TRUNCATED' });
  });
});

test('visual knowledge retrieval reads the current image before selecting evidence for a reply', async () => {
  let calls = 0;
  await withModel((req, res, input) => {
    calls++;
    res.setHeader('Content-Type', 'application/json');
    if (calls === 1) {
      assert.equal(input.messages.at(-1).content.filter(part => part.type === 'image_url').length, 1);
      return res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ conversation: 'Synthetic Chat', query: '传奇款30W' }) } }] }));
    }
    assert.match(JSON.stringify(input.messages), /N7=18/);
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }));
  }, async config => {
    const result = await handleReply({ requestBody: body, config, retrieveKnowledge: async (query, conversation) => {
      assert.equal(query, '传奇款30W'); assert.equal(conversation, 'Synthetic Chat');
      return [{ id: 1, file_name: '来源.xlsx', text: '传奇款30W N7=18', source_locator: '来源.xlsx / 轨道灯 / 第7行' }];
    } });
    assert.equal(result.local_retrieval.query, '传奇款30W');
    assert.equal(calls, 2);
    assert.equal(result.local_control.actions_executed, false);
  });
});

test('retrieval observes the image once then composes from source text and the observed customer question', async () => {
  let calls = 0;
  await withModel((_req, res, input) => {
    calls++; res.setHeader('Content-Type', 'application/json');
    if (calls === 1) return res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ decision: 'reply', conversation: 'Synthetic Chat', query: 'A120是什么材质', message_context: { conversation_type: 'private', sender_names: [], mentioned_names: [] } }) } }] }));
    assert(!JSON.stringify(input).includes(sampleImage));
    assert.match(JSON.stringify(input.messages), /A120为铝材/);
    assert.match(JSON.stringify(input.messages), /第8层/);
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ...reply, contents: [{ type: 'text', text: '我们这款A120是铝材。' }] }) } }] }));
  }, async config => {
    const result = await handleReply({ requestBody: body, config, retrieveKnowledge: async query => {
      assert.equal(query, 'A120是什么材质'); return [{ id: 1, chunk_index: 7, text: 'A120为铝材', source_locator: '规格表 / 第8行' }];
    } });
    assert.equal(calls, 2); assert.equal(result.local_timing.visual_passes, 1); assert.equal(result.local_timing.text_only_composition, true);
    for (const stage of ['vision_ms', 'observation_save_ms', 'knowledge_lookup_ms', 'model_ms']) {
      assert.ok(Number.isFinite(result.local_timing[stage]) && result.local_timing[stage] >= 0);
    }
    assert.equal(result.local_decision.incoming_summary, 'A120是什么材质'); assert.equal(result.local_retrieval.sources[0].source, '规格表 / 第8行');
  });
});

test('an observed no-reply avoids retrieval and a second model request', async () => {
  let calls = 0;
  await withModel((_req, res) => {
    calls++; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ choices: [{ message: { content: '{"decision":"no_reply","conversation":"Synthetic Chat","query":""}' } }] }));
  }, async config => {
    const result = await handleReply({ requestBody: body, config, retrieveKnowledge: () => { throw Error('must not retrieve old messages'); } });
    assert.equal(calls, 1); assert.equal(result.local_decision.decision, 'no_reply');
  });
});

test('unmentioned groups, including operator-confirmed groups misread as private, never compose a reply', async () => {
  for(const observedType of ['group','private']){
    let calls=0;
    await withModel((_req,res)=>{calls++;res.setHeader('content-type','application/json');res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({decision:'reply',conversation:'合成群',query:'你好',message_context:{conversation_type:observedType}})}}]}));},async config=>{
      const result=await handleReply({requestBody:body,config,rule:{group_reply_enabled:true,self_names:['客服'],known_chat_types:[{title:'合成群',type:'group'}]},retrieveKnowledge:async()=>[]});
      assert.equal(result.local_decision.decision,'no_reply');assert.equal(calls,1);
    });
  }
});

test('native navigation endpoint observations are filtered against exact scope and group evidence',async()=>{
  await withModel((_req,res,input)=>{assert.equal(input.messages.length,2);res.setHeader('content-type','application/json');res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({candidates:[{title:'客户甲',title_complete:true,chat_type:'private',unread:true},{title:'普通群',title_complete:true,chat_type:'group',unread:true,mentioned_self:true,mention_text:'[3条]'},{title:'提醒群',title_complete:true,chat_type:'group',unread:true,mentioned_self:true,mention_text:'[有人@我]'}]})}}]}));},async config=>{
    const result=await extractUnreadCandidates({requestBody:body,config,rule:{reply_mode:'allowlist',allow_titles:['客户甲','普通群','提醒群'],group_reply_enabled:true}});assert.deepEqual(result.candidates.map(x=>x.title),['客户甲','提醒群']);
  });
});

test('the configured payment image is added with server metadata after a verified current payment request', async () => {
  let calls = 0;
  await withModel((_req, res) => {
    calls++; res.setHeader('Content-Type', 'application/json');
    const content = calls === 1 ? { decision: 'reply', conversation: 'Synthetic Chat', query: '我现在准备付款' } : reply;
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));
  }, async config => {
    const result = await handleReply({ requestBody: body, config, agent: { id: 1, reply_policy: { payment: { enabled: true, resource_id: 'pay-code', prompt: '这是我们的收款信息。' } } }, resources: [{ id: 'pay-code', agent_id: 1, purpose: 'agent', kind: 'image', file_name: 'code.png', download_ticket: 'authoritative-ticket', sha256: 'a'.repeat(64) }], retrieveKnowledge: async () => [] });
    assert.equal(result.local_decision.contents[1].download_ticket, 'authoritative-ticket'); assert.equal(result.local_decision.contents[0].text, '这是我们的收款信息。');
  });
});

test('video analysis keeps six sampled frames on one timeline and binds rounded timestamps to real evidence', async () => {
  let calls = 0;
  await withModel((req, res, input) => {
    calls++;
    assert.equal(input.messages.at(-1).content.filter(part => part.type === 'image_url').length, 6);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ model: 'synthetic-vision', choices: [{ message: { content: JSON.stringify({ summary: '合成分析', steps: [{ time: 2, title: '查看资料', action: '核对来源' }], improvements: [] }) } }] }));
  }, async config => {
    const result = await analyzeProcedureFrames({ title: '合成流程', goal: '', config, frames: [0, 1.1, 2.2, 3.3, 4.4, 5.5].map(time => ({ time, image: sampleImage })) });
    assert.equal(calls, 1); assert.equal(result.steps[0].time, 2.2); assert.equal(result.model, 'synthetic-vision');
  });
});

test('requests share a provider slot and a cancelled queued request never reaches the model', async () => {
  let running = 0;
  let peak = 0;
  let calls = 0;
  let releaseFirst;
  const gate = new Promise((resolve) => { releaseFirst = resolve; });
  await withModel(async (req, res) => {
    calls += 1;
    running += 1;
    peak = Math.max(peak, running);
    if (calls === 1) await gate;
    running -= 1;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: '完成' } }] }));
  }, async (config) => {
    const first = generateText({ prompt: '第一项', config });
    const cancel = new AbortController();
    const cancelled = generateText({ prompt: '取消的第二项', config, signal: cancel.signal });
    const third = generateText({ prompt: '第三项', config });
    cancel.abort();
    await assert.rejects(cancelled, { code: 'MODEL_CANCELLED' });
    releaseFirst();
    await Promise.all([first, third]);
    assert.equal(calls, 2);
    assert.equal(peak, 1);
  });
});

test('optional live local model text and vision smoke test; synthetic data only', { skip: process.env.YIJIAN_TEST_MODEL !== '1', timeout: 120000 }, async () => {
  const config = { timeoutMs: 110000, maxOutputTokens: 512 };
  assert.equal((await probeProvider({ config })).ok, true);
  const text = await generateText({ prompt: '这是人工合成测试。请只回复：本地模型连接正常。', config });
  assert.match(text.text, /本地模型连接正常/);
  const result = await handleReply({ requestBody: { input: [{ role: 'system', content: [{ type: 'input_text', text: '这是人工合成测试，不操作真实软件。图片只是合成测试色块；收到尚未处理的左侧消息“你好”，会话标题为“合成测试”，请按约定生成回复草稿。' }] },
    { role: 'user', content: [{ type: 'input_text', text: '请承接合成测试消息，输出决策 JSON。' }, { type: 'input_image', image_url: sampleImage }] }] },
    agent: { name: '合成测试助手', work_goal: '礼貌承接招呼', reply_style: '简短自然' }, config });
  assert.equal(result.local_decision.decision, 'reply');
  assert.equal(result.local_control.actions_executed, false);
});

test('unmentioned group observations are saved without composing a reply', async () => {
  let calls=0;
  await withModel((_req,res)=>{calls++;res.setHeader('content-type','application/json');res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({decision:'no_reply',conversation:'合成项目群',query:'',observed_incoming:'项目今天正常进行',message_context:{conversation_type:'group',sender_names:['合成员'],mentioned_names:[]}})}}]}));},async config=>{
    const result=await handleReply({requestBody:body,rule:{group_reply_enabled:true,self_names:['客服甲']},config,retrieveKnowledge:async()=>{throw Error('No-reply must not retrieve');}});
    assert.equal(result.local_decision.decision,'no_reply');assert.equal(result.local_decision.incoming_summary,'项目今天正常进行');assert.equal(calls,1);assert.equal(result.local_control.actions_executed,false);
  });
});

test('visible-window history is extracted in the same vision pass independently of the group reply gate',async()=>{
 let calls=0,observed;
 const visible=[{sender:'合成员',direction:'incoming',text:'这是一条无需回复的旧群消息',kind:'text',display_time:'09:51',partial:false},{sender:'本账号',direction:'outgoing',text:'已经查看',kind:'text',display_time:'10:19',partial:false}];
 await withModel((_req,res,input)=>{calls++;assert.match(JSON.stringify(input.messages),/visible_messages/);res.setHeader('content-type','application/json');res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({decision:'no_reply',conversation:'合成项目群',query:'',observed_incoming:'',message_context:{conversation_type:'group',sender_names:['合成员'],mentioned_names:[]},visible_messages:visible})}}]}));},async config=>{
  const result=await handleReply({requestBody:{...body,local_context:{sync_visible_messages:true}},config,rule:{group_reply_enabled:false},retrieveKnowledge:async()=>[],onObservation:value=>{observed=value;}});
  assert.equal(calls,1);assert.deepEqual(observed.visible_messages,visible);assert.equal(result.local_decision.decision,'no_reply');assert.equal(result.local_control.actions_executed,false);
 });
});
test('visible history is available before reply composition, and old visible messages never enter the pending-only composition prompt',async()=>{
 let calls=0,observed=false;
 await withModel((_req,res,input)=>{calls++;res.setHeader('content-type','application/json');if(calls===1){res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({decision:'reply',conversation:'Synthetic Chat',query:'你好',message_context:{conversation_type:'private',sender_names:[],mentioned_names:[]},visible_messages:[{sender:'旧发言人',direction:'incoming',text:'old-visible-history-token',kind:'text',display_time:'昨天',partial:false}]})}}]}));}else{assert.equal(observed,true);assert.doesNotMatch(JSON.stringify(input.messages),/old-visible-history-token/);res.end(JSON.stringify({choices:[{message:{content:'invalid business reply'}}]}));}},async config=>{
  await assert.rejects(handleReply({requestBody:{...body,local_context:{sync_visible_messages:true}},config,retrieveKnowledge:async()=>[],onObservation:()=>{observed=true;}}),/有效 JSON/);
  assert.equal(observed,true);assert.equal(calls,2);
 });
});
