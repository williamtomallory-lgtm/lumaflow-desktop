import { candidateEpochs } from './task-schedule.mjs';

const dayMs = 86_400_000;
const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
const relativeDays = new Map(Object.entries({ 前天: -2, 昨天: -1, 昨日: -1, 今天: 0, 今日: 0, 明天: 1, 明日: 1, 后天: 2, yesterday: -1, today: 0, tomorrow: 1 }));

const cities = [
  ['America/Toronto', '多伦多', '渥太华', '蒙特利尔', 'toronto', 'ottawa', 'montreal'],
  ['America/Vancouver', '温哥华', 'vancouver'], ['America/Edmonton', '卡尔加里', '埃德蒙顿', 'calgary', 'edmonton'],
  ['America/New_York', '纽约', '波士顿', '华盛顿', 'new york', 'boston', 'washington dc'],
  ['America/Los_Angeles', '洛杉矶', '旧金山', '西雅图', 'los angeles', 'san francisco', 'seattle'],
  ['America/Chicago', '芝加哥', 'chicago'], ['America/Mexico_City', '墨西哥城', 'mexico city'],
  ['America/Sao_Paulo', '圣保罗', 'são paulo', 'sao paulo'],
  ['Asia/Shanghai', '北京', '上海', '广州', '深圳', '杭州', '成都', '北京时间', '中国', 'beijing', 'shanghai', 'guangzhou', 'shenzhen', 'china'],
  ['Asia/Hong_Kong', '香港', 'hong kong'], ['Asia/Taipei', '台北', 'taipei'],
  ['Asia/Tokyo', '东京', '大阪', '日本', 'tokyo', 'osaka', 'japan'],
  ['Asia/Seoul', '首尔', 'seoul'], ['Asia/Singapore', '新加坡', 'singapore'],
  ['Asia/Kolkata', '新德里', '孟买', 'new delhi', 'mumbai'], ['Asia/Bangkok', '曼谷', 'bangkok'],
  ['Asia/Dubai', '迪拜', 'dubai'], ['Europe/London', '伦敦', '英国', 'london', 'uk'],
  ['Europe/Paris', '巴黎', 'paris'], ['Europe/Berlin', '柏林', 'berlin'],
  ['Australia/Sydney', '悉尼', 'sydney'], ['Australia/Melbourne', '墨尔本', 'melbourne'],
  ['Pacific/Auckland', '奥克兰', 'auckland'],
];
const zones = new Map(cities.flatMap(([zone, ...names]) => names.map(name => [name, zone])));
function knownZone(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 80 || !/^(?:UTC|GMT|[a-z_+-]+(?:\/[a-z0-9_+-]+)+)$/iu.test(name)) return null;
  try { return new Intl.DateTimeFormat('en', { timeZone: name }).resolvedOptions().timeZone; }
  catch { return null; }
}
function cityZone(name) {
  const key = name.trim().toLowerCase();
  return zones.get(key) || knownZone(name.trim());
}
export function chatClock(timeZone, now = new Date()) {
  const zone = knownZone(timeZone) || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'shortOffset',
  }).formatToParts(now).map(({ type, value }) => [type, value]));
  const day = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
  const date = isoDay(day);
  const time = parts.hour + ':' + parts.minute;
  return { zone, date, day, time, now, label: date + ' ' + weekdays[new Date(day).getUTCDay()] + ' ' + time + '（' + zone + '，' + parts.timeZoneName + '）' };
}
function isoDay(day) { return new Date(day).toISOString().slice(0, 10); }
function localDate(day) { return isoDay(day) + '，' + weekdays[new Date(day).getUTCDay()]; }
function parseDay(value, clock) {
  const relative = relativeDays.get(value.toLowerCase());
  if (relative !== undefined) return clock.day + relative * dayMs;
  const matches = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/u.exec(value);
  if (!matches) return null;
  const expected = matches.slice(1).map((part, i) => part.padStart(i ? 2 : 4, '0')).join('-');
  const day = Date.parse(expected);
  return Number.isFinite(day) && isoDay(day) === expected ? day : null;
}
const datePattern = '(?:\\d{4}[-/.年]\\d{1,2}[-/.月]\\d{1,2}日?|前天|昨天|昨日|今天|今日|明天|明日|后天|yesterday|today|tomorrow)';
const dateDifference = new RegExp('^(?:从\\s*)?(' + datePattern + ')\\s*(?:到|至)\\s*(' + datePattern + ')\\s*(?:相隔|间隔|相差|差|还有|一共)?\\s*(?:多少|几)天$', 'iu');
const dateShift = new RegExp('^(?:从\\s*)?(' + datePattern + ')\\s*(?:(加上?|减去?|往后|往前)\\s*(\\d{1,6})\\s*天|(\\d{1,6})\\s*天\\s*(前|后))\\s*(?:(?:是|是哪)?\\s*(?:哪天|几号|什么日期|星期几|周几))?$', 'iu');
const dateQuestion = new RegExp('^(' + datePattern + ')\\s*(?:(?:是|的日期是)?\\s*(?:几月几号|几月几日|几号|哪天|星期几|礼拜几|周几|什么日期|日期))$', 'iu');

