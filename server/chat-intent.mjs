import { dailyWebQuestion } from './chat-daily-tools.mjs';
import { onlineToolRequest } from './chat-daily-online.mjs';

const ownKnowledge = /知识库|公司(?:产品|资料)|内部资料|我们(?:的)?(?:产品|目录|报价)|天昭|商品编码|knowledge base|internal catalog|our catalog/iu;
const recentWeb = /(?:今天|今日|实时|当前|最新|现在|this week|today|current|latest|real.time).{0,28}(?:新闻|政策|天气|行情|汇率|股价|价格|版本|比分|票价|规定|现状|news|weather|price|rate|version|policy)|(?:新闻|天气|汇率|股价|版本|news|weather|price|version).{0,20}(?:最新|当前|今天|today|latest|current)/iu;
const webRequest = /(?:帮我|请|^|[。！？?]\s*)(?:查一下|查一查|查查|搜索|搜一下|搜搜|查找|查询)|联网(?:搜|查|检索)|(?:上网|网上|网上的|全网|网络上|在线)(?:搜|查|检索|找)|(?:搜索引擎|公开网页|官网).{0,20}(?:查|找|确认|核实)|\b(?:search the web|search online|look up|find online|web search|google this)\b/iu;
const offline = /(?:不要|不用|不必|无需|别|禁止|不需要)(?:使用|进行)?(?:联网|上网|搜索|查外网)|(?:^|[，。；;\s])(?:全程)?不联网|(?:仅|只)(?:用|查|看|搜)(?:本机|本地)?知识库|\b(?:offline only|no web search|do not browse|don't browse|don't search online)\b/iu;
const researchRequests = [
  /^(?:(?:请(?:帮我)?|帮我|麻烦)\s*)?(?:做(?:一[次份项]|个)?\s*)?(?:调研|深挖|(?:深入|深度|系统(?:性)?|全面|全网)\s*(?:调研|研究|调查|检索))(?!\s*(?:是什么|是指|的意思|怎么用|怎么写))/u,
  /(?:开展|进行|展开|完成|做(?:一[次份项]|个)?|来一[次份项])\s*(?:一次|一份|一个)?\s*(?:(?:深入|深度|系统(?:性)?|全面|全网|市场|行业|竞品|政策)\s*)*调研/u,
  /\b(?:do (?:a |some )?deep research|deep research (?:on|into)|research in depth|in-depth research (?:on|into)|investigate in depth)\b/iu,
];
const verificationRequests = [
  /交叉核对|交叉验证|多方核实|多轮(?:检索|搜索)|逐条核实(?:公开)?来源/u,
  /(?:多(?:个|家|方)|至少[两三四五二\d]+(?:个|家))[^。！？\n]{0,16}(?:来源|报道|信源)[^。！？\n]{0,28}(?:比较|对照|核对|验证|核实)/u,
  /(?:综合|对比|比较|核对|参考|基于|结合)[^。！？\n]{0,22}(?:多(?:个|家|方)|至少[两三四五二\d]+(?:个|家))[^。！？\n]{0,16}(?:来源|报道|信源)/u,
  /\b(?:cross[- ]check|cross[- ]verify|triangulate|verify across|compare multiple (?:sources|reports)|evidence from multiple (?:sources|publications))\b/iu,
];
const quickLookup = /(?:^|[，,。！？；;\n]|\b)(?:请(?:帮我)?|帮我)?\s*(?:快速|简单|简要)\s*(?:查|搜|检索|核实|调研)|\bquick (?:lookup|search)\b/iu;
const skipDeep = /(?:不要|不用|不必|无需|别|不需要|先不)[^。！？\n]{0,6}(?:深挖|深度调研|深度研究|深入调研|深入研究|多轮(?:搜索|检索))|\b(?:one (?:source|search) (?:only|is enough)|no deep research)\b/iu;
const publicTopic = /联网|上网|(?:网上|网络上|在线|全网)(?:搜|查|找|检索)|网页(?:上)?(?:查|搜|检索|搜索|来源|资料|结果)|公开(?:数据|市场|来源|资料|报道|网页|信息)|官网|外网|\b(?:web search|search the web|search online|online sources|public (?:data|sources|records)|official website)\b/iu;
const privateQuery = /(?:我(?:们)?(?:自己)?的|本机|本地|附件|微信|客户).{0,14}(?:文件|文档|对话|聊天|消息|记录|资料|数据|目录|代码库)|(?:客户|接待)(?:记录|消息)|\b(?:my|our) (?:files|attachment|documents|messages|chat logs)\b/iu;
const docOutput = /生成|创建|做|制作|导出|另存|输出|保存|给我|整理成|写一份|写个|改成|转成|转换为|转为|修改|编辑|重写|润色|翻译|替换|更新|\b(?:create|generate|make|export|save|convert|edit|rewrite|translate|replace|update)\b/iu;
const rewrite = /修改|编辑|重写|润色|翻译|替换|更新|\b(?:edit|rewrite|revise|translate|replace|update)\b/iu;
const codeRequest = /(?:写|编写|生成|实现|检查|修改|修复|分析|调试|解释|审阅).{0,30}(?:代码|脚本|函数|程序|bug|语法)|(?:代码|脚本|函数|程序|bug).{0,20}(?:检查|修复|语法|错|解释)|\b(?:write code|write a script|debug|code review|syntax check|write (?:a )?(?:python|javascript|typescript))\b/iu;

