import { chatClock } from './chat-daily-tools.mjs';

const rates = 'https://api.frankfurter.dev/v2/rate/';
const geo = 'https://geocoding-api.open-meteo.com/v1/search';
const meteo = 'https://api.open-meteo.com/v1/forecast';
const currency = new Map(Object.entries({ 美元:'USD', 美金:'USD', 加元:'CAD', 加币:'CAD', 人民币:'CNY', 欧元:'EUR', 港元:'HKD', 港币:'HKD', 日元:'JPY', 英镑:'GBP', 澳元:'AUD', 澳币:'AUD', 韩元:'KRW', 新台币:'TWD', 台币:'TWD', 新加坡元:'SGD', 瑞士法郎:'CHF', 印度卢比:'INR' }));
const aliases = new Map(Object.entries({ 多伦多:'Toronto, CA', 蒙特利尔:'Montreal, CA', 渥太华:'Ottawa, CA', 温哥华:'Vancouver, CA', 北京:'Beijing, CN', 上海:'Shanghai, CN', 广州:'Guangzhou, CN', 深圳:'Shenzhen, CN', 香港:'Hong Kong', 纽约:'New York, NY', 伦敦:'London, GB', 东京:'Tokyo, JP' }));
const number = digits => new Intl.NumberFormat('zh-CN', { maximumFractionDigits: digits });
const currencyName = raw => currency.get(raw) || (/^[a-z]{3}$/iu.test(raw) ? raw.toUpperCase() : '');
const currencyToken = '(?:' + [...currency.keys()].join('|') + '|[A-Z]{3})';
const exchangePattern = new RegExp('^(?:(?:当前|最新|今天)\\s*(?:的)?\\s*)?(?:(\\d{1,12}(?:\\.\\d{1,6})?)\\s*)?(' + currencyToken +
  ')\\s*(?:兑付?|对|换(?:成|算成|算为)?|等于|=|to|in|into|\\/)\\s*(?:多少|几)?\\s*(' + currencyToken + ')(?:\\s*(?:的)?(?:汇率|是多少|多少))?$', 'iu');

async function json(url, request, signal) {
  const response = await request(url, { redirect: 'error', signal });
  if (!response.ok) throw Error('data endpoint HTTP ' + response.status);
  return response.json();
}

