import test from 'node:test';
import assert from 'node:assert/strict';
import { lookupDailyTool, onlineToolRequest } from './chat-daily-online.mjs';
import { chatClock } from './chat-daily-tools.mjs';
import { practicalReply } from './chat-practical-tools.mjs';
import { runSandbox, sandboxReady, wantsCodeRun } from './chat-sandbox.mjs';
import { planChat } from './chat-intent.mjs';

test('text transformations are deterministic except for explicit random picks', () => {
  assert.match(practicalReply('按行去重：a\nb\na'), /^处理后共 2 项[\s\S]*a\nb/u);
  assert.match(practicalReply('统计字数：你好 world'), /汉字 \*\*2\*\*.*词或数字项 \*\*1/u);
  assert.match(practicalReply('格式化 JSON：{"a":1}'), /\{\n  "a": 1\n\}/u);
  assert.match(practicalReply('Base64 解码：5L2g5aW9'), /你好/u);
  assert.match(practicalReply('URL 解码：%'), /格式有误/u);
  assert.match(practicalReply('从 7 到 7 随机选一个整数'), /\*\*7\*\*/u);
});

test('weather resolves city-local dates and reference rates use the publication date', async () => {
  const clock = chatClock('America/Toronto', new Date('2026-12-02T01:30:00Z'));
  const requests = [];
  async function request(url) {
    requests.push(url);
    if (url.hostname === 'geocoding-api.open-meteo.com') return Response.json({ results: [
      {name:'东京', country:'日本', latitude:35.68, longitude:139.69, timezone:'Asia/Tokyo', population:9000000 },
    ] });
    if (url.hostname === 'api.open-meteo.com') return Response.json({ daily: {
      time:['2026-12-02','2026-12-03'], weather_code:[0,61], temperature_2m_min:[4,5],
      temperature_2m_max:[17,13], precipitation_probability_max:[0,90],
    } });
    return Response.json({ date:'2026-12-01', base:'CAD', quote:'CNY', rate:4.6618 });
  }
  const forecast = await lookupDailyTool(onlineToolRequest('东京明天天气'), clock, undefined, request);
  assert.match(forecast, /2026-12-03 预报：有雨.*90%/u);
  assert.equal(requests[0].searchParams.get('countryCode'), 'JP');
  assert.equal(requests[1].searchParams.get('timezone'), 'Asia/Tokyo');
  const fx = await lookupDailyTool(onlineToolRequest('100加元换成人民币'), clock, undefined, request);
  assert.match(fx, /466\.18 CNY[\s\S]*2026-12-01 参考汇率/u);
  assert.equal(planChat('不联网，查一下东京明天天气', []).onlineTool, null);
});

test('run requests distinguish execution from syntax checking or discussion', () => {
  assert.equal(wantsCodeRun('运行这段代码'), true);
  assert.equal(wantsCodeRun('写一个函数并运行它'), true);
  assert.equal(wantsCodeRun('请先解释，不要运行代码'), false);
  assert.equal(wantsCodeRun('Python 怎么运行代码？'), false);
  assert.equal(wantsCodeRun('写一段 Python 代码\n\x60\x60\x60py\n# 运行示例\n\x60\x60\x60'), false);
});

test('JavaScript runs in an isolated interpreter, without host APIs', { skip: !sandboxReady('javascript') }, async () => {
  const result = await runSandbox('javascript', 'console.log(7 * 6, typeof process, typeof require, typeof fetch)');
  assert.equal(result.status,'ok');
  assert.equal(result.stdout.trim(),'42 undefined undefined undefined');
  assert.equal((await runSandbox('javascript','throw Error("example failure")')).status,'error');
  assert.equal((await runSandbox('javascript','while (true) {}')).status,'limit');
});

test('Python reads its standard library but cannot read host files or write to the runtime', { skip: !sandboxReady('python') }, async () => {
  const result = await runSandbox('python', [
    'import math, os',
    'assert not os.environ',
    'for name, mode in [("/etc/passwd","r"),("/lib/lf-readonly-test","w")]:',
    '  try: open(name, mode)',
    '  except OSError: pass',
    '  else: raise AssertionError("blocked filesystem access was granted")',
    'print(math.factorial(6))',
  ].join('\n'));
  assert.equal(result.status, 'ok', result.stderr);
  assert.equal(result.stdout.trim(), '720');
  assert.equal((await runSandbox('python', 'while True: pass')).status, 'limit');
});
