import fs from 'node:fs/promises';
import path from 'node:path';

const once = (source, from, to) => {
  const count = source.split(from).length - 1;
  if (count !== 1) throw new Error(`Task composer patch anchor changed (${count}): ${from.slice(0, 90)}`);
  return source.replace(from, to);
};

async function findRenderer(assets) {
  const names = (await fs.readdir(assets)).filter(name => /^index-[A-Za-z0-9_-]+\.js$/.test(name));
  for (const name of names) {
    const file = path.join(assets, name);
    const source = await fs.readFile(file, 'utf8');
    if (source.includes('function CreateTaskDialog(') && source.includes('jsxRuntimeExports.jsx(CreateTaskDialog')) return file;
  }
  throw new Error('Task composer renderer entry not found');
}

export async function installTaskComposer(root, unpacked) {
  const source = path.join(root, 'client');
  const assets = path.join(unpacked, 'out/renderer/assets');
  const destination = path.join(assets, 'lf-workspace');
  await fs.mkdir(destination, { recursive: true });
  await fs.copyFile(path.join(source, 'task-composer.mjs'), path.join(destination, 'task-composer.mjs'));
  await fs.copyFile(path.join(source, 'task-composer.css'), path.join(destination, 'task-composer.css'));

  const rendererPath = await findRenderer(assets);
  let renderer = await fs.readFile(rendererPath, 'utf8');
  const prefix = `import { createTaskComposer, formatTaskPlan } from './lf-workspace/task-composer.mjs';
let lumaTaskComposer;
function LumaTaskComposer(props) {
  const features = lumaFeatures();
  lumaTaskComposer ??= createTaskComposer({ React: reactExports, h: reactExports.createElement, confirmAction: features.confirmAction, useLegacyDialogA11y: features.useLegacyDialogA11y });
  return jsxRuntimeExports.jsx(lumaTaskComposer, props);
}
`;
  if (!renderer.includes("from './lf-workspace/task-composer.mjs'")) renderer = prefix + renderer;
  renderer = once(renderer, 'jsxRuntimeExports.jsx(CreateTaskDialog, {', 'jsxRuntimeExports.jsx(LumaTaskComposer, {');
  renderer = once(renderer, 'children: formatDateTime$2(task.scheduled_at)', 'children: formatTaskPlan(task)');
  renderer = once(renderer, 'const result = await window.lumaflow.createTask(payload);', 'const result = await window.lumaflow.createTask(payload);\n      if (!result.ok) throw new Error(result.message || \'任务未保存，请重试。\');');
  await fs.writeFile(rendererPath, renderer);

  const htmlPath = path.join(unpacked, 'out/renderer/index.html');
  let html = await fs.readFile(htmlPath, 'utf8');
  if (!html.includes('./assets/lf-workspace/task-composer.css')) html = html.replace('</head>', '<link rel="stylesheet" href="./assets/lf-workspace/task-composer.css"></head>');
  await fs.writeFile(htmlPath, html);
  return { rendererPath, destination };
}