export const textFormats = new Set('txt md markdown csv tsv json jsonl ndjson xml yaml yml ini log tex rst svg sql py js mjs ts jsx tsx css html htm sh ps1 bat cmd c cpp h java go rs rb php toml cfg conf srt vtt'.split(' '));
export const documentFormats = new Set(['docx', 'xlsx', 'pptx', 'pdf', 'rtf', ...textFormats]);
export const supportedCodeChecks = new Map([['py','python'],['python','python'],['js','javascript'],['mjs','javascript'],['javascript','javascript'],['json','json']]);
const extensions = /(?:\.([a-z][a-z0-9]{0,9})\b|\b(docx|xlsx|pptx|pdf|rtf|markdown|txt|csv|tsv|json|yaml|xml|html|word|excel|powerpoint|ppt)\b)/giu;
const aliases = { word: 'docx', excel: 'xlsx', powerpoint: 'pptx', ppt: 'pptx', markdown: 'md' };

function separatePublicQuestion(question) {
  const parts = question.split(/(?:[，。；;！？\n]+|(?:然后|另外|同时|并且|并|再)(?=(?:从|在|用|请|帮|对|看|查|搜|联网|查询|核实|参考|比较|全网))|\b(?:then|also|and separately)\b)/iu);
  const independent = parts.map(part => part.trim()).filter(part => part.length >= 6 &&
    (publicTopic.test(part) || recentWeb.test(part)) && !ownKnowledge.test(part) && !privateQuery.test(part) &&
    !/这款|这份|这些|上述|上面的|同款|对应的|这个型号|\b(?:this model|those items|the above|same product)\b/iu.test(part));
  if (independent.length) return independent.join('。').slice(0, 1000);
  const shared = question.match(
    /^(?:请|帮我|请帮我)?\s*(?:结合|同时用|同时查|用|综合)\s*(?:本地)?知识库\s*(?:和|与|及|以及|并结合|、)\s*(?:(?:联网|网页|网络|公开网页|网上)\s*(?:搜索|检索|查找|查证)?|公开(?:资料|信息|来源))\s*[,，：:]?\s*(.+)$/iu
  )?.[1]?.trim();
  return shared && shared.length >= 6 && !ownKnowledge.test(shared) && !privateQuery.test(shared) &&
    !/这款|这份|这些|上述|同款|附件|内部|\b(?:the above|internal|private)\b/iu.test(shared) ? shared.slice(0, 1000) : '';
}