function convertTime(question, clock) {
  const match = /^(?:(前天|昨天|今天|明天|后天|\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?)\s*)?(.{1,45}?)\s*(?:时间)?\s*(上午|下午|早上|晚上|凌晨|中午)?\s*(\d{1,2})(?:[:：]([0-5]\d)|点(?:(\d{1,2})分?|半)?)\s*(?:是|对应|换算成|换算到|等于)\s*(.{1,45}?)\s*(?:时间)?\s*(?:的)?(?:几点(?:钟)?|什么时间|什么时刻)$/u.exec(question);
  if (!match) return '';
  const [, date, source, period, hourText, colonMinutes, pointMinutes, target] = match;
  const sourceZone = cityZone(source), targetZone = cityZone(target);
  if (!sourceZone || !targetZone) return '';
  const start = new Date(date ? parseDay(date, chatClock(sourceZone, clock.now)) ?? NaN : chatClock(sourceZone, clock.now).day);
  let hour = Number(hourText);
  const minute = Number(colonMinutes || pointMinutes || (/\d点半/u.test(question) ? 30 : 0));
  if (!Number.isFinite(start.getTime()) || minute > 59 || hour > 23 || (period && (hour === 0 || hour > 12))) return '请检查输入的日期和时间。';
  if (period) {
    const pm = /下午|晚上/u.test(period) || (period === '中午' && hour <= 2);
    hour = hour % 12 + (pm || period === '中午' && hour === 12 ? 12 : 0);
  }
  const moments = candidateEpochs({ year: start.getUTCFullYear(), month: start.getUTCMonth() + 1, day: start.getUTCDate(), hour, minute }, sourceZone);
  if (!moments.length) return '这个当地时间因时钟调整而不存在。请换一个时间。';
  const times = moments.map(seconds => chatClock(targetZone, new Date(seconds * 1000)).label);
  const prefix = '**' + source + ' ' + isoDay(start.getTime()) + ' ' + String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0') + '** 对应 **' + target + '** 的 ';
  return prefix + times.join(' 或 ') + '。' + (times.length > 1 ? '原时区在当天把时钟拨回，这个当地时间出现了两次。' : '');
}

