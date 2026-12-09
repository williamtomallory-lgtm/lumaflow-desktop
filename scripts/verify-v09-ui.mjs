import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createLocalServer } from '../server/app-server.mjs';
import release from '../release.mjs';

const root = path.resolve(import.meta.dirname, '..'), require = createRequire(import.meta.url);
const { _electron } = require(require.resolve('playwright-core', { paths: [root, path.resolve(root, '../rea-runtime')] }));
const directory = await fs.mkdtemp(path.join(root, 'verification/v09-ui-'));
const service = createLocalServer({ dataDirectory: path.join(directory, 'data'), port: 0 });
const report = { status: 'FAIL', version: release.version, syntheticDataOnly: true, messagesSent: 0, checks: [], views: [], contrastIssues: [], smallText: [] };
const errors = [];
let app, page;
const pass = text => { report.checks.push(text); console.log('PASS: ' + text); };
async function settle(locator) {
  await locator.evaluate(async el => { await Promise.all(el.getAnimations({ subtree: true }).filter(a => Number.isFinite(a.effect?.getTiming().iterations)).map(a => a.finished.catch(() => {}))); });
}
async function audit(name, locator = page.locator('.lf-unified-page:not([hidden])'), screenshot = true) {
  await settle(locator);
  const value = await locator.evaluate(inspect);
  report.views.push({ name, textStyles: value.textStyles, horizontalOverflow: value.horizontalOverflow });
  report.contrastIssues.push(...value.issues.map(item => ({ view: name, ...item })));
  report.smallText.push(...value.small.map(item => ({ view: name, ...item })));
  assert.equal(value.horizontalOverflow, false, 'Horizontal overflow: ' + name);
  if (screenshot) await page.screenshot({ path: path.join(root, 'verification/v09-' + name + '.png') });
}
function inspect(rootElement) {
  const rgb = value => { const match=value.match(/[\d.]+/g); return match ? match.slice(0,3).map(Number).concat(match.length>3?Number(match[3]):1) : [255,255,255,1]; };
  const over = (fg,bg) => fg.slice(0,3).map((n,i)=>n*fg[3]+bg[i]*(1-fg[3]));
  const lum = c => c.slice(0,3).map(n=>{n/=255;return n<=.04045?n/12.92:((n+.055)/1.055)**2.4}).reduce((sum,n,i)=>sum+n*[.2126,.7152,.0722][i],0);
  const issues=[], small=[], seen=new Set(); let textNodes=0;
  const walker=document.createTreeWalker(rootElement,NodeFilter.SHOW_TEXT);
  while(walker.nextNode()) {
    const text=walker.currentNode, el=text.parentElement;
    if(!text.textContent.trim()||!el||el.closest('script,style,svg,[hidden],[aria-hidden="true"],button:disabled,input:disabled,select:disabled')||!el.getClientRects().length)continue;
    const style=getComputedStyle(el); if(style.visibility==='hidden')continue;
    const selector=el.tagName.toLowerCase()+'.'+String(el.className).split(' ').filter(Boolean).join('.');
    const layers=[];let ancestor=el,opacity=1;
    while(ancestor){const cs=getComputedStyle(ancestor);layers.push(rgb(cs.backgroundColor));opacity*=Number(cs.opacity);ancestor=ancestor.parentElement;}
    let background=[255,255,255];for(const layer of layers.reverse())background=over(layer,background);
    const color=rgb(style.color);color[3]*=opacity;
    const foreground=over(color,background), ratio=(Math.max(lum(foreground),lum(background))+.05)/(Math.min(lum(foreground),lum(background))+.05);
    const size=parseFloat(style.fontSize), weight=parseInt(style.fontWeight)||400;
    const threshold=size>=24||(size>=18.66&&weight>=700)?3:4.5;
    const key=selector+style.color+background.join(',')+style.fontSize;
    if(seen.has(key))continue;seen.add(key);textNodes++;
    if(ratio+.02<threshold)issues.push({selector,parent:String(el.parentElement?.className),grandparent:String(el.parentElement?.parentElement?.className),color:style.color,background:background.map(Math.round),ratio:+ratio.toFixed(2),threshold});
    if(size<11.9)small.push({selector,fontSize:size});
  }
  return {textStyles:textNodes,issues,small,horizontalOverflow:document.documentElement.scrollWidth>innerWidth};
}
try {
  await service.listen();
  const testPort = service.server.address().port;
  const env = { ...process.env, YIJIAN_LOCAL_TOKEN: service.store.token, LUMAFLOW_TEST_PROFILE: path.join(directory, 'profile'), LUMAFLOW_TEST_SERVER: 'http://127.0.0.1:' + testPort };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: path.join(root, 'app/LumaFlow.exe'), env, timeout: 30000 });
  page = await app.firstWindow(); page.setDefaultTimeout(15000); page.on('pageerror', e => errors.push(e.message));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 900));
  const nav = page.locator('.settings-nav'), go = async label => {
    if (!await nav.isVisible()) await page.getByRole('button',{name:'展开工作空间侧栏',exact:true}).click();
    await nav.getByRole('button', { name: label, exact: true }).click();
  };
  await nav.getByRole('button', { name: '消息与回复', exact: true }).waitFor();
  assert.equal(await page.locator('.lf-brand-version').innerText(), release.label);
  assert.equal(await app.evaluate(({ app }) => app.getVersion()), release.version);
  const sections = [['messages', '消息与回复'], ['reception', '平台设置'], ['agents', 'Agent'], ['knowledge', '知识库'], ['tasks', '任务'], ['archive', '聊天整理'], ['reports', '运行数据'], ['models', '模型与 API'], ['settings', '设置']];
  for (const [name, label] of sections) {
    await go(label);
    if (name === 'reception') await page.getByRole('button', { name: '从最近聊天添加', exact: true }).waitFor();
    if (name === 'reports') await page.locator('.lf-report-metric').first().waitFor();
    if (name === 'models') {
      const frame = page.frameLocator('.lf-model-iframe');
      await frame.getByRole('tab', { name: '自动选择池', exact: true }).waitFor();
      await audit('model-pool', frame.locator('body'), false);
      await frame.getByRole('tab', { name: '自定义 API', exact: true }).click();
      await audit('model-custom', frame.locator('body'), false);
    }
    await audit(name);
  }
  await audit('navigation', nav, false);
  await audit('header', page.locator('.lf-workspace-header'), false);
  pass('All nine destinations and both API views render with '+release.label+' metadata');

  await go('任务');
  await page.getByRole('button', { name: '新建任务', exact: true }).click();
  const taskDialog = page.locator('.lf-task-composer-dialog'); await taskDialog.waitFor();
  await audit('task-create', taskDialog);
  await taskDialog.getByRole('button', { name: '每周重复', exact: true }).click();
  await taskDialog.getByRole('button', { name: '选择本地会话', exact: true }).click();
  await audit('task-repeat-select', taskDialog);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(800, 760));
  await audit('task-compact', taskDialog);
  await taskDialog.getByRole('button', { name: '取消', exact: true }).first().click();
  const taskDiscard = page.getByRole('dialog', { name: '放弃未保存的任务', exact: true });
  await taskDiscard.getByRole('button', { name: '放弃任务', exact: true }).click();
  await taskDialog.waitFor({ state: 'hidden' });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 900));
  pass('Task creation, weekday repeat, contact selection and compact footer pass the UI audit');

  const tools = page.locator('.lf-workspace-tools');
  await tools.locator('summary').click(); await audit('tools', tools);
  assert.equal(await tools.getByRole('button').count(), 3);
  await tools.getByRole('button', { name: '打开运行日志屏', exact: true }).click();
  const logs = page.getByRole('dialog', { name: '运行日志屏', exact: true });
  await logs.waitFor(); await audit('logs-dialog', logs);
  await page.keyboard.press('Escape'); await logs.waitFor({ state: 'hidden' });
  assert(await tools.locator('summary').evaluate(el => el === document.activeElement));
  await page.keyboard.press('Enter'); assert(await tools.evaluate(el => el.open));
  await page.keyboard.press('Escape'); assert.equal(await tools.evaluate(el => el.open), false);
  pass('Three workspace tools remain reachable; keyboard close and dialog focus restoration work');

  await go('平台设置');
  const hostingTrigger = page.locator('.lf-workspace-header').getByRole('button', { name: '后台托管', exact: true });
  assert.equal(await page.locator('.lf-background-trigger').count(), 1);
  await hostingTrigger.press('Enter');
  const hosting = page.getByRole('dialog', { name: '后台托管', exact: true });
  await hosting.waitFor(); await page.keyboard.press('Escape'); await hosting.waitFor({ state: 'hidden' });
  assert(await hostingTrigger.evaluate(el => el === document.activeElement));
  const tabs = page.getByRole('tablist', { name: '接待设置', exact: true });
  await tabs.getByRole('tab', { name: '接待名单', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await tabs.getByRole('tab', { name: '人设与指令', exact: true }).getAttribute('aria-selected'), 'true');
  assert.equal(await tabs.locator('[tabindex="0"]').count(), 1);
  assert.equal(await page.getByRole('tabpanel').count(), 1);
  await page.getByLabel('接待口吻预设').selectOption('4');
  assert.equal(await page.locator('.lf-console-save').getAttribute('data-dirty'), 'true');
  await page.getByRole('button', { name: '保存接待设置', exact: true }).click();
  await page.getByText('名单与接待要求已保存。', { exact: true }).waitFor();
  assert.equal(await page.locator('.lf-console-save').getAttribute('data-dirty'), 'false');
  for (const name of ['回复测试', '高级设置', '接待名单', '运行日志', '人设与指令', '接待名单']) await tabs.getByRole('tab', { name, exact: true }).click();
  await settle(tabs);
  const indicator = await tabs.evaluate(el => {
    const selected = el.querySelector('[aria-selected=true]').getBoundingClientRect(), marker = el.querySelector('.lf-tab-indicator').getBoundingClientRect();
    return { x: Math.abs(selected.x - marker.x), width: Math.abs(selected.width - marker.width) };
  });
  assert(indicator.x < 2 && indicator.width < 2);
  pass('Accessible moving tabs support repeated switching, arrow keys and accurate saved/unsaved feedback');

  await page.getByRole('button', { name: '从最近聊天添加', exact: true }).click();
  const picker = page.getByRole('dialog', { name: '添加托管好友', exact: true });
  await audit('contact-picker', picker); await page.keyboard.press('Escape'); await picker.waitFor({ state: 'hidden' });
  for (const [width, height] of [[980, 700], [1040, 780], [1440, 960]]) {
    await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height]);
    for (const [name, label] of sections) { await go(label); await audit(name + '-' + width, undefined, name === 'reception' || name === 'messages'); }
    await audit('header-' + width, page.locator('.lf-workspace-header'), false);
    assert(await hostingTrigger.evaluate(el => {
      const button = el.getBoundingClientRect(), header = el.closest('header').getBoundingClientRect();
      return button.width >= 36 && button.left >= header.left && button.right <= header.right
        && el.nextElementSibling.matches('.lf-runtime-chip');
    }), 'Background hosting stays next to the runtime status at ' + width + ' px');
  }
  pass('Nine pages fit at 980, 1040, 1280 and 1440 pixels without document overflow');
  await go('设置'); await page.getByLabel('界面动效', { exact: true }).selectOption('reduced');
  await go('平台设置'); await tabs.getByRole('tab', { name: '人设与指令', exact: true }).click();
  assert.equal(await page.locator('.lf-tab-indicator').evaluate(el => getComputedStyle(el).transitionDuration), '0s');
  assert.equal(await page.locator('.lf-unified-page:not([hidden])').evaluate(el => el.getAnimations().length), 0);
  const feedback = await page.getByRole('button', { name: '保存接待设置', exact: true }).evaluate(el => getComputedStyle(el).transitionProperty);
  assert(feedback.includes('background-color'));
  await go('模型与 API'); await page.frameLocator('.lf-model-iframe').locator('html[data-lf-motion=reduced]').waitFor();
  pass('Reduced motion removes travel and loops, keeps short color feedback and reaches embedded API settings');
  assert.equal((await page.evaluate(() => window.lumaflow.getState())).isRunning, false);
  assert.deepEqual(errors, []); assert.deepEqual(report.contrastIssues, []); assert.deepEqual(report.smallText, []);
  report.status = 'PASS';
} catch (error) {
  report.error = error.stack; process.exitCode = 1;
  await page?.screenshot({ path: path.join(root, 'verification/v09-failure.png') }).catch(() => {});
} finally {
  if (app) await app.close();
  service.server.closeAllConnections();
  if (service.server.listening) await new Promise(resolve => service.server.close(resolve));
  report.consoleErrors = errors; report.verifiedAt = new Date().toISOString();
  await fs.writeFile(path.join(root, 'verification/v09-ui-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
