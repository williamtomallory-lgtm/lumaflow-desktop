import fs from 'node:fs/promises';
import path from 'node:path';

function replaceOnce(text, from, to) {
  if (text.split(from).length !== 2) throw new Error('LumaFlow patch anchor changed: ' + from.slice(0, 80));
  return text.replace(from, to);
}

export async function brandLumaFlow(root, unpacked) {
  const assets = path.join(unpacked, 'out/renderer/assets');
  for (const name of ['logo.svg', 'wordmark.svg', 'theme.css']) await fs.copyFile(path.join(root, 'branding', name), path.join(assets, 'lumaflow-' + name));
  const mainPath = path.join(unpacked, 'out/main/index.js');
  let main = await fs.readFile(mainPath, 'utf8');
  main = main.replaceAll('一见AI 本地版', 'LumaFlow').replaceAll('local.yijian.desktop', 'local.lumaflow.desktop');
  main = main.replaceAll('new BrowserWindow({', "new BrowserWindow({ icon: path.join(LOCAL_ROOT, 'branding', 'logo.png'),");
  main = replaceOnce(main, '    width: 500,\n    height: 800,\n    minWidth: 420,', '    width: 680,\n    height: 860,\n    minWidth: 500,');
  main = main.replaceAll('backgroundColor: "#f6f7fb"', 'backgroundColor: "#fafcf7"').replaceAll('backgroundColor: "#f5f7fb"', 'backgroundColor: "#fafcf7"');
  main = replaceOnce(main, "fetch(LOCAL_SERVER + '/local/health', { headers:", "fetch(LOCAL_SERVER + '/local/gateway/status', { headers:");
  main = replaceOnce(main, "localModelWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));", `localModelWindow.webContents.setWindowOpenHandler(({url}) => {
    try {
      const target = new URL(url);
      if (target.origin === 'http://127.0.0.1:31415' && !target.username && !target.password) void shell.openExternal(target.href);
    } catch {}
    return { action: 'deny' };
  });`);
  await fs.writeFile(mainPath, main);
  const rendererPath = path.join(assets, 'index-DJYYLcm8.js');
  let renderer = await fs.readFile(rendererPath, 'utf8');
  renderer = replaceOnce(renderer, 'new URL("yijian-mark-B2LKBwdl.png", import.meta.url)', 'new URL("lumaflow-wordmark.svg", import.meta.url)');
  renderer = renderer.replaceAll('一见AI 本地运行副本', 'LumaFlow 微信助手').replaceAll('关于本地版', '关于 LumaFlow')
    .replaceAll('一见AI', 'LumaFlow').replaceAll('本地服务或你自己配置的 API', '免费云端模型池或你自己配置的 API');
  const start = renderer.indexOf('function PlanPanel('), end = renderer.indexOf('function PlanSelectionDialog(', start);
  if (start < 0 || end < 0) throw new Error('Missing model panel');
  renderer = renderer.slice(0, start) + `function PlanPanel() {
    const [state, setState] = reactExports.useState(null);
    reactExports.useEffect(() => {
      let active=true;
      const refresh=()=>window.yijian.getLocalModelStatus().then(result=>{if(active)setState(result.data)}).catch(()=>{if(active)setState({connected:false})});
      void refresh(); const timer=setInterval(refresh,15000);
      return ()=>{active=false;clearInterval(timer)};
    }, []);
    const h=jsxRuntimeExports.jsx, hs=jsxRuntimeExports.jsxs;
    return hs('section',{className:'desktop-panel',children:[
      h(PageHeader,{title:'模型与 API'}),
      hs('div',{className:'lumaflow-api-hero',children:[
        h('p',{className:'lumaflow-api-eyebrow',children:'LUMAFLOW / CLOUD MODELS'}),
        h('h2',{children:state?.selected?.name||'免费云端模型池'}),
        h('p',{children:state===null?'正在读取网关状态…':state.connected?'网关已连接 · '+(state.automatic?'按能力自动择优':'当前策略：'+state.strategy)+' · 当前模型：'+(state.selected?.model||'尚未选择'):state.message||'网关暂未连接，请重新启动 LumaFlow。'}),
        hs('div',{className:'lumaflow-api-metrics',children:[['已启用渠道',state?.configuredChannels],['已接入模型路由',state?.connectedModels],['支持视觉的路由',state?.visionModels]].map(([label,value])=>hs('div',{children:[h('strong',{children:value??'—'}),h('span',{children:label})]},label))}),
        h('button',{type:'button',onClick:()=>window.yijian.openLocalModelSettings(),children:'管理 API 与测试连接'}),
        h('p',{children:'微信界面识别只会选择支持图片的模型。免费额度不足或限流时，由网关尝试其他已接入模型。所有渠道暂不可用时会显示失败原因。'})
      ]}),
      h('div',{className:'lumaflow-api-note',children:'上游平台的 Key 可稍后配置。接入数量表示已配置的候选路由，不等于每条路由均已实测可用；模型列表连接检测、实际文字测试和视觉测试分别显示。'})
    ]});
  }
` + renderer.slice(end);
  renderer = replaceOnce(renderer, 'className: "topbar-actions", children: [', `className: "topbar-actions", children: [
    jsxRuntimeExports.jsx('button',{type:'button',className:'lumaflow-api-shortcut',onClick:()=>window.yijian.openLocalModelSettings(),children:'API 设置'}),`);
  renderer = replaceOnce(renderer, 'jsxRuntimeExports.jsx(StatusIcon, { entry })', `jsxRuntimeExports.jsx(StatusIcon, { entry }),
    jsxRuntimeExports.jsx('span',{className:'reply-delivery-label',children:statusLabel(entry.status)})`);
  renderer = replaceOnce(renderer, 'return "已放弃";', 'return "未发送 · 草稿已作废";');
  await fs.writeFile(rendererPath, renderer);
  // Recolour existing blue and violet interface accents; keep other semantic colours intact.
  const cssPath = path.join(assets, 'index-DCOHNWUv.css');
  let css = await fs.readFile(cssPath, 'utf8');
  const mapping = {'#4263f2':'#356346','#6b4ae8':'#527747','#4f6fcd':'#356346','#4564be':'#284e36','#eef3ff':'#edf4e7','#edf1ff':'#edf4e7','#465dda':'#356346','#4166d4':'#356346','#eef2ff':'#eef5e9','#f0f2ff':'#edf4e9'};
  css = css.replace(/#[\da-fA-F]{6}\b/g, colour => mapping[colour.toLowerCase()] || colour)
    .replaceAll('66 99 242', '53 99 70').replaceAll('79 111 205', '53 99 70');
  await fs.writeFile(cssPath, css);
  const htmlPath = path.join(unpacked, 'out/renderer/index.html');
  let html = await fs.readFile(htmlPath, 'utf8');
  html = html.replace(/<title>[^<]*<\/title>/, '<title>LumaFlow</title>').replace('</head>', '<link rel="icon" href="./assets/lumaflow-logo.svg"><link rel="stylesheet" href="./assets/lumaflow-theme.css"></head>');
  await fs.writeFile(htmlPath, html);
  const packagePath = path.join(unpacked, 'package.json');
  const manifest = JSON.parse(await fs.readFile(packagePath, 'utf8'));
  manifest.name = 'lumaflow-local'; manifest.productName = 'LumaFlow';
  await fs.writeFile(packagePath, JSON.stringify(manifest, null, 2));
}