function calendarAnswer(question, clock) {
  const match = dateDifference.exec(question);
  if (match) {
    const from = parseDay(match[1], clock), to = parseDay(match[2], clock);
    if (from === null || to === null) return '请检查起止日期是否存在。';
    return '从 ' + isoDay(from) + ' 到 ' + isoDay(to) + ' 相隔 **' + Math.abs((to - from) / dayMs) + ' 天**。';
  }
  const shift = dateShift.exec(question);
  if (shift) {
    const start = parseDay(shift[1], clock);
    if (start === null) return '请检查起始日期是否存在。';
    const sign = /减|前/u.test(shift[2] || shift[5]) ? -1 : 1;
    const end = start + sign * Number(shift[3] || shift[4]) * dayMs;
    if (end < Date.UTC(1000, 0) || end >= Date.UTC(10000, 0)) return '计算结果超出了可显示的日期范围。';
    return '结果是 **' + localDate(end) + '**。';
  }
  const date = dateQuestion.exec(question)?.[1];
  if (date) {
    const answerDay = parseDay(date, clock);
    return answerDay === null ? '请检查这个日期是否存在。' : '**' + localDate(answerDay) + '**。';
  }
  if (/^(?:(?:现在|今天|今日)?(?:本地|当地)?(?:是)?(?:几月几日(?:星期几)?|几月几号(?:星期几)?|星期几|礼拜几|周几|几号|日期)|今天是哪一天|what(?:'s| is) (?:the )?(?:date(?: today)?|today's date)|what day is it)$/iu.test(question)) return '**' + localDate(clock.day) + '**（' + clock.zone + '）。';
  if (/^(?:(?:现在|当地|本地)?(?:几点(?:了)?|现在时间|当前时间|本地时间|当地时间|时间|时间是多少)|what time is it(?: now)?)$/iu.test(question)) return '**' + clock.label + '**。';
  const world = /^(?:请问\s*)?(.{1,65}?)\s*(?:当地|那边|的)?\s*(?:现在|当前)?\s*(?:几点(?:了)?|时间(?:是多少)?|今天(?:是)?(?:几号|星期几))$|^what time is it in (.{1,65})$/iu.exec(question);
  if (world) {
    const city = (world[1] || world[2]).trim(), zone = cityZone(city);
    if (zone) return '**' + city + '** · ' + chatClock(zone, clock.now).label + '。';
  }
  return '';
}

const decimal = '(?:\\d+(?:\\.\\d+)?|\\.\\d+)';
const numberFormat = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 12 });
const show = value => numberFormat.format(value);
const units = new Map();
for (const [dimension, values] of Object.entries({
  length: [[1,'米','m'],[1000,'千米','公里','km'],[0.01,'厘米','cm'],[0.001,'毫米','mm'],[0.0254,'英寸','in','inch','inches'],[0.3048,'英尺','ft','feet'],[0.9144,'码','yd'],[1609.344,'英里','mi','mile','miles']],
  mass: [[1,'千克','公斤','kg'],[0.5,'斤'],[0.001,'克','g'],[0.000001,'毫克','mg'],[1000,'吨','t'],[0.45359237,'磅','lb','lbs'],[0.028349523125,'盎司','oz']],
  volume: [[1,'升','l'],[0.001,'毫升','ml'],[3.785411784,'美制加仑','us gal'],[4.54609,'英制加仑','uk gal']],
  duration: [[1,'秒','s'],[60,'分钟','min'],[3600,'小时','h'],[86400,'天','d'],[604800,'周']],
  speed: [[1,'米/秒','m/s'],[1/3.6,'公里/小时','千米/时','km/h','kph'],[0.44704,'英里/小时','mph']],
  area: [[1,'平方米','m²','m2'],[0.09290304,'平方英尺','ft²','ft2'],[10000,'公顷','ha'],[1e6,'平方公里','km²','km2']],
  data: [[1,'byte','bytes','字节'],[1e3,'KB'],[1e6,'MB'],[1e9,'GB'],[1e12,'TB'],[1024,'KiB'],[1024**2,'MiB'],[1024**3,'GiB']],
  temperature: [['C','°C','℃','摄氏度','摄氏'],['F','°F','℉','华氏度','华氏'],['K','开尔文','kelvin']],
})) for (const [factor, ...names] of values) for (const name of names) units.set(name, { dimension, factor });
const unitNames = [...units.keys()].sort((a,b) => b.length-a.length).map(value => RegExp.escape(value)).join('|');
const unitRequest = new RegExp('^([+-]?' + decimal + ')\\s*(' + unitNames + ')\\s*(?:换算成|等于|转换成|换成|是|=|to|in)\\s*(?:多少|几)?\\s*(' + unitNames + ')$', 'u');
const percentage = new RegExp('^(' + decimal + ')\\s*(?:元|美元|加元)?\\s*(?:的\\s*(' + decimal + ')\\s*%|(?:打\\s*(' + decimal + ')\\s*折)|(?:加\\s*(' + decimal + ')\\s*%\\s*(?:税|小费|服务费)?))\\s*(?:(?:是|等于)?(?:多少|多少钱))?$', 'u');