export function onlineToolRequest(text) {
  const question = text.normalize('NFKC').trim().replace(/^(?:(?:请问|帮我|麻烦|请|查一下|查询|查查|看看|查)\s*)+/u, '').replace(/[。？?!！]+$/u,'').trim();
  const fx = exchangePattern.exec(question.replace(/^convert\s+/iu,''));
  if (fx) {
    const base = currencyName(fx[2]), quote = currencyName(fx[3]);
    return { kind: 'exchange', amount: Number(fx[1] || 1), base, quote };
  }
  const zh = /^(?:(今天|今日|明天|明日|后天|现在|当前|此刻)(?:的)?\s*)?(.{1,65}?)\s*(?:(今天|今日|明天|明日|后天|现在|当前|此刻)(?:的)?\s*)?(?:的)?(?:天气(?:预报|如何|怎么样|怎样|和气温)?|气温(?:是多少|多少)?|会下雨吗)$/u.exec(question);
  const en = /^(?:what(?:'s| is) (?:the )?)?(?:weather|forecast)(?: like)? (?:in|for) (.{2,65}?)(?: (today|now|tomorrow))?$/iu.exec(question);
  if (!zh && !en) return null;
  const place = (zh?.[2] || en?.[1]).trim().replace(/的$/u,'');
  if (/^(?:今天|明天|后天|现在|本地|当地|这里|附近|我这[里儿]|)$/u.test(place)) return { kind:'weather', place:'' };
  if (/[。；;！？\n/]/u.test(place) || /新闻|汇率|并且|同时|再查|附件|资料|文件|知识库|记录/u.test(place)) return null;
  const when = zh?.[3] || zh?.[1] || en?.[2]?.toLowerCase() || '现在';
  return { kind:'weather', place, days: /明天|明日|tomorrow/u.test(when) ? 1 : when === '后天' ? 2 : 0, current: /^(?:现在|当前|此刻|now)$/u.test(when) };
}

async function exchange(tool, request, signal) {
  const { base, quote, amount } = tool;
  if (base === quote) return '**' + number(6).format(amount) + ' ' + base + '**。';
  const url = new URL(rates + base + '/' + quote);
  const result = await json(url, request, signal);
  if (result?.base !== base || result?.quote !== quote || !/^\d{4}-\d{2}-\d{2}$/u.test(result.date) ||
    !Number.isFinite(result.rate) || result.rate <= 0) throw Error('invalid rate');
  const converted = number(quote === 'JPY' || quote === 'KRW' ? 0 : 2).format(amount * result.rate);
  return number(6).format(amount) + ' ' + base + ' ≈ **' + converted + ' ' + quote + '**。\n\n' +
    result.date + ' 参考汇率：1 ' + base + ' = ' + number(8).format(result.rate) + ' ' + quote +
    '。实际兑换金额取决于银行或支付平台的报价和手续费。[Frankfurter 数据](' + url.href + ')';
}

function placeName(row) {
  return [...new Set([row.name, row.admin1, row.country].filter(part => typeof part === 'string' && part.trim()))].join('，');
}

function condition(code) {
  if (!Number.isInteger(code)) return '';
  if (code === 0) return '晴';
  if (code <= 2) return '局部多云';
  if (code === 3) return '阴';
  if ([45,48].includes(code)) return '有雾';
  if (code >= 95) return '雷暴';
  if ((code >= 71 && code <= 77) || [85,86].includes(code)) return '降雪';
  if ([56,57,66,67].includes(code)) return '冻雨';
  if (code >= 51 && code <= 55) return '毛毛雨';
  return code >= 61 && code <= 82 ? '有雨' : '';
}

async function weather(tool, request, signal, clock) {
  if (!tool.place) return '你想查哪个城市的天气？';
  const location = new URL(geo);
  const alias = aliases.get(tool.place);
  const qualified = alias && /^(.+), (CA|CN|GB|JP)$/u.exec(alias);
  const name = qualified?.[1] || alias || tool.place.replaceAll('，', ',');
  location.search = new URLSearchParams({ name, count:'5', language:'zh', ...(qualified ? { countryCode: qualified[2] } : {}) });
  const data = await json(location, request, signal);
  const rows = Array.isArray(data?.results) ? data.results.filter(row => row.name && row.timezone && Number.isFinite(row.latitude) && Number.isFinite(row.longitude)) : [];
  if (!rows.length) return '天气服务找不到这个地点。试试补上城市所在的省或国家。';
  const [place, alternative] = rows;
  if (alternative?.name.toLowerCase() === place.name.toLowerCase() &&
      (alternative.population || 0) > (place.population || 0) / 4) {
    return '有多个同名城市。你想查 ' + [place, alternative].map(placeName).join('，还是 ') + '？';
  }
  const url = new URL(meteo);
  url.search = new URLSearchParams({ latitude:place.latitude, longitude:place.longitude, timezone:place.timezone, forecast_days:'3',
    current:'temperature_2m,apparent_temperature,weather_code', daily:'weather_code,temperature_2m_min,temperature_2m_max,precipitation_probability_max' });
  const forecast = await json(url, request, signal);
  const local = chatClock(place.timezone, clock.now);
  const expectedDay = new Date(local.day + 86_400_000 * tool.days).toISOString().slice(0,10);
  const index = forecast.daily?.time?.indexOf(expectedDay) ?? -1;
  const current = forecast.current;
  const freshness = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/u.test(current?.time || '') ?
    Math.abs(Date.parse(expectedDay + 'T' + local.time + ':00Z') - Date.parse(current.time + ':00Z')) : Infinity;
  const placeLabel = '**' + placeName(place) + '**';
  const output = [];
  if (tool.current && freshness <= 3 * 3_600_000 && Number.isFinite(current.temperature_2m)) {
    const actual = condition(current.weather_code);
    output.push('当地 ' + current.time.replace('T',' ') + (actual ? '，' + actual : '') + '，气温 **' + current.temperature_2m + '°C**' +
      (Number.isFinite(current.apparent_temperature) ? '，体感 ' + current.apparent_temperature + '°C' : '') + '。');
  }
  if (index >= 0) {
    const low = forecast.daily.temperature_2m_min?.[index], high = forecast.daily.temperature_2m_max?.[index];
    const precipitation = forecast.daily.precipitation_probability_max?.[index], summary = condition(forecast.daily.weather_code?.[index]);
    const details = [summary, Number.isFinite(low) && Number.isFinite(high) ? '最低 ' + low + '°C，最高 ' + high + '°C' : '',
      Number.isFinite(precipitation) ? '最高降水概率 ' + precipitation + '%' : ''].filter(Boolean);
    if (details.length) output.push(expectedDay + ' 预报：' + details.join('，') + '。');
  }
  if (!output.length) return placeLabel + ' 暂无可核实的天气数据。';
  if (tool.current && !output[0].startsWith('当地')) output.unshift('暂未取得近期的当前天气，以下是当天预报。');
  return placeLabel + '\n\n' + output.join('\n\n') + '\n\n[Open-Meteo 数据](' + url.href + ')';
}

export async function lookupDailyTool(tool, clock, signal, request = fetch) {
  const deadline = AbortSignal.timeout(8500);
  const limited = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    return await (tool.kind === 'exchange' ? exchange(tool, request, limited) : weather(tool, request, limited, clock));
  } catch {
    signal?.throwIfAborted();
    return (tool.kind === 'exchange' ? '汇率' : '天气') + '数据服务暂未返回可核实的结果。请稍后再试。';
  }
}
