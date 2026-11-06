import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export async function installLayaNavigation(directory) {
  const file = path.join(directory, 'agent-client.cjs');
  let agent = await fs.readFile(file, 'utf8');
  const before = '...(options.navigationOnly ? { navigation_only: true } : {})';
  if (!agent.includes('navigation_observation: options.localNavigation')) {
    if (agent.split(before).length !== 2) throw new Error('Laya navigation bridge version does not match.');
    agent = agent.replace(before, before + ', ...(options.localNavigation ? { navigation_observation: options.localNavigation } : {})');
  }
  for (const name of ['unread-router.cjs', 'contacts-ocr.cjs', 'local-navigation.cjs']) {
    await fs.copyFile(new URL('../client/native-wechat/' + name, import.meta.url), path.join(directory, name));
  }
  await fs.writeFile(file, agent);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw new Error('Specify the native bridge directory.');
  await installLayaNavigation(path.resolve(process.argv[2]));
}
