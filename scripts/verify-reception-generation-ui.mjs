import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createLocalServer } from '../server/app-server.mjs';

const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const { _electron } = require(require.resolve('playwright-core', { paths: [root, path.resolve(root, '../rea-runtime')] }));
const directory = await fs.mkdtemp(path.join(root, 'verification/reception-generation-'));
const profile = path.join(directory, 'profile');
const service = createLocalServer({ dataDirectory: path.join(directory, 'api'), port: 0 });
const report = { status: 'FAIL', syntheticOnly: true, realMessagesSent: 0, checks: [] };
let app;

const freshReplyText = '您好，这款新中式灯具适合客厅使用，我可以再按空间大小和色温帮您细化推荐。';
const baseTimelineEntry = { id: 'synthetic-generation-entry', conversation: '小号', incomingMessage: '想问一下，这个新中式灯具适合客厅吗？', contents: [{ kind: 'text', text: freshReplyText }], status: 'generating' };
const entryFor = status => ({ ...baseTimelineEntry, status, createdAt: new Date().toISOString() });
const runtimeState = (phase, overrides = {}) => ({
  platform: 'wechat', isRunning: phase !== 'starting', phase, operationMode: 'agent', generatedReply: '—', pendingReplyAvailable: false,
  isConfirmingReply: false, errorMessage: '', noticeMessage: '', noticeAt: 0, proactiveTaskStatus: 'idle', currentConversation: '小号', latestIncomingMessage: baseTimelineEntry.incomingMessage, timeline: [entryFor('generating')], composerContents: [], whatsAppWorkspace: null, ...overrides
});

