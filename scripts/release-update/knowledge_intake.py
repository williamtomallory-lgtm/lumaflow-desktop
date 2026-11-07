"""Import a verified, encrypted Tianzhao catalog batch into the active WeChat Agent."""
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
import zipfile

DECRYPT = """
const fs = require('node:fs'), crypto = require('node:crypto');
const payload = fs.readFileSync(process.argv[1]);
const cipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(process.env.LUMAFLOW_INTAKE_KEY,'hex'), payload.subarray(0,12));
cipher.setAuthTag(payload.subarray(-16));
const clear = Buffer.concat([cipher.update(payload.subarray(12,-16)), cipher.final()]);
fs.writeFileSync(process.argv[2], clear, {flag:'wx'});
"""

def import_catalog(root, config, directory, key, expected_digest, transfer):
    encrypted = directory / 'catalog-encrypted.zip'
    if transfer('task-catalog-payload.zip', encrypted, 40 * 1024 * 1024) != expected_digest:
        raise ValueError('Catalog transfer checksum mismatch')
    clear = directory / 'catalog-clear.zip'
    try:
        subprocess.run([str(root / 'runtime/node.exe'), '-e', DECRYPT, str(encrypted), str(clear)],
                       env={**os.environ, 'LUMAFLOW_INTAKE_KEY': key, 'GITHUB_TOKEN': '', 'LUMAFLOW_TRANSFER_BASE': ''},
                       check=True, timeout=30, creationflags=0x08000000)
        with zipfile.ZipFile(clear) as archive:
            if sorted(archive.namelist()) != ['catalog.json', 'evidence.pdf'] or any(x.file_size > 29*1024*1024 for x in archive.infolist()):
                raise ValueError('Unexpected catalog bundle contents')
            raw = archive.read('catalog.json')
            pdf = archive.read('evidence.pdf')
    finally:
        encrypted.unlink(missing_ok=True)
        clear.unlink(missing_ok=True)

    catalog = json.loads(raw)
    products = catalog['products']
    if catalog['kind'] != 'lumaflow-website-library-v1' or not products or not catalog.get('evidence_images'):
        raise ValueError('Catalog and original evidence are required')
    models = [product['model'] for product in products]
    if len(set(models)) != len(models):
        raise ValueError('Duplicate models in catalog')
    state = json.loads((root / 'data/local-state.json').read_text(encoding='utf-8-sig'))
    agent = int(state['selectedAgents']['wechat'])
    if not any(entry['id'] == agent for entry in state['agents']):
        raise ValueError('Active WeChat Agent is unavailable')
    token = config['token_file'].read_text(encoding='utf-8-sig').strip()
    origin = 'http://127.0.0.1:18745'
    headers = {'Authorization': 'Bearer ' + token}
    def get(route):
        with urlopen(Request(origin + route, headers=headers), timeout=20) as response:
            return json.load(response)['data']
    def upload(filename, title, content, mime):
        boundary = secrets.token_hex(20)
        fields = {'agent_id': str(agent), 'name': title, 'usage_note': '天昭灯网微信小程序详情。价格以采集时对应的已选规格为准，空字段不推断。'}
        blocks = [f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k,v in fields.items()]
        blocks += [f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\nContent-Type: {mime}\r\n\r\n'.encode(), content, f'\r\n--{boundary}--\r\n'.encode()]
        request = Request(origin + '/client/yijian/knowledge/upload', b''.join(blocks), headers={**headers, 'Content-Type': 'multipart/form-data; boundary=' + boundary}, method='POST')
        with urlopen(request, timeout=65) as response:
            document = json.load(response)['data']['document']
        if document['sha256'] != hashlib.sha256(content).hexdigest() or document['index_status'] != 'ready':
            raise RuntimeError('Imported document checksum or index status mismatch')
        return document

    first,last = products[0]['capture_number'],products[-1]['capture_number']
    suffix = f'{first}-{last}'
    saved = upload('Tianzhao-products-' + suffix + '.json', '天昭灯网商品资料 ' + suffix, raw, 'application/json')
    for product in products:
        matches = get('/local/knowledge?' + urlencode({'agent_id': agent, 'query': product['model']}))['matches']
        if not any(match['id'] == saved['id'] and match.get('product_model') == product['model'] for match in matches):
            raise RuntimeError('A captured product is missing from the Agent search index')
    evidence_state = 'knowledge-library'
    try:
        upload('Tianzhao-detail-evidence-' + suffix + '.pdf', '天昭灯网详情截图 ' + suffix, pdf, 'application/pdf')
    except HTTPError as error:
        if error.code != 415:
            raise
        evidence_dir = root / 'data' / 'knowledge-evidence'
        evidence_dir.mkdir(exist_ok=True)
        evidence_path = evidence_dir / ('Tianzhao-detail-evidence-' + suffix + '.pdf')
        if evidence_path.exists() and evidence_path.read_bytes() != pdf:
            raise ValueError('Existing evidence PDF differs')
        evidence_path.write_bytes(pdf)
        evidence_state = 'original-json-with-png-and-local-pdf'
    return {'status':'PASS','products':len(products),'first':first,'last':last,'images':len(catalog['evidence_images']),
            'agentId':agent,'documentId':saved['id'],'verifiedSearches':len(models),'evidence':evidence_state}