function arithmetic(input) {
  const expr = input.replace(/[×x]/giu, '*').replace(/÷/gu, '/').replace(/−/gu, '-').replace(/\s+/gu, '');
  if (expr.length > 120 || !/^[\d.()+*/%-]+$/u.test(expr) || !/\d[+*/%-]|\)\s*[+*/%-]/u.test(expr)) return null;
  const tokens = expr.match(/\d+(?:\.\d+)?|\.\d+|[()+*/%-]/gu) || [];
  if (tokens.join('') !== expr) return null;
  let index = 0;
  function primary() {
    const token = tokens[index++];
    if (token === '+' || token === '-') return (token === '-' ? -1 : 1) * primary();
    if (token === '(') {
      const value = sum();
      if (tokens[index++] !== ')') return NaN;
      return value;
    }
    if (!/^\d|^\.\d/u.test(token || '')) return NaN;
    if (tokens[index] === '%') { index++; return Number(token) / 100; }
    return Number(token);
  }
  function product() {
    let value = primary();
    while (tokens[index] === '*' || tokens[index] === '/') {
      const operator = tokens[index++], operand = primary();
      value = operator === '*' ? value * operand : value / operand;
    }
    return value;
  }
  function sum() {
    let value = product();
    while (tokens[index] === '+' || tokens[index] === '-') {
      const operator = tokens[index++], operand = product();
      value = operator === '+' ? value + operand : value - operand;
    }
    return value;
  }
  const result = sum();
  if (index !== tokens.length || Number.isNaN(result)) return null;
  return Number.isFinite(result) ? show(result) : '无法得到有限结果，请检查是否除以零或数值过大';
}

function calculate(question) {
  const conversion = unitRequest.exec(question);
  if (conversion) {
    const [, quantity, source, target] = conversion;
    const from = units.get(source), to = units.get(target), amount = Number(quantity);
    if (from.dimension !== to.dimension) return '这两个单位衡量的是不同的量，请检查单位。';
    let result = amount * from.factor / to.factor;
    if (from.dimension === 'temperature') {
      const celsius = from.factor === 'F' ? (amount - 32) * 5/9 : from.factor === 'K' ? amount - 273.15 : amount;
      result = to.factor === 'F' ? celsius * 9/5 + 32 : to.factor === 'K' ? celsius + 273.15 : celsius;
    }
    return Number.isFinite(result) ? quantity + ' ' + source + ' = **' + show(result) + ' ' + target + '**。' : '';
  }
  const percent = percentage.exec(question);
  if (percent) {
    const [, raw, of, discount, extra] = percent;
    const factor = of ? Number(of) / 100 : discount ? Number(discount) / 10 : 1 + Number(extra) / 100;
    const result = Number(raw) * factor;
    const currency = /美元|加元|元/u.exec(question)?.[0] || '';
    return Number.isFinite(result) ? '结果是 **' + show(result) + (currency ? ' ' + currency : '') + '**。' : '';
  }
  const input = question.replace(/^(?:请)?(?:帮我)?\s*(?:计算|算一下|算算|calculate)\s*/iu, '').replace(/\s*(?:等于多少|是多少|等于|is what|=)$/iu, '');
  const result = arithmetic(input);
  return result === null ? '' : '**' + result + '**。';
}

