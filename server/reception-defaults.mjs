export const defaultWechatBlacklist = Object.freeze(['微信团队','文件传输助手','腾讯新闻','微信支付','服务通知','订阅号消息']);
export function migrateReceptionDefaults(state) {
  if(state.migrations?.receptionDefaultsV08)return false;
  const rule=state.rules.find(row=>row.platform==='wechat');
  if(rule)rule.deny_titles=[...new Set([...defaultWechatBlacklist,...(rule.deny_titles||[])])];
  state.migrations={...state.migrations,receptionDefaultsV08:true};
  return true;
}
