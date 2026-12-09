const ISO_WEEKDAYS = Object.freeze([1, 2, 3, 4, 5, 6, 7]);
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;
const DEFAULT_TIME_ZONE = 'America/Toronto';

function integer(value) {
  return Number.isInteger(value) ? value : Number.isInteger(Number(value)) ? Number(value) : null;
}

function timeZoneIsValid(timeZone) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format();
    return true;
  } catch {
    return false;
  }
}

function localFormatter(timeZone) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    calendar: 'gregory',
    numberingSystem: 'latn',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
}

function partsFor(epochSeconds, timeZone) {
  const parts = Object.fromEntries(localFormatter(timeZone).formatToParts(new Date(epochSeconds * 1000)).filter(item => item.type !== 'literal').map(item => [item.type, item.value]));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour), minute: Number(parts.minute), second: Number(parts.second) };
}

function isoWeekday(year, month, day) {
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

function addCalendarDays(year, month, day, offset) {
  const date = new Date(Date.UTC(year, month - 1, day + offset));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

function offsetMinutes(epochSeconds, timeZone) {
  const local = partsFor(epochSeconds, timeZone);
  const localAsUtc = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second);
  return Math.round((localAsUtc - epochSeconds * 1000) / 60000);
}

export function candidateEpochs({ year, month, day, hour, minute }, timeZone) {
  const localAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
  // Looking around the naive UTC value finds both sides of a fall-back hour.
  const offsets = new Set([-12, -6, 0, 6, 12].map(hours => offsetMinutes((localAsUtc + hours * 3600000) / 1000, timeZone)));
  const expected = { year, month, day, hour, minute, second: 0 };
  return [...offsets].map(offset => (localAsUtc - offset * 60000) / 1000)
    .filter(epoch => Number.isFinite(epoch) && JSON.stringify(partsFor(epoch, timeZone)) === JSON.stringify(expected))
    .sort((a, b) => a - b);
}

function parseTime(time) {
  if (!TIME_PATTERN.test(time)) throw new Error('周计划时间必须为 HH:mm');
  return { hour: Number(time.slice(0, 2)), minute: Number(time.slice(3, 5)) };
}

export function normalizeSchedule(value, { fallbackScheduledAt = Math.floor(Date.now() / 1000), fallbackTimeZone = DEFAULT_TIME_ZONE } = {}) {
  const source = value && typeof value === 'object' ? value : {};
  const kind = source.kind === undefined ? 'once' : String(source.kind);
  if (!['once', 'weekly'].includes(kind)) throw new Error('任务计划类型必须为 once 或 weekly');
  const timeZone = String(source.timeZone || source.time_zone_identifier || fallbackTimeZone || DEFAULT_TIME_ZONE);
  if (!timeZoneIsValid(timeZone)) throw new Error('任务计划时区无效，请使用 IANA 时区');
  if (kind === 'once') return { kind: 'once', timeZone };
  const weekdays = [...new Set((Array.isArray(source.weekdays) ? source.weekdays : []).map(integer))].filter(day => ISO_WEEKDAYS.includes(day)).sort((a, b) => a - b);
  if (!weekdays.length) throw new Error('周计划至少选择一个星期');
  const time = String(source.time || '');
  parseTime(time);
  return { kind: 'weekly', weekdays, time, timeZone };
}

export function nextWeeklyOccurrence(schedule, afterEpochSeconds, { inclusive = false } = {}) {
  const normalized = normalizeSchedule(schedule);
  if (normalized.kind !== 'weekly') throw new Error('只有 weekly 计划可以计算下次周计划时间');
  const after = Number(afterEpochSeconds);
  if (!Number.isFinite(after)) throw new Error('计划基准时间无效');
  const current = partsFor(after, normalized.timeZone);
  const { hour, minute } = parseTime(normalized.time);
  for (let dayOffset = 0; dayOffset <= 14; dayOffset += 1) {
    const date = addCalendarDays(current.year, current.month, current.day, dayOffset);
    if (!normalized.weekdays.includes(isoWeekday(date.year, date.month, date.day))) continue;
    const candidates = candidateEpochs({ ...date, hour, minute }, normalized.timeZone);
    // A nonexistent DST local time has no candidate and is intentionally skipped.
    // If the clock falls back and the first copy has already run, skip the
    // second copy so one scheduled alarm is emitted for the local time.
    const hasPassedFirstCopy = candidates.length > 1 && candidates.some(epoch => inclusive ? epoch < after : epoch <= after);
    const valid = hasPassedFirstCopy ? undefined : candidates.find(epoch => inclusive ? epoch >= after : epoch > after);
    if (valid !== undefined) return valid;
  }
  throw new Error('无法计算下一个周计划时间');
}

export function nextOccurrence(schedule, afterEpochSeconds, options = {}) {
  const normalized = normalizeSchedule(schedule, { fallbackScheduledAt: afterEpochSeconds });
  return normalized.kind === 'weekly' ? nextWeeklyOccurrence(normalized, afterEpochSeconds, options) : null;
}

export function scheduleTaskForCreate(body, nowEpochSeconds) {
  const fallbackTimeZone = String(body.time_zone_identifier || DEFAULT_TIME_ZONE);
  const schedule = normalizeSchedule(body.schedule || body.repeat, { fallbackTimeZone });
  const requested = Number(body.scheduled_at);
  if (schedule.kind === 'once' && (body.schedule || body.repeat) && !Number.isFinite(requested)) throw new Error('单次任务需要有效的发送时间');
  const scheduledAt = schedule.kind === 'weekly'
    // The weekly wall-clock rule is authoritative.  Do not trust a client
    // timestamp that may have been calculated in a different time zone.
    ? nextWeeklyOccurrence(schedule, nowEpochSeconds)
    : Number.isFinite(requested)
      ? requested > nowEpochSeconds
        ? Math.floor(requested)
        : (() => { throw new Error('单次任务发送时间必须晚于当前时间'); })()
      : nowEpochSeconds + 1;
  return { schedule, scheduledAt };
}

export function appendExecutionHistory(task, { status, executionId, message, completedAt }) {
  const history = Array.isArray(task.execution_history) ? task.execution_history : [];
  history.push({ execution_id: String(executionId || ''), status: String(status), message: String(message || '').slice(0, 1000), completed_at: Number(completedAt) || Math.floor(Date.now() / 1000), scheduled_at: Number(task.scheduled_at) || null, target_count: Array.isArray(task.targets) ? task.targets.length : 0, completed_target_count: Number(task.completed_target_count) || 0, success_count: Number(task.success_count) || 0 });
  return history.slice(-100);
}

export function finishTaskBatch(task, { status, executionId, message, completedAt }) {
  const finishedAt = Number(completedAt) || Math.floor(Date.now() / 1000);
  const history = appendExecutionHistory(task, { status, executionId, message, completedAt: finishedAt });
  const next = { ...task, execution_history: history, last_execution_status: String(status), last_executed_at: finishedAt, last_execution_message: String(message || '').slice(0, 2000), execution_id: '' };
  if (task.schedule?.kind !== 'weekly') return { ...next, status: String(status), next_run_at: Number(task.scheduled_at) || null };
  if (String(status) !== 'completed') return { ...next, status: 'failed', last_error: String(message || '').slice(0, 1000), next_run_at: Number(task.scheduled_at) || null };
  const scheduledAt = nextWeeklyOccurrence(task.schedule, finishedAt);
  return {
    ...next,
    status: 'scheduled',
    scheduled_at: scheduledAt,
    next_run_at: scheduledAt,
    next_target_index: 0,
    next_content_index: 0,
    completed_target_count: 0,
    success_count: 0,
    daily_sent_count: 0,
    last_error: String(status) === 'failed' ? String(message || '').slice(0, 1000) : '',
  };
}

export function taskIsDue(task, nowEpochSeconds) {
  return ['scheduled', 'waitingForPlatform'].includes(task?.status) && Number(task?.scheduled_at) <= Number(nowEpochSeconds);
}

export const WEEKDAYS = ISO_WEEKDAYS;
export const DEFAULT_TIME_ZONE_NAME = DEFAULT_TIME_ZONE;
