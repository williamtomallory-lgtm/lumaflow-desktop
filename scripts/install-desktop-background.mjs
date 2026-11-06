import fs from 'node:fs/promises';
import path from 'node:path';

export async function installBackgroundFeature(root, unpacked) {
  const mainPath = path.join(unpacked, 'out/main/index.js'), preloadPath = path.join(unpacked, 'out/preload/index.cjs');
  let main = await fs.readFile(mainPath, 'utf8');
  const once = (from, to) => { if (main.split(from).length !== 2) throw new Error('Background patch changed: ' + from.slice(0, 80)); main = main.replace(from, to); };
  main = "import { installDesktopBackground } from './desktop-background.mjs';\nimport { installRuntimeJournal } from './runtime-log-main.mjs';\nlet backgroundHost;\n" + main;
  once('        operation_mode: state.operationMode\n', `        operation_mode: state.operationMode,
        reason: String(entry.statusReason || '').slice(0,500),
        reason_code: String(entry.statusReasonCode || '').slice(0,80),
        guard_metrics: entry.guardMetrics || {}
`);
  for (const file of ['desktop-background.mjs', 'desktop-background-core.mjs', 'platform-presence.mjs', 'platform-presence.ps1','runtime-log-main.mjs']) await fs.copyFile(path.join(root, 'client', file), path.join(unpacked, 'out/main', file));
  once('      devTools: !app.isPackaged', '      backgroundThrottling: false,\n      devTools: !app.isPackaged');
  once('      await runtimeService?.dispose();','      await runtimeService?.dispose();\n      await globalThis.lumaRestoreWechat?.();');
  once('  loadRenderer(window);\n  return window;', '  backgroundHost?.attachWindow(window);\n  loadRenderer(window);\n  return window;');
  once('    await configureDesktopUpdater();\n    mainWindow = createWindow();', `    await configureDesktopUpdater();
    backgroundHost=await installDesktopBackground({icon:path.join(LOCAL_ROOT,'branding','logo.ico'),window:()=>mainWindow,runtime:()=>runtimeService.state,subscribe:listener=>runtimeService.subscribe(listener),stop:async()=>{await runtimeService.execute({type:'stop'});proactiveCoordinator?.wake();}});
    installRuntimeJournal({server:LOCAL_SERVER,token:LOCAL_TOKEN,runtime:()=>runtimeService.state,subscribe:listener=>runtimeService.subscribe(listener)});
    mainWindow = createWindow();`);
  await fs.writeFile(mainPath, main);
  let preload = await fs.readFile(preloadPath, 'utf8');
  const anchor = '  localMode: true,';
  if (preload.split(anchor).length !== 2) throw new Error('Background preload anchor changed');
  preload = preload.replace(anchor, anchor + `
  localBackgroundGet:()=>electron.ipcRenderer.invoke('local:background-get'),
  localBackgroundEnter:options=>electron.ipcRenderer.invoke('local:background-enter',options),
  localBackgroundPreferences:value=>electron.ipcRenderer.invoke('local:background-preferences',value),
  localBackgroundRecording:active=>electron.ipcRenderer.invoke('local:background-recording',{active}),
  onBackgroundState:listener=>{const handler=(_event,state)=>listener(state);electron.ipcRenderer.on('local:background-state',handler);return()=>electron.ipcRenderer.removeListener('local:background-state',handler);},`);
  await fs.writeFile(preloadPath, preload);
}