function maps(question) {
  const directions = /^(?:查(?:一下|找)?|规划|帮我规划)?\s*(?:从\s*)?([^，。；;\n]{1,90}?)\s*(?:到|去往)\s*([^，。；;\n]{1,90}?)\s*(?:的)?\s*(?:(驾车|开车|步行|骑车|公交|公共交通|地铁)\s*)?(?:路线|怎么去|怎么走|导航)$/u.exec(question);
  const place = /^(?:在地图上(?:查(?:找|一下)?|搜索|找|看)|地图(?:搜索|查找)|打开地图(?:搜索)?\s*)([^，。；;\n]{1,100}?)(?:的地图|地图)?$/u.exec(question)?.[1] ||
    /^([^，。；;\n]{1,100}?)\s*(?:的地图|在哪(?:儿|里)?|地址(?:在哪(?:儿|里)?|是多少)?)$/u.exec(question)?.[1];
  if (!directions && (!place || /^(?:设置|菜单|按钮|选项|文件库|模型设置|API设置|我的文件|聊天记录|代码|这个|这个功能|它|这|那)$/iu.test(place.trim()))) return '';
  const locations = directions ? directions.slice(1,3) : [place];
  if (locations.some(value => /(?:^|^我)(?:这[里儿]|附近)$|我的位置|当前位置|当前定位|我的(?:家|电脑|文件)|本地文件/iu.test(value.trim()))) return '请告诉我城市、地标或地址，我可以提供可打开的地图链接。';
  const travelModes = { 驾车: 'driving', 开车: 'driving', 步行: 'walking', 骑车: 'bicycling', 公交: 'transit', 公共交通: 'transit', 地铁: 'transit' };
  const params = directions ? { origin: locations[0].trim(), destination: locations[1].trim() } : { query: place.trim() };
  if (directions?.[3]) params.travelmode = travelModes[directions[3]];
  const url = new URL('/maps/' + (directions ? 'dir' : 'search') + '/', 'https://www.google.com');
  url.search = new URLSearchParams({ api: '1', ...params });
  return '[在 Google 地图中' + (directions ? '查看路线' : '查看地点') + '](' + url.href + ')';
}

export function dailyReply(text, clock) {
  const question = text.trim().normalize('NFKC').replace(/^(?:(?:你好|请问|麻烦|帮我|请)\s*[,，]?\s*)+/u, '').replace(/[。！？?!]+$/u, '').trim();
  if (!question || question.length > 220) return '';
  if (/^(?:我(?:们)?(?:现在)?在哪(?:里|儿)?|我的(?:位置|定位)|(?:当前|现在)的?位置|what(?:'s| is) my location|where am i)$/iu.test(question)) return '我无法读取设备的当前位置。你可以告诉我城市、地标或地址，我可以帮你查当地时间、天气或提供地图链接。';
  if (/^(?:(?:查查|查一下|查|看看|看一下)\s*)?(?:本地|当地|这里|附近)?(?:(?:今天|明天|现在|后天|当前)的?)?(?:天气(?:预报|如何|怎么样)?|气温(?:多少)?|会下雨吗)$|^what(?:'s| is) the weather(?: like)?(?: today| tomorrow)?$/iu.test(question)) return '你想查哪个城市的天气？';
  return calendarAnswer(question, clock) || convertTime(question, clock) || calculate(question) || maps(question);
}

export function dailyWebQuestion(question) {
  return /(?:^|[，。！？,;；\n])[^，。！？,;；\n]{1,50}(?:天气(?:预报|如何|怎么样)?|会下雨吗|温度多少|气温多少|营业时间|几点开门|几点关门|汇率|换(?:成|算成|算为)(?:美元|加元|人民币|欧元|日元|英镑))|\b(?:weather (?:in|for)|forecast for|exchange rate|opening hours|convert [\d,.]+ [A-Z]{3} (?:to|into) [A-Z]{3})\b/iu.test(question) ||
    /^(?:what time is it in\s+\S|.{1,65}?(?:(?:当地|那边)(?:现在)?|现在)几点(?:了)?[？?]?$)/iu.test(question);
}

export function absoluteSearchTerms(question, clock) {
  return question.replace(/前天|昨天|昨日|今天|今日|明天|明日|后天|\b(?:yesterday|today|tomorrow)(?:'s)?\b/giu,
    word => ' ' + isoDay(clock.day + relativeDays.get(word.toLowerCase().replace(/'s$/u, '')) * dayMs) + ' ');
}

export function clockInstruction(clock) {
  return '本轮系统时钟：' + clock.label + '。按该时区解释“今天”“昨天”“明天”。当前日期取自系统时钟，不取自网页日期。仅在问题涉及时才提到时钟。';
}
