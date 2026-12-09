import { classifyGroupPreview, handleReply } from './model-adapter.mjs';
import { replyPolicy, validateReplyPolicy } from './reply-policy.mjs';
import { eligibleUnread, hasSelfMention } from './wechat-routing.mjs';
import { defaultWechatBlacklist } from './reception-defaults.mjs';
import { createChatProductSearch } from './chat-product-search.mjs';
import { createOrderPriceLookup } from './order-price-history.mjs';
import {randomUUID} from 'node:crypto';
import {createRuntimeJournal} from './runtime-journal.mjs';
const fail = message => Object.assign(new Error(message),{statusCode:400});
const key=t => String(t || '').normalize('NFKC').replace(/\s+/gu,'').replace(/\(\d+\)$/u,'')
function inScope(rule,title) {
  if(!rule || !key(title) || /…|\.{2}|\r|\n/u.test(title))return false
  const denied=['微信团队','服务通知','订阅号消息','文件传输助手','微信支付','腾讯新闻',...(rule.deny_titles||[])]
  if(denied.some(t=>key(t)===key(title)))return false
  return rule.reply_mode==='all' || (rule.reply_mode==='allowlist' && rule.allow_titles?.some(t=>key(t)===key(title)))
}
function modelChoices(state) {
  const { providers, modelPool, selectedProviderId } = state.config;
  const ready = p => !p.requiresApiKey || Boolean(p.apiKey);
  const vision = providers.some(p => ready(p) && p.supportsVision !== false &&
    (modelPool?.enabled ? modelPool.providerIds.includes(p.id) : p.id === selectedProviderId));
  return { selected: state.wechatReplyProviderId || '', defaultLabel: modelPool?.enabled ? '自动选择池' : providers.find(p=>p.id===selectedProviderId)?.name || '未配置',
    options: providers.map(p => ({ id:p.id, name:p.name, model:p.model, textOnly:p.supportsVision===false,
      unavailable: !ready(p) ? '缺少密钥' : p.supportsVision===false && !vision ? '需配置看图模型' : '' })) };
}
export function receptionModelConfig(state) {
  const config = state.config;
  const p = config.providers.find(p=>p.id===state.wechatReplyProviderId);
  if (!p) return config;
  return { ...config, selectedProviderId:p.id, modelPool:{enabled:false,providerIds:[]},
    ...(p.supportsVision===false ? { receptionVisionConfig:config } : {}) };
}
export function createReceptionService({store, generate=handleReply, findLighting}) {
  const searchProducts = createChatProductSearch(store);
  const lookupSales = createOrderPriceLookup(store.dataDirectory);
  let previewRunning=false;
  const journal=createRuntimeJournal(store.dataDirectory);
  return { async handle({pathname,method,body={},signal}) {
    const state=store.state, agent=state.agents.find(x=>x.id===state.selectedAgents.wechat), rule=state.rules.find(x=>x.platform==='wechat')||{}, config=receptionModelConfig(state), provider=config.providers.find(x=>x.id===config.selectedProviderId);
    if(pathname==='/local/reception/model' && method==='GET') return modelChoices(state);
    if(pathname==='/local/reception/model' && method==='PUT'){
      const id=body.providerId, choices=modelChoices(state);
      if(id!=='' && !choices.options.some(o=>o.id===id && !o.unavailable)) throw fail('模型连接不可用，请到「模型与 API」检查设置。');
      const previous=state.wechatReplyProviderId;
      state.wechatReplyProviderId=id;
      try {store.save();} catch(err){state.wechatReplyProviderId=previous;throw err;}
      return modelChoices(state);
    }
    if(pathname==='/local/reception'&&method==='GET')return {
      agent:agent?{id:agent.id,name:agent.name}:null, rule, policy:replyPolicy({...agent?.reply_policy,company_name:agent?.reply_policy?.company_name||state.profile.company_name}),
      model:provider?{name:provider.name,model:provider.model}:null,knowledgeCount:state.knowledge.filter(x=>x.agent_id===agent?.id).length,defaultBlacklist:defaultWechatBlacklist,
    };
    if(pathname==='/local/reception/settings'&&method==='PUT') {
      if(!agent)throw fail('请先选择 Agent。');
      if(Number(body.agent_id)!==agent.id)throw Object.assign(fail('当前 Agent 已变化，请刷新接待设置后再保存。'),{statusCode:409});
      const nextPolicy=validateReplyPolicy(body.policy,state.resources,agent.id),input=body.rule;
      if(!input||!['allowlist','all'].includes(input.reply_mode)||typeof input.group_reply_enabled!=='boolean')throw fail('接待范围设置无效。');
      if(input.group_unread_mode!==undefined && !['all_unread','mentions'].includes(input.group_unread_mode))throw fail('群消息规则无效。');
      const lists={};for(const key of ['allow_titles','deny_titles','self_names','group_self_names']){if(!Array.isArray(input[key])||input[key].length>1000||input[key].some(x=>typeof x!=='string'||!x.trim()||x.length>120))throw fail('请填写有效的接待名称。');lists[key]=[...new Set(input[key].map(x=>x.trim()))];}
      if(input.group_reply_enabled&&!lists.self_names.length&&!lists.group_self_names.length)throw fail('接待群聊前，请填写本账号的微信或群昵称，用于核对 @ 提及。');
      const previousRule=structuredClone(rule),previousPolicy=agent.reply_policy;
      Object.assign(rule,lists,{...(input.group_unread_mode ? {group_unread_mode:input.group_unread_mode} : {}),reply_mode:input.reply_mode,group_reply_enabled:input.group_reply_enabled,updated_at:Date.now()/1000});agent.reply_policy=nextPolicy;
      try{store.save();}catch(e){Object.assign(rule,previousRule);agent.reply_policy=previousPolicy;throw e;}
      return {saved:true};
    }
    if(pathname==='/local/reception/logs'&&method==='GET') {
      const receipts=new Map(state.executions.slice(-1500).map(x=>[x.request_id,x]));
      const requests=state.requests.filter(x=>x.platform==='wechat'&&!x.observed_only).slice(-80).map(x=>{
        const receipt=receipts.get(x.model_request_id);
        return {id:x.id,time:x.occurred_at,title:x.conversation_title||'待识别会话',status:x.error?'failed':receipt?.result||x.decision||'pending',duration_ms:x.latency_ms||0,reason:receipt?.reason||x.error||'',code:x.error_code||receipt?.reason_code||'',incoming:String(x.incoming_summary||'').slice(0,500),reply:String(x.draft_text||'').slice(0,1500),sourceCount:x.knowledge_sources?.length||0};
      });return {logs:[...requests,...(await journal.read()).slice(-120)].sort((a,b)=>b.time-a.time).slice(0,160)};
    }
    if(pathname==='/local/reception/event'&&method==='POST'){
      let message=String(body.message||'').slice(0,700);if(!message.trim())throw fail('日志内容为空。');
      for(const entry of state.config.providers||[])if(entry.apiKey)message=message.split(entry.apiKey).join('[已隐藏]');message=message.replace(/Bearer\s+[^\s"']+/gi,'Bearer [已隐藏]');
      const entry={id:'event_'+randomUUID(),time:Date.now()/1000,status:body.level==='error'?'failed':'runtime',level:body.level==='error'?'error':'info',title:String(body.title||'').slice(0,120),reason:message,phase:String(body.phase||'').slice(0,60),duration_ms:0};
      await journal.append(entry);return {recorded:true};
    }
    if(pathname==='/local/reception/preview'&&method==='POST') {
      if(previewRunning)throw Object.assign(fail('已有一条测试正在生成，请稍候。'),{statusCode:409});
      if(!agent||!provider)throw fail('请先选择 Agent 和模型。');
      const name=String(body.name||'测试好友').trim(),message=String(body.message||'').trim(),type=body.chat_type==='group'?'group':'private';
      if(!name||name.length>120||!message||message.length>3000)throw fail('请填写好友名称和3000字以内的测试来信。');
      const mentioned=hasSelfMention(message,[...(rule.self_names||[]),...(rule.group_self_names||[])]);
      const review=type==='group' && rule.group_reply_enabled && rule.group_unread_mode==='all_unread';
      const eligible=review ? inScope(rule,name) : eligibleUnread([{title:name,title_complete:true,chat_type:type,unread:true,mentioned_self:mentioned,mention_text:message}],rule).length>0;
      if(type==='group'&&!mentioned&&!review)return {simulated:true,dispatched:false,eligible:false,decision:'no_reply',reply:'这条群消息没有 @ 本账号，实际托管会保持当前会话，不切换也不回复。',sources:[],elapsed_ms:0};
      if(!eligible && (review || (rule.deny_titles||[]).some(t=>t.trim()===name)))return {simulated:true,dispatched:false,eligible:false,decision:'no_reply',reply:'该会话已被名单排除。',sources:[],elapsed_ms:0};
      const started=Date.now();previewRunning=true;
      try {
        if(review && !await classifyGroupPreview(message,rule,config,signal))return {simulated:true,dispatched:false,eligible:true,decision:'no_reply',reply:'',sources:[],elapsed_ms:Date.now()-started};
        const preview = await productPreview(message, searchProducts, lookupSales);
        if (preview) return { ...preview, simulated:true, dispatched:false, eligible, decision:'reply', elapsed_ms:Date.now()-started };
        const result=await generate({privateTextPreview:type==='private', reviewedGroupPreview:review,requestBody:{local_context:{conversation_title:name,operation_mode:'assisted'},messages:[{role:'user',content:JSON.stringify({conversation:name,message,chat_type:type,preview:true})}]},customerMessage:message,platform:'wechat',agent:{...agent,reply_policy:replyPolicy({...agent.reply_policy,company_name:agent.reply_policy?.company_name||state.profile.company_name})},rule:{...rule,reply_mode:'all'},retrieveKnowledge:query=>store.searchKnowledge(agent.id,query,4,{customerContext:name}),recommendLighting:findLighting ? plan=>findLighting(agent.id,plan,name) : undefined,resources:state.resources.filter(x=>x.agent_id===agent.id&&x.purpose==='agent'),config,signal});
        const sources = result.local_retrieval?.sources || [];
        return {simulated:true,dispatched:false,eligible,decision:result.local_decision.decision,reply:(result.local_decision.contents||[]).filter(x=>x.type==='text').map(x=>x.text).join('\n'),attachments:(result.local_decision.contents||[]).filter(x=>x.type!=='text').map(x=>({type:x.type,name:x.filename})),sources,elapsed_ms:Date.now()-started,model:result.model};
      }finally{previewRunning=false;}
    }
    throw Object.assign(fail('接待接口不存在。'),{statusCode:404});
  }};
}

// Product pictures and historical evidence stay in the local review screen.
async function productPreview(message, search, lookupSales) {
  if (!/图|价|多少钱|配置|规格/u.test(message) || /售后|退款|付款|支付|订货|下单|发票|取消|不要图/u.test(message)) return null;
  const result = await search(message);
  if (!result?.productGalleries?.length) return null;
  const cards = [];
  const paragraphs = [];
  const sources = new Set();
  for (const product of result.productGalleries) {
    const { code, model, name, images, details } = product;
    const title = [name?.includes(model) ? name : [name,model].filter(Boolean).join(' '),code].filter(Boolean).join(' · ');
    const prices = [], seen = new Set();
    function quote(spec, price, kind, source, unit='') {
      const key = JSON.stringify([spec,price,kind,unit]);
      if (seen.has(key)) return;
      seen.add(key);
      prices.push({ spec, price, kind, source, unit });
      sources.add(source);
    }
    for (const q of [...details.quotes].sort((a,b)=>(b.date||'').localeCompare(a.date||''))) {
      quote(q.spec || '资料未注明配置', q.price, q.historical ? '历史目录价' : '目录展示价',
        ['天昭灯网小程序', q.code, q.date].filter(Boolean).join(' · '), q.unit || '');
    }
    for (const sale of lookupSales(product)) {
      quote(sale.choices.join(' · '), sale.price, '历史成交价',
        ['历史订单',sale.reference,sale.date,'第 '+sale.row+' 行'].filter(Boolean).join(' · '));
    }
    cards.push({ title, images, prices });
    const current = prices.filter(q=>q.kind==='目录展示价');
    const lines = current.map(q=>q.spec+'　¥'+q.price+(q.unit?' / '+q.unit:'')+'（目录展示价）');
    paragraphs.push([title, ...lines, current.length ? '您想看哪种配置？我再为您核实本次报价。' : '请确认您要的规格，我再为您核价。'].join('\n'));
  }
  return { reply:paragraphs.join('\n\n'), products:cards, sources:[...sources].map(source=>({source})), attachments:[] };
}
