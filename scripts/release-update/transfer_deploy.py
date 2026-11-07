"""Receive one encrypted catalog batch on the authorized LumaFlow computer."""
import hashlib
import hmac
import io
import json
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess
import time
from tempfile import TemporaryDirectory
from urllib.parse import urlencode, urlsplit
from urllib.error import URLError
from urllib.request import Request, urlopen
from zipfile import ZipFile

import install_updates
from knowledge_intake import DECRYPT


def run_batch(address, key, digest, expected=None):
    config = install_updates.read_config(Path(os.environ['LUMAFLOW_UPDATE_CONFIG']))
    root = config['root']
    token = config['token_file'].read_text(encoding='utf-8-sig').strip()
    origin = 'http://127.0.0.1:18745'
    auth = {'Authorization': 'Bearer ' + token}

    def request(route, body=None, extra=None):
        with urlopen(Request(origin + route, data=body, headers={**auth, **(extra or {})}), timeout=60) as response:
            return json.load(response)['data']

    health = request('/local/health')
    if health['product'] != 'LumaFlow':
        raise RuntimeError('Local knowledge service is unavailable')
    state = json.loads((root/'data/local-state.json').read_text(encoding='utf-8-sig'))
    agent = int(state['selectedAgents']['wechat'])
    if not any(a['id']==agent for a in state['agents']):
        raise ValueError('Active WeChat Agent is unavailable')

    with TemporaryDirectory(prefix='tianzhao-intake-', dir=os.environ['RUNNER_TEMP']) as work:
        incoming, clear = Path(work)/'encrypted', Path(work)/'catalog.zip'
        with urlopen(address + '/task-catalog-payload.zip', timeout=90) as response, incoming.open('wb') as target:
            size = 0
            while block := response.read(256*1024):
                size += len(block)
                if size > 500*1024*1024:
                    raise ValueError('Catalog bundle exceeds the transfer limit')
                target.write(block)
        with incoming.open('rb') as stream:
            if hashlib.file_digest(stream, 'sha256').hexdigest() != digest:
                raise ValueError('Catalog checksum mismatch')
        subprocess.run([str(root/'runtime/node.exe'),'-e',DECRYPT,str(incoming),str(clear)],
                       env={**install_updates.application_environment(),'LUMAFLOW_INTAKE_KEY':key,
                            'LUMAFLOW_TRANSFER_BASE':''},check=True,timeout=120,creationflags=0x08000000)
        with ZipFile(clear) as bundle:
            names=bundle.namelist()
            parts=sorted(name for name in names if re.fullmatch(r'evidence(?:-[0-9]{2})?\.zip',name))
            if sorted(names) != ['catalog.json',*parts] or not parts or len(parts)>8:
                raise ValueError('Unexpected catalog archive')
            if any(bundle.getinfo(name).file_size>100*1024*1024 for name in parts):
                raise ValueError('Evidence archive part exceeds 100 MB')
            raw=bundle.read('catalog.json')
            image_archives={name:bundle.read(name) for name in parts}

    catalog = json.loads(raw)
    batch = catalog['batch']
    products = catalog['products']
    if catalog['kind'] != 'lumaflow-website-library-v1' or not re.fullmatch(r'[0-9]+-[0-9]+',batch) or not products:
        raise ValueError('Invalid catalog schema')
    if expected is not None and (batch!=expected or len(products)!=50):
        raise ValueError('A running catalog batch must contain exactly 50 products')
    models = {p['model'].upper() for p in products}
    codes = {p['product_code'].lower() for p in products}
    if len(models)!=len(products) or len(codes)!=len(products) or '' in models or '' in codes:
        raise ValueError('Each product must have a distinct verified model and product code')
    evidence_names = [name for p in products for name in p['evidence']]
    archive_paths={}
    for part,images in image_archives.items():
        with ZipFile(io.BytesIO(images)) as archive:
            if archive.testzip():
                raise ValueError('Evidence archive failed its checksum')
            for name in archive.namelist():
                if name in archive_paths:
                    raise ValueError('Duplicate evidence path')
                archive_paths[name]=part
    if len(evidence_names)!=len(set(evidence_names)) or sorted(archive_paths)!=sorted(evidence_names):
        raise ValueError('Evidence files do not match the catalog')
    filename = 'Tianzhao-products-' + batch + '.json'
    for entry in state['knowledge']:
        if entry['agent_id']!=agent or entry['file_name']==filename:
            continue
        for chunk in entry.get('chunks', []):
            if chunk.get('product_model','').upper() in models or chunk.get('product_code','').lower() in codes:
                raise ValueError('A batch product is already indexed under another source')

    def upload(route, filename, title, content, mime, fields):
        boundary=secrets.token_hex(20)
        fields={**fields,'agent_id':str(agent),'name':title}
        pieces=[f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k,v in fields.items()]
        pieces += [f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\nContent-Type: {mime}\r\n\r\n'.encode(),
                   content, f'\r\n--{boundary}--\r\n'.encode()]
        return request('/client/yijian/'+route,b''.join(pieces),{'Content-Type':'multipart/form-data; boundary='+boundary})

    attachments={}
    resources=[]
    for part,images in image_archives.items():
        picture_sha=hashlib.sha256(images).hexdigest()
        attachment=part.replace('evidence','Tianzhao-evidence-'+batch,1)
        resource=next((item for item in state['resources'] if item['agent_id']==agent and item.get('sha256')==picture_sha), None)
        if resource is None:
            resource=upload('resources/upload',attachment,'天昭灯网详情截图 '+batch,images,'application/zip',
                            {'kind':'file','content_description':'商品原始详情和规格截图','usage_scenario':'仅供商品信息核查','restrictions':'只在本机查阅'})['resource']
        if resource['sha256']!=picture_sha:
            raise RuntimeError('Evidence checksum mismatch after upload')
        attachments[part]=resource['file_name']
        resources.append(resource['id'])
    for product in products:
        files=sorted({attachments[archive_paths[name]] for name in product['evidence']})
        product['evidence_archive']=files[0] if len(files)==1 else files
    raw=json.dumps(catalog,ensure_ascii=False,separators=(',',':')).encode()
    saved=upload('knowledge/upload',filename,'天昭灯网商品资料 '+batch,raw,'application/json',
                 {'usage_note':'小程序详情页。显示价格与已选规格对应。原始截图可在 Agent 资料中按压缩包文件名查阅。'})['document']
    if saved['sha256']!=hashlib.sha256(raw).hexdigest() or saved['index_status']!='ready':
        raise RuntimeError('Knowledge upload is not indexed')
    for product in products:
        matches=request('/local/knowledge?'+urlencode({'agent_id':agent,'query':product['model']}))['matches']
        if not any(m['id']==saved['id'] and m.get('product_model')==product['model'] and m.get('product_code')==product['product_code'] for m in matches):
            raise RuntimeError('A batch product failed its lookup check')
    total=request('/local/knowledge?'+urlencode({'agent_id':agent}))['summary']['products']
    result={'status':'PASS','host':socket.gethostname(),'batch':batch,'products':len(products),'images':len(evidence_names),
            'verifiedSearches':len(products),'documentId':saved['id'],'resourceIds':resources,'total':total}
    with urlopen(Request(address+'/report-catalog-intake.json',json.dumps(result).encode(),method='POST'),timeout=30):
        pass
    print(json.dumps(result),flush=True)