export function planChat(text, files, mode = 'chat') {
  const question = text.replace(/(?:^|\n)[\t ]*[\x60]{3,}[^\n]*\n[\s\S]*?\n[\t ]*[\x60]{3,}(?=\n|$)/gu, ' ');
  const knowledge = ownKnowledge.test(question);
  const attached = files.length > 0;
  const quick = quickLookup.test(question);
  const onlineTool = onlineToolRequest(question);
  const lookup = quick || webRequest.test(question) || recentWeb.test(question) || dailyWebQuestion(question) || Boolean(onlineTool);
  const describesFeature = /(?:用.{0,22})?(?:实现|开发|编写|设计|做|写|搭建).{0,25}(?:调研|研究)(?:工具|脚本|按钮|功能|助手|程序)/u.test(question);
  const deep = !quick && !skipDeep.test(question) && !describesFeature &&
    (researchRequests.some(pattern => pattern.test(question)) || verificationRequests.some(pattern => pattern.test(question)));
  const mixed = knowledge && !offline.test(question) && (publicTopic.test(question) ||
    question.split(/[，。；;\n]/u).some(part => !ownKnowledge.test(part) && recentWeb.test(part)));
  const webQuestion = mixed ? separatePublicQuestion(question) : '';
  const web = !offline.test(question) && !attached && !knowledge && !privateQuery.test(question);
  const effectiveMode = mixed ? deep || mode === 'research' ? 'research' : 'search'
    : mode !== 'chat' ? mode : web && deep ? 'research' : web && lookup ? 'search' : 'chat';
  let output;
  if (docOutput.test(question)) {
    const outputClause = question.match(/(?:导出|另存|输出|保存|生成|创建|转换为|转为|转成|整理成|\b(?:export|save|convert|generate|create)\b).{0,60}/giu)?.at(-1) || '';
    const findFormat = value => [...value.matchAll(extensions)].map(match => aliases[(match[1] || match[2]).toLowerCase()] || (match[1] || match[2]).toLowerCase()).filter(ext => documentFormats.has(ext)).at(-1);
    const format = findFormat(outputClause) || (!attached ? findFormat(question) : null);
    const documentRequested = /文档|报告|电子表格|演示文稿|幻灯片|文件|\b(?:document|spreadsheet|slides|file)\b/iu.test(question);
    const attachedFormat = files.length === 1 && documentFormats.has(files[0].extension) ? files[0].extension : '';
    const filename = [...(outputClause || question).matchAll(/[“"「『]([^“”"「」『』\r\n]{1,90})[”"」』]/gu)].map(match => match[1]).find(name => name.toLowerCase().endsWith('.' + format));
    const inferred = format || (rewrite.test(question) && attachedFormat) || (documentRequested && !attached && /文档|报告|\bdocument\b/iu.test(question) ? 'docx' : '');
    if (inferred && (outputClause || documentRequested || (attachedFormat && rewrite.test(question)))) {
      output = { format: inferred, name: filename?.slice(0, -format.length - 1) || (attachedFormat ? files[0].name.replace(/\.[^.]+$/u,'') + '-修订' : 'LumaFlow-' + (codeRequest.test(question) ? '代码' : '文档')) };
    }
  }
  const replace = question.match(/(?:把|将)\s*[“"「『]([^”"」』\r\n]{1,500})[”"」』]\s*(?:全部|全都)?(?:替换|修改|改|换)(?:成|为)\s*[“"「『]([^”"」』\r\n]{0,500})[”"」』]|\breplace\s+["“]([^"”\r\n]{1,500})["”]\s+with\s+["“]([^"”\r\n]{0,500})["”]/iu);
  const calculation = /总和|合计|总计|汇总|求和|核算|总[金价额]|\b(?:sum|grand total)\b/iu.test(question) &&
    !/平均|中位|最大|最小|排序|比率|百分比|增长|去重|对比|不含|不包括|折扣|税|\b(?:average|distinct|filter|exclude|without|only|discount|tax|compare)\b/iu.test(question);
  return { mode: effectiveMode, knowledge, mixed, webQuestion, output, code: codeRequest.test(question), calculation,
    onlineTool: mode === 'chat' && web && !deep ? onlineTool : null,
    replace: replace ? { from: replace[1] ?? replace[3], to: replace[2] ?? replace[4] } : null };
}
