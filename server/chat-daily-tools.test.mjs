import test from 'node:test';
import assert from 'node:assert/strict';
import { absoluteSearchTerms, chatClock, dailyReply } from './chat-daily-tools.mjs';
import { planChat } from './chat-intent.mjs';
import { runLocalWebResearch } from './chat-local-research.mjs';

const clock = chatClock('America/Toronto', new Date('2026-12-02T01:30:00Z'));
const answer = question => dailyReply(question, clock);
test('uses the desktop time zone, including when UTC and local days differ', () => {
  assert.match(answer('今天是星期几？'), /2026-12-01，星期二/u);
  assert.match(answer('现在几点？'), /20:30.*America\/Toronto/u);
  assert.match(answer('东京现在几点？'), /2026-12-02.*10:30.*Asia\/Tokyo/u);
  assert.match(answer('今天加 7 天是几号？'), /2026-12-08/u);
  assert.match(answer('从昨天到后天还有几天？'), /3 天/u);
  assert.match(answer('2026-02-29星期几？'), /日期是否存在/u);
  assert.match(answer('北京时间上午9点是多伦多几点'), /2026-12-01.*20:00/u);
  assert.match(answer('2026-03-08多伦多2:30对应东京几点'), /当地时间因时钟调整而不存在/u);
  assert.match(answer('2026-11-01多伦多1:30对应东京几点'), /14:30.*15:30.*出现了两次/u);
  assert.doesNotThrow(() => chatClock('http://not-a-zone.example', clock.now));
  assert.equal(answer('日期格式怎么改'), '');
});

test('uses local calculation and maps only for applicable prompts', () => {
  assert.match(answer('算一下 (10+2) × 3'), /36/u);
  assert.match(answer('200元加13%税是多少钱'), /226 元/u);
  assert.match(answer('-40°C等于多少°F'), /-40 °F/u);
  assert.match(answer('5公里等于多少米'), /5,000 米/u);
  assert.match(answer('3公里等于多少公斤'), /不同的量/u);
  assert.match(answer('11/0'), /除以零/u);
  assert.match(answer('查一下天气'), /哪个城市/u);
  assert.match(answer('我现在在哪里'), /无法读取设备/u);
  assert.equal(answer('设置在哪'), '');
  assert.equal(answer('打开文档'), '');
  const mapUrl = new URL(answer('从多伦多联合车站到CN塔的步行路线').match(/\((https[^)]+)\)/u)[1]);
  assert.equal(mapUrl.origin, 'https://www.google.com');
  assert.equal(mapUrl.searchParams.get('origin'), '多伦多联合车站');
  assert.equal(mapUrl.searchParams.get('destination'), 'CN塔');
  assert.equal(mapUrl.searchParams.get('travelmode'), 'walking');
  for (const question of ['今天有什么新闻','多伦多天气怎么样','加元兑人民币汇率','东京塔几点关门']) {
    assert.equal(planChat(question, []).mode, 'search');
  }
  assert.equal(planChat('不联网，帮我查多伦多天气', []).mode, 'chat');
  assert.equal(planChat('我自己的文件中有没有多伦多天气记录', []).mode, 'chat');
});

test('news retrieval and synthesis use the real local date independently of publication dates', async () => {
  assert.match(absoluteSearchTerms("Today's news", clock), /2026-12-01/u);
  let searchWithDate = false, synthWithDate = false;
  const result = await runLocalWebResearch({
    question: '今天有什么新闻？', mode: 'search', clock,
    request(url) {
      searchWithDate = url.pathname.startsWith('/news') && url.searchParams.get('q').includes('2026-12-01');
      return new Response('<rss><item><title>合成测试新闻</title><description>用于验证时区</description><link>https://example.org/news</link><pubDate>Tue, 1 Dec 2026 22:00:00 GMT</pubDate></item></rss>');
    },
    generate(messages) {
      synthWithDate = messages[0].content[0].text.includes('2026-12-01') &&
        messages[0].content[0].text.includes('America/Toronto');
      return { text: '合成内容 [1]', model: 'fixture' };
    },
  });
  assert.equal(searchWithDate, true);
  assert.equal(synthWithDate, true);
  assert.equal(result.sources[0].url, 'https://example.org/news');
});