def listen(address,key):
    deadline=time.monotonic()+85*60
    last=''
    while time.monotonic()<deadline:
        try:
            with urlopen(address+'/task-ready.json',timeout=12) as response:
                message=json.loads(response.read(8192))
        except (URLError,TimeoutError):
            time.sleep(10)
            continue
        body=message.get('body','')
        mac=hmac.new(bytes.fromhex(key),('catalog-manifest:'+body).encode(),hashlib.sha256).hexdigest()
        if hmac.compare_digest(mac,message.get('mac','')):
            event=json.loads(body)
            if event.get('status')=='stop':
                return
            batch,digest=event.get('batch',''),event.get('sha256','')
            if re.fullmatch(r'[0-9]+-[0-9]+',batch) and re.fullmatch(r'[a-f0-9]{64}',digest) and batch!=last:
                run_batch(address,key,digest,batch)
                last=batch
        time.sleep(5)


def main():
    if socket.gethostname().upper()!='PC-20240909DGOQ':
        raise RuntimeError('Wrong catalog import computer')
    address,key,digest=os.environ['LUMAFLOW_TRANSFER_BASE'].split('|')
    url=urlsplit(address)
    if url.scheme!='https' or not url.hostname.endswith('.trycloudflare.com') or url.query or url.fragment or url.username:
        raise ValueError('Invalid transfer address')
    if not all(re.fullmatch(r'[a-f0-9]{64}',field) for field in (key,digest)) or not re.fullmatch(r'/[a-f0-9]{64}',url.path):
        raise ValueError('Invalid transfer credentials')
    if digest=='0'*64:
        listen(address,key)
    else:
        run_batch(address,key,digest)


if __name__ == '__main__':
    main()
