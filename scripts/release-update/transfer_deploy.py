"""Manual fallback for a slow GitHub CDN; official release digests remain authoritative."""
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import time
from urllib.parse import urlsplit
from urllib.request import Request, ProxyHandler, build_opener

import download_release
import install_updates

assert socket.gethostname().upper() == 'PC-20240909DGOQ'
tag = os.environ['RELEASE_TAG']
assert re.fullmatch(r'v\d+\.\d+\.\d+', tag)
version = tag[1:]
base = os.environ['LUMAFLOW_TRANSFER_BASE'].rstrip('/')
url = urlsplit(base)
assert url.scheme == 'https' and url.hostname.endswith('.trycloudflare.com')
assert not (url.username or url.password or url.query or url.fragment)
assert re.fullmatch('/[a-f0-9]{64}', url.path)
opener = build_opener(ProxyHandler({}))
config_path = Path(os.environ['LUMAFLOW_UPDATE_CONFIG']).resolve()
config = install_updates.read_config(config_path)
root = config['root']
directory = Path(os.environ['RUNNER_TEMP']) / ('lumaflow-transfer-' + tag)
directory.mkdir(exist_ok=True)
release = download_release.request_json('/repos/' + download_release.REPOSITORY + '/releases/tags/' + tag, os.environ['GITHUB_TOKEN'])
assert release['tag_name'] == tag and not release['draft'] and not release['prerelease']
assets = {asset['name']: asset for asset in release['assets']}

def transfer(name, target, maximum):
    count = 0
    with opener.open(base + '/' + name, timeout=60) as response, target.open('wb') as output:
        while block := response.read(256 * 1024):
            count += len(block)
            assert count <= maximum
            output.write(block)
    return hashlib.file_digest(target.open('rb'), 'sha256').hexdigest()

def post(name, content):
    with opener.open(Request(base + '/' + name, data=content, method='POST'), timeout=30):
        pass

report_file = directory / 'package-report.json'
digest = transfer('task-v102-report.json', report_file, 2 * 1024 * 1024)
assert assets['package-report.json']['digest'] == 'sha256:' + digest
report = json.loads(report_file.read_text(encoding='utf8'))
assert report['version'] == version
rows = [row for row in report['artifacts'] if row['name'].endswith('program-update.zip')]
assert len(rows) == 1
row = rows[0]
assert Path(row['name']).name == row['name'] and row['bytes'] < 2**31
assert assets[row['name']]['digest'] == 'sha256:' + row['sha256']
package = directory / row['name']
print('Downloading the verified remote update through the temporary transfer', flush=True)
assert transfer('task-v102-program.zip', package, row['bytes']) == row['sha256']
assert package.stat().st_size == row['bytes']
protected = ['agents', 'knowledge', 'resources', 'config', 'rules', 'executions', 'tasks']
state_path = root / 'data/local-state.json'
before = json.loads(state_path.read_text(encoding='utf-8-sig'))
hashes = {key: install_updates.canonical(before.get(key)) for key in protected}

def launch_for_verification(path):
    return subprocess.Popen([str(path/'app/LumaFlow.exe'), '--remote-debugging-port=0'], cwd=path/'app', env=install_updates.application_environment()).pid

install_updates.launch_app = launch_for_verification
result = install_updates.run(root, package, report_file, version, config_path)
assert result['status'] == 'PASS'
after = json.loads(state_path.read_text(encoding='utf-8-sig'))
preserved = {key: install_updates.canonical(after.get(key)) == value for key, value in hashes.items()}
assert all(preserved.values())
for _ in range(90):
    laya = install_updates.local_json(config, '/local/laya/status') or {}
    if laya.get('ready'):
        break
    time.sleep(1)
assert laya.get('ready') and laya.get('device') == 'cuda'
result.update(host=socket.gethostname(), preserved=preserved, layaReady=True, messagesSent=0)
post('report-v102-installed.json', json.dumps(result).encode())
if result.get('alreadyUpToDate'):
    post('report-v102-deployment.json', json.dumps(result).encode())
    print(json.dumps(result),flush=True)
    raise SystemExit(0)
verify = directory / 'verify-ui.mjs'
verify.write_text(r'''import fs from 'node:fs/promises';
const root='D:/LumaFlow-Desktop-v0.6',wait=ms=>new Promise(r=>setTimeout(r,ms));
let target;for(let i=0;i<40;i++){try{const port=Number((await fs.readFile(root+'/data/client/chromium/DevToolsActivePort','utf8')).split('\n')[0]);target=(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(t=>t.type==='page'&&t.url.includes('index.html'));if(target)break;}catch{}await wait(500);}
if(!target)throw Error('Remote app unavailable');const ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let next=1;const pending=new Map();ws.onmessage=e=>{const v=JSON.parse(e.data),p=pending.get(v.id);if(p){pending.delete(v.id);clearTimeout(p.timer);v.error?p.reject(Error(v.error.message)):p.resolve(v.result)}};
const call=(method,params={})=>new Promise((resolve,reject)=>{const id=next++,timer=setTimeout(()=>reject(Error('Remote UI timeout')),12000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}))});
const evaluate=async expression=>(await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})).result.value;
try{
 for(let i=0;i<40;i++){if(await evaluate(`Boolean(window.lumaflow&&document.querySelector('.settings-nav'))`))break;await wait(250);}
 await evaluate(`[...document.querySelectorAll('.settings-nav button')].find(b=>b.textContent.trim()==='任务').click()`);await wait(500);
 await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='新建任务').click()`);await wait(300);
 await evaluate(`[...document.querySelectorAll('.lf-task-composer-dialog button')].find(b=>b.textContent.trim()==='每周重复').click()`);await wait(500);
 const info=await evaluate(`(async()=>{const state=await window.lumaflow.getState();return {version:document.querySelector('.lf-brand-version')?.textContent,taskEditor:!!document.querySelector('.lf-task-composer-dialog'),weekdays:document.querySelectorAll('.lf-task-weekdays button').length,hasTime:!!document.querySelector('input[aria-label="每周发送时间"]'),running:state.isRunning,horizontalOverflow:document.documentElement.scrollWidth>innerWidth};})()`);
 if(info.version!==process.argv[2]||!info.taskEditor||info.weekdays!==7||!info.hasTime||info.running||info.horizontalOverflow)throw Error('Remote UI verification failed');
 const picture=await call('Page.captureScreenshot',{format:'png'});await fs.writeFile(process.argv[3],Buffer.from(picture.data,'base64'));console.log(JSON.stringify({status:'PASS',...info,messagesSent:0}));
}finally{ws.close();}
''', encoding='utf8')
picture = directory / 'remote-task-editor.png'
ui = subprocess.run([str(root/'runtime/node.exe'), str(verify), 'V'+version, str(picture)], cwd=root, env=install_updates.application_environment(), capture_output=True, encoding='utf8', errors='replace', timeout=90, creationflags=0x08000000)
if ui.returncode:
    raise RuntimeError('Remote UI verification failed; installed version is preserved')
result['liveUI'] = json.loads(ui.stdout.strip().splitlines()[-1])
post('report-v102-remote-ui.png', picture.read_bytes())
post('report-v102-deployment.json', json.dumps(result).encode())
print(json.dumps(result), flush=True)