try {
  const renderer = await fs.readFile(path.join(root, 'app/resources/app/out/renderer/assets/index-DJYYLcm8.js'), 'utf8');
  const packagedMessages = await fs.readFile(path.join(root, 'app/resources/app/out/renderer/assets/lf-workspace/reception-messages.mjs'), 'utf8');
  assert.match(renderer, /lumaFeatures\(\)\.AgentGenerationStatus/);
  assert.match(packagedMessages, /正在思考回复/);
  report.checks.push('Packaged RuntimeChat includes the AgentGenerationStatus renderer integration');

  await service.listen();
  const env = { ...process.env, LUMAFLOW_TEST_PROFILE: profile, LUMAFLOW_TEST_SERVER: 'http://127.0.0.1:' + service.server.address().port, YIJIAN_LOCAL_TOKEN: service.store.token };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: path.join(root, 'app/LumaFlow.exe'), env, timeout: 30000 });
  const page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.getByText('消息与回复', { exact: true }).first().waitFor();
  await page.waitForTimeout(500);

  const dispatchRuntimeState = state => page.evaluate(next => {
    const timeline = document.querySelector('.timeline');
    const fiberKey = timeline && Object.keys(timeline).find(key => key.startsWith('__reactFiber$'));
    let fiber = fiberKey ? timeline[fiberKey] : null;
    while (fiber && (fiber.type?.name || fiber.elementType?.name) !== 'RuntimeChat') fiber = fiber.return;
    if (!fiber) throw new Error('未找到 RuntimeChat React fiber，未注入合成状态。');
    let hook = fiber.memoizedState, matches = 0;
    while (hook) {
      if (hook.memoizedState && typeof hook.memoizedState === 'object' && Array.isArray(hook.memoizedState.timeline) && typeof hook.queue?.dispatch === 'function') {
        hook.queue.dispatch(next);
        matches++;
      }
      hook = hook.next;
    }
    if (matches !== 1) throw new Error('RuntimeChat state hook 数量异常：' + matches);
    return matches;
  }, state);
  const status = page.locator('.timeline .lf-agent-generation-status');
  const timeline = page.locator('.timeline .exchange-card');
  const prior = { ...entryFor('skipped'), contents: [], createdAt: new Date(Date.now()-60000).toISOString() };
  const phaseState = phase => runtimeState(phase, { timeline: [prior] });
  await dispatchRuntimeState(phaseState('deciding'));
  await timeline.locator('.incoming-bubble').getByText(baseTimelineEntry.incomingMessage, { exact: true }).waitFor();
  await status.getByText('正在思考回复', { exact: true }).waitFor();
  assert.equal(await status.getAttribute('data-agent-phase'), 'deciding');
  assert.equal(await status.locator('[aria-current="step"]').innerText(), '思考');
  assert.equal(await status.locator('ol li').count(), 4);
  assert.doesNotMatch(await status.innerText(), /\d+%/);
  const decidingBox = await status.boundingBox();
  assert.ok(decidingBox && decidingBox.width > 0 && decidingBox.height > 0, 'deciding 状态节点不可见');
  report.checks.push('Real RuntimeChat renders a nonempty timeline and the real AgentGenerationStatus in Chinese at the timeline bottom for deciding');

  const dot = status.locator('.lf-agent-generation-indicator i');
  const startAnimation = await dot.evaluate(node => ({ opacity: getComputedStyle(node).opacity, time: node.getAnimations()[0]?.currentTime }));
  await page.waitForTimeout(350);
  const laterAnimation = await dot.evaluate(node => ({ opacity: getComputedStyle(node).opacity, time: node.getAnimations()[0]?.currentTime }));
  assert.ok(laterAnimation.time > startAnimation.time && laterAnimation.opacity !== startAnimation.opacity, 'The breathing dot did not animate');
  await status.locator('.lf-agent-elapsed').getByText(/已用 \d+ 秒/).waitFor();
  assert.equal(await status.locator('[aria-current="step"]').innerText(), '思考');
  await page.screenshot({ path: path.join(root, 'verification/reception-generation-status.png') });
  report.checks.push('Actual breathing animation advances and elapsed time updates while progress remains tied to the real phase without invented percentages');

  await dispatchRuntimeState(phaseState('starting'));
  await status.getByText('正在准备接管', { exact: true }).waitFor();
  assert.equal(await status.getAttribute('data-agent-phase'), 'starting');
  assert.equal(await status.locator('[aria-current="step"]').innerText(),'准备');
  assert.equal(await status.locator('[aria-current="step"] i').evaluate(node=>getComputedStyle(node).animationName),'lf-agent-breathe');
  await page.screenshot({path:path.join(root,'verification/reception-generation-preparing.png')});
  await dispatchRuntimeState(phaseState('scanning'));
  await status.getByText('准备就绪，等待新来信',{exact:true}).waitFor();
  assert.equal(await status.getAttribute('aria-busy'),'false');
  assert.equal(await status.locator('.lf-agent-elapsed').innerText(),'持续监听');
  await dispatchRuntimeState(phaseState('selecting'));
  await status.getByText('正在读取新消息', { exact: true }).waitFor();
  assert.equal(await status.getAttribute('data-agent-phase'), 'selecting');
  assert.equal(await status.locator('[aria-current="step"]').innerText(),'读取');
  assert.equal(await status.locator('[aria-current="step"] i').evaluate(node=>getComputedStyle(node).animationName),'lf-agent-breathe');
  assert.equal(await status.locator('[data-stage="done"] svg path').first().evaluate(node=>getComputedStyle(node).animationName),'lf-agent-check');
  await page.screenshot({path:path.join(root,'verification/reception-generation-reading.png')});
  report.checks.push('Preparation and reading each show an animated current-step marker, completed checks draw once, and idle listening remains visible without a false processing timer');
  await dispatchRuntimeState(phaseState('executing'));
  await status.getByText('正在发送并确认', { exact: true }).waitFor();
  assert.equal(await status.getAttribute('data-agent-phase'), 'executing');
  const renderMetrics = await page.evaluate(() => ({ timelineMessages: document.querySelectorAll('.timeline .exchange-card').length, scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth, statusCount: document.querySelectorAll('.timeline .lf-agent-generation-status').length }));
  assert.equal(renderMetrics.timelineMessages, 1);
  assert.equal(renderMetrics.statusCount, 1);
  assert.equal(renderMetrics.scrollWidth > renderMetrics.viewportWidth, false);
  report.checks.push('The same real RuntimeChat node transitions through starting, selecting and executing without starting hosting');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  const reducedMotion = await page.evaluate(() => getComputedStyle(document.querySelector('.timeline .lf-agent-generation-status .lf-agent-generation-indicator i')).animationName);
  assert.equal(reducedMotion, 'none', 'System reduced-motion was ignored');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const setMotion = value => page.evaluate(async mode => { const module=await import(new URL('./assets/lf-workspace/interaction-core.mjs',location.href).href);module.applyMotionPreference(mode); },value);
  await setMotion('reduced');
  assert.equal(await dot.evaluate(node => getComputedStyle(node).animationName), 'none', 'Application reduced-motion was ignored');
  await setMotion('system');
  report.checks.push('System and application reduced-motion settings preserve phase text and stop the loop');

  const text = freshReplyText.repeat(6);
  await page.evaluate(() => {
    window.revealSamples=[];
    window.revealObserver=new MutationObserver(()=>{
      const content=document.querySelector('[data-message-id="fresh-reply"] .lf-reply-content');
      if(content)window.revealSamples.push(content.innerText.length);
    });
    window.revealObserver.observe(document.querySelector('.timeline'),{subtree:true,childList:true,characterData:true});
  });
  await dispatchRuntimeState(runtimeState('executing',{timeline:[{...entryFor('sending'),id:'fresh-reply',contents:[{kind:'text',text}]}]}));
  await page.waitForTimeout(1000);
  const samples=await page.evaluate(()=>{window.revealObserver.disconnect();return window.revealSamples;});
  assert.ok(samples.some(length=>length>0&&length<text.length),'Fresh reply did not reveal progressively');
  assert.equal(await page.locator('[data-message-id="fresh-reply"] .reply-contents').innerText(),text);
  assert.equal(await page.locator('.lf-reply-content.is-revealing').count(),0);
  report.checks.push('A fresh reply reveals progressively, then displays the complete returned text without changing native sending');

  for(const mode of ['system','application']){
    if(mode==='system')await page.emulateMedia({reducedMotion:'reduce'});
    else{await page.emulateMedia({reducedMotion:'no-preference'});await setMotion('reduced');}
    await dispatchRuntimeState(runtimeState('executing',{timeline:[{...entryFor('sending'),id:'reduced-'+mode,contents:[{kind:'text',text}]}]}));
    await page.locator('[data-message-id="reduced-'+mode+'"] .reply-contents').getByText(text,{exact:true}).waitFor();
    assert.equal(await page.locator('.lf-reply-content.is-revealing').count(),0);
  }
  await setMotion('system');
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.setViewportSize({width:980,height:800});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.equal((await page.evaluate(()=>window.lumaflow.getState())).isRunning,false);
  report.checks.push('Reduced motion displays fresh reply text immediately; compact view has no overflow and native hosting was never started');
  assert.deepEqual(errors, []);
  report.status = 'PASS';
} catch (error) {
  report.error = error.message;
  process.exitCode = 1;
} finally {
  if (app) await app.close();
  if (service.server.listening) { service.server.closeAllConnections(); await new Promise(resolve => service.server.close(resolve)); }
  await fs.writeFile(path.join(root, 'verification/reception-generation-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
