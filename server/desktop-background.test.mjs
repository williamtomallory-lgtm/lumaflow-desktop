import test from 'node:test';
import assert from 'node:assert/strict';
import { createBackgroundController } from '../client/desktop-background-core.mjs';

function fixture(overrides = {}) {
  let visible = true, runtime = { isRunning: true, platform: 'wechat', operationMode: 'assisted', pendingReplyAvailable: false, timeline: [] }, stopped = 0, saved = null, notices = [];
  const win = { isDestroyed: () => false, isEnabled: () => true, isVisible: () => visible, isMinimized: () => false, hide() { visible = false; }, show() { visible = true; }, focus() {}, restore() {} };
  const controller = createBackgroundController({ window: () => win, runtime: () => runtime, tray: () => {}, savePreferences: async value => { saved = value; }, notify: (...value) => notices.push(value), stop: async () => { stopped++; runtime = { ...runtime, isRunning: false }; }, ...overrides });
  return { controller, win, setRuntime: value => { runtime = { ...runtime, ...value }; controller.runtimeChanged(); }, get stopped() { return stopped; }, get saved() { return saved; }, notices };
}
test('background hiding retains the window and running service, restores drafts, and close-to-tray is opt-in', async () => {
  const f = fixture(); let prevented = false;
  f.controller.closeRequested({ preventDefault() { prevented = true; } }); assert.equal(prevented, false);
  const result = await f.controller.enter({ closeToTray: true }); assert.equal(result.working, false); assert.equal(result.hidden, true); assert.equal(f.stopped, 0); assert.deepEqual(f.saved, { closeToTray: true, backgroundOnStart: false });
  f.controller.restore(); assert.equal(f.controller.snapshot().hidden, false);
  f.controller.closeRequested({ preventDefault() { prevented = true; } }); await new Promise(resolve => setImmediate(resolve)); assert.equal(prevented, true); assert.equal(f.controller.snapshot().hidden, true);
  f.controller.beginQuit(); prevented = false; f.controller.closeRequested({ preventDefault() { prevented = true; } }); assert.equal(prevented, false);
});
test('missing tray, failed preference writes, stopped service and active recording never strand a hidden window', async () => {
  const missing = fixture({ tray() { throw new Error('tray unavailable'); } }); await assert.rejects(missing.controller.enter(), /tray/); assert.equal(missing.controller.snapshot().hidden, false);
  const failed = fixture({ savePreferences: async () => { throw new Error('disk unavailable'); } }); await assert.rejects(failed.controller.enter({ closeToTray: true }), /disk/); assert.equal(failed.controller.snapshot().closeToTray, false); assert.equal(failed.controller.snapshot().hidden, false);
  const recording = fixture(); recording.controller.setRecording(true); await assert.rejects(recording.controller.enter(), /录制/); assert.equal(recording.stopped, 0);
  const stopped = fixture(); stopped.setRuntime({ isRunning: false }); await assert.rejects(stopped.controller.enter(), /启动/); assert.equal(stopped.controller.snapshot().hidden, false);
});
test('hidden manual replies notify once per pending item without sending or exposing customer text', async () => {
  const f = fixture(); await f.controller.enter(); f.setRuntime({ pendingReplyAvailable: true, timeline: [{ id: 'one', incomingMessage: 'private customer text' }] }); f.controller.runtimeChanged();
  assert.equal(f.notices.length, 1); assert(!JSON.stringify(f.notices).includes('private customer text')); assert.equal(f.stopped, 0);
  f.setRuntime({ timeline: [{ id: 'two' }] }); assert.equal(f.notices.length, 2);
  await f.controller.stopHosting(); assert.equal(f.stopped, 1); assert.equal(f.controller.snapshot().hidden, false); assert.equal(f.controller.snapshot().running, false);
});
test('connection detection and hosting are separate and lock/sleep states remain explicit', () => {
  const f = fixture(); f.setRuntime({ isRunning: false }); f.controller.setConnection({ status: 'window-open', checkedAt: 1 }); assert.equal(f.controller.snapshot().connection.label, '已打开'); assert.equal(f.controller.snapshot().running, false);
  f.setRuntime({ isRunning: true }); assert.equal(f.controller.snapshot().connection.label, '已连接');
  f.controller.setEnvironment({ locked: true }); assert.equal(f.controller.snapshot().canHide, false); assert.equal(f.controller.snapshot().statusLabel, '电脑已锁定');
  f.controller.setEnvironment({ locked: false, suspended: true }); assert.equal(f.controller.snapshot().statusLabel, '电脑已休眠');
});

test('background-on-start can be configured while stopped and only hides on an explicit start transition', async () => {
  const f = fixture(); f.setRuntime({ isRunning: false, operationMode: 'agent' });
  await f.controller.setPreferences({ backgroundOnStart: true });
  assert.equal(f.controller.snapshot().hidden, false); assert.equal(f.controller.snapshot().backgroundOnStart, true);
  f.setRuntime({ isRunning: true }); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.controller.snapshot().hidden, true); assert.equal(f.stopped, 0);
  f.controller.restore(); f.controller.runtimeChanged(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.controller.snapshot().hidden, false);
  await f.controller.setPreferences({ closeToTray: true }); assert.equal(f.controller.snapshot().backgroundOnStart, true);
});
