import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createLocalServer } from './app-server.mjs';
import { finishTaskBatch, nextWeeklyOccurrence, normalizeSchedule, scheduleTaskForCreate } from './task-schedule.mjs';

const epoch = value => Math.floor(new Date(value).getTime() / 1000);
const localParts = (value, timeZone) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value * 1000)).filter(part => part.type !== 'literal').map(part => [part.type, Number(part.value)]));

test('normalizes a multi-day weekly schedule and rejects unsafe values', () => {
  assert.deepEqual(normalizeSchedule({ kind: 'weekly', weekdays: [7, 1, 1, 8], time: '09:05', timeZone: 'America/Toronto' }), { kind: 'weekly', weekdays: [1, 7], time: '09:05', timeZone: 'America/Toronto' });
  assert.throws(() => normalizeSchedule({ kind: 'weekly', weekdays: [], time: '09:05', timeZone: 'America/Toronto' }), /至少选择/);
  assert.throws(() => normalizeSchedule({ kind: 'weekly', weekdays: [1], time: '9:05', timeZone: 'America/Toronto' }), /HH:mm/);
  assert.throws(() => normalizeSchedule({ kind: 'weekly', weekdays: [1], time: '09:05', timeZone: 'Not/AZone' }), /时区/);
});

test('finds next selected weekday across a week boundary', () => {
  const schedule = { kind: 'weekly', weekdays: [1, 3], time: '09:30', timeZone: 'America/Toronto' };
  const after = epoch('2026-11-06T15:00:00Z'); // Friday morning Toronto
  const next = nextWeeklyOccurrence(schedule, after);
  assert.deepEqual(localParts(next, schedule.timeZone), { month: 11, day: 9, year: 2026, hour: 9, minute: 30 });
  assert.ok(next > after);
});

test('skips a nonexistent DST local time', () => {
  const schedule = { kind: 'weekly', weekdays: [7], time: '02:30', timeZone: 'America/Toronto' };
  const after = epoch('2026-03-07T12:00:00Z');
  const next = nextWeeklyOccurrence(schedule, after);
  assert.deepEqual(localParts(next, schedule.timeZone), { month: 3, day: 15, year: 2026, hour: 2, minute: 30 });
});

test('executes a repeated DST local time once at the first instant', () => {
  const schedule = { kind: 'weekly', weekdays: [7], time: '01:30', timeZone: 'America/Toronto' };
  const after = epoch('2026-10-31T12:00:00Z');
  const next = nextWeeklyOccurrence(schedule, after);
  assert.deepEqual(localParts(next, schedule.timeZone), { month: 11, day: 1, year: 2026, hour: 1, minute: 30 });
  assert.equal(next, epoch('2026-11-01T05:30:00Z'));
  assert.ok(nextWeeklyOccurrence(schedule, next) > next + 3600);
});

test('creates a weekly task with one computed first run and preserves once compatibility', () => {
  const now = epoch('2026-11-06T15:00:00Z');
  const weekly = scheduleTaskForCreate({ scheduled_at: epoch('2030-01-01T00:00:00Z'), schedule: { kind: 'weekly', weekdays: [1], time: '09:00', timeZone: 'America/Toronto' } }, now);
  assert.deepEqual(localParts(weekly.scheduledAt, 'America/Toronto'), { month: 11, day: 9, year: 2026, hour: 9, minute: 0 });
  const once = scheduleTaskForCreate({ scheduled_at: now + 30, time_zone_identifier: 'America/Toronto' }, now);
  assert.deepEqual(once.schedule, { kind: 'once', timeZone: 'America/Toronto' });
  assert.equal(once.scheduledAt, now + 30);
  assert.equal(scheduleTaskForCreate({ time_zone_identifier: 'America/Toronto' }, now).scheduledAt, now + 1);
  assert.throws(() => scheduleTaskForCreate({ schedule:{kind:'once',timeZone:'America/Toronto'} },now),/有效的发送时间/);
  assert.throws(() => scheduleTaskForCreate({ scheduled_at: now, time_zone_identifier: 'America/Toronto' }, now), /晚于当前时间/);
  assert.throws(() => scheduleTaskForCreate({ scheduled_at: now - 1, time_zone_identifier: 'America/Toronto' }, now), /晚于当前时间/);
});

test('failed weekly batches keep their checkpoint for a deliberate retry', () => {
  const task = { id: 'task', status: 'running', schedule: { kind: 'weekly', weekdays: [1], time: '09:00', timeZone: 'America/Toronto' }, scheduled_at: epoch('2026-11-02T14:00:00Z'), next_target_index: 2, next_content_index: 1, completed_target_count: 2, success_count: 2, daily_sent_count: 2, execution_history: [] };
  const finished = finishTaskBatch(task, { status: 'failed', executionId: 'exec-1', message: '平台暂不可用', completedAt: epoch('2026-11-02T16:00:00Z') });
  assert.equal(finished.status, 'failed');
  assert.equal(finished.scheduled_at, task.scheduled_at);
  assert.equal(finished.next_target_index, 2);
  assert.equal(finished.next_content_index, 1);
  assert.equal(finished.success_count, 2);
  assert.equal(finished.last_execution_status, 'failed');
  assert.equal(finished.execution_history[0].execution_id, 'exec-1');
});

