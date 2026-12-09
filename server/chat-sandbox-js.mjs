import { getQuickJS, shouldInterruptAfterDeadline } from 'quickjs-emscripten';

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const code = Buffer.concat(chunks).toString('utf8');
const engine = await getQuickJS();
const runtime = engine.newRuntime();
runtime.setMemoryLimit(32 * 1024 * 1024);
runtime.setMaxStackSize(512 * 1024);
runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + 3000));
const vm = runtime.newContext();
const write = vm.newFunction('writeLine', (value, level) => {
  if (vm.typeof(value) !== 'string') return;
  (vm.getString(level) === 'error' ? process.stderr : process.stdout).write(vm.getString(value) + '\n');
});
vm.setProp(vm.global, 'writeLine', write);
write.dispose();
const setup = vm.evalCode([
  'const console = (() => {',
  '  const write = globalThis.writeLine; delete globalThis.writeLine;',
  '  const format = value => typeof value === "string" ? value : (JSON.stringify(value) ?? String(value));',
  '  const log = level => (...args) => write(args.map(value => {',
  '    try { return format(value); } catch { return String(value); }',
  '  }).join(" "), level);',
  '  return { log: log("out"), info: log("out"), warn: log("error"), error: log("error") };',
  '})();',
].join('\n'), 'console.js');
vm.unwrapResult(setup).dispose();
try {
  const result = vm.evalCode(code, 'program.js');
  if (result.error) {
    const error = vm.dump(result.error);
    result.error.dispose();
    console.error(typeof error === 'string' ? error : [error?.name, error?.message].filter(Boolean).join(': ') || 'JavaScript 运行失败。');
    process.exitCode = 1;
  } else {
    const value = result.value;
    const type = vm.typeof(value);
    if (['string','number','boolean','bigint'].includes(type)) console.log(vm.dump(value));
    value.dispose();
    while (runtime.hasPendingJob()) {
      const jobs = runtime.executePendingJobs(32);
      if (!jobs.error) continue;
      console.error('JavaScript 异步任务未完成。');
      jobs.error.dispose();
      process.exitCode = 1;
      break;
    }
  }
} finally {
  vm.dispose();
  runtime.dispose();
}