test('completed weekly batches schedule the next occurrence and reset counters', () => {
  const task = { id: 'task', status: 'running', schedule: { kind: 'weekly', weekdays: [1], time: '09:00', timeZone: 'America/Toronto' }, scheduled_at: epoch('2026-11-02T14:00:00Z'), targets: ['a', 'b'], next_target_index: 2, next_content_index: 0, completed_target_count: 2, success_count: 2, execution_history: [] };
  const finished = finishTaskBatch(task, { status: 'completed', executionId: 'exec-2', message: '任务已完成', completedAt: epoch('2026-11-02T16:00:00Z') });
  assert.equal(finished.status, 'scheduled');
  assert.deepEqual(localParts(finished.scheduled_at, 'America/Toronto'), { month: 11, day: 9, year: 2026, hour: 9, minute: 0 });
  assert.equal(finished.next_target_index, 0);
  assert.equal(finished.success_count, 0);
  assert.equal(finished.execution_history[0].target_count, 2);
});

test('task API previews authoritative weekly time, claims once, and preserves failed checkpoints', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'lf-task-schedule-'));
  const app = createLocalServer({ dataDirectory: directory, port: 0, layaService: { status: () => ({ ready: false }), stop() {} } });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (url, body) => {
    const response = await fetch(base + url, { method: 'POST', headers: { authorization: `Bearer ${app.store.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  };
  const schedule = { kind: 'weekly', weekdays: [1, 3], time: '09:00', timeZone: 'America/Toronto' };
  const content = [{ kind: 'text', text: '合成任务内容' }];
  try {
    let response = await call('/local/tasks/preview', { scheduled_at: 1, schedule });
    assert.equal(response.status, 200);
    assert.deepEqual(response.data.data.schedule, schedule);
    assert.notEqual(response.data.data.next_run_at, 1);
    response = await call('/local/tasks/preview', { schedule: { ...schedule, weekdays: [] } });
    assert.equal(response.status, 400);
    assert.equal(response.data.code, 'INVALID_TASK_SCHEDULE');

    response = await call('/client/yijian/tasks/create', { name: '每周合成任务', platform: 'wechat', agent_id: 1, scheduled_at: 1, schedule, targets: ['群聊甲', '群聊甲', '私聊乙'], contents: content });
    assert.equal(response.status, 200);
    const task = response.data.data.task;
    assert.deepEqual(task.targets, ['群聊甲', '私聊乙']);
    assert.notEqual(task.scheduled_at, 1);
    response = await call('/client/yijian/tasks/create', { platform: 'wechat', agent_id: 1, scheduled_at: 1, schedule, targets: Array.from({ length: 201 }, (_, index) => `会话${index}`), contents: content });
    assert.equal(response.status, 400);
    response = await call('/client/yijian/tasks/create', { platform: 'wechat', agent_id: 1, scheduled_at: 1, schedule, targets: ['x'.repeat(121)], contents: content });
    assert.equal(response.status, 400);

    const due = Math.floor(Date.now() / 1000) - 1;
    const storedTask = app.store.state.tasks.find(item => item.id === task.id);
    storedTask.scheduled_at = due;
    storedTask.status = 'scheduled';
    app.store.save();
    const claims = await Promise.all([call('/client/yijian/tasks/claim', {}), call('/client/yijian/tasks/claim', {})]);
    const claimed = claims.map(result => result.data.data.task).filter(Boolean);
    assert.equal(claimed.length, 1);
    const executionId = claimed[0].execution_id;

    response = await call('/client/yijian/tasks/complete', { task_id: task.id, execution_id: executionId, status: 'completed', success_delta: 2, message: '已完成' });
    assert.equal(response.status, 200);
    assert.equal(response.data.data.task.status, 'scheduled');
    assert.equal(response.data.data.task.next_target_index, 0);
    response = await call('/client/yijian/tasks/complete', { task_id: task.id, execution_id: executionId, status: 'completed' });
    assert.equal(response.status, 409);

    response = await call('/client/yijian/tasks/create', { name: '失败后续任务', platform: 'wechat', agent_id: 1, scheduled_at: 1, schedule, targets: ['群聊丙'], contents: content });
    assert.equal(response.status, 200);
    const failedTask = response.data.data.task;
    const storedFailedTask = app.store.state.tasks.find(item => item.id === failedTask.id);
    storedFailedTask.scheduled_at = due;
    storedFailedTask.status = 'scheduled';
    app.store.save();
    const failedClaim = (await call('/client/yijian/tasks/claim', {})).data.data.task;
    response = await call('/client/yijian/tasks/progress', { task_id: failedTask.id, execution_id: failedClaim.execution_id, next_target_index: 1, completed_target_count: 1, success_delta: 1 });
    assert.equal(response.status, 200);
    response = await call('/client/yijian/tasks/complete', { task_id: failedTask.id, execution_id: failedClaim.execution_id, status: 'failed', success: false, message: '平台暂不可用' });
    assert.equal(response.status, 200);
    assert.equal(response.data.data.task.status, 'failed');
    assert.equal(response.data.data.task.next_target_index, 1);
    assert.equal(response.data.data.task.execution_history.at(-1).status, 'failed');
  } finally {
    app.server.closeAllConnections();
    await new Promise(resolve => app.server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});
