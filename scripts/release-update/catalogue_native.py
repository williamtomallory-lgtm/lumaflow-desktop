"""Operate only the authorized visible Tianzhao mini program through a signed queue."""
import base64
import ctypes
from ctypes import wintypes as w
import hashlib
import hmac
import io
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import threading
import time
from urllib.request import Request, urlopen
from zipfile import ZipFile, ZIP_DEFLATED

from PIL import ImageGrab
from PIL import Image
import cv2
import numpy as np

import transfer_deploy


def main():
    if socket.gethostname().upper()!='PC-20240909DGOQ':
        raise RuntimeError('Unexpected capture computer')
    address,key,_=os.environ['LUMAFLOW_TRANSFER_BASE'].split('|')
    secret=bytes.fromhex(key)
    user=ctypes.windll.user32
    user.SetProcessDPIAware()
    user.GetForegroundWindow.restype=w.HWND
    user.WindowFromPoint.argtypes=[w.POINT]
    user.WindowFromPoint.restype=w.HWND
    user.GetAncestor.argtypes=[w.HWND,w.UINT]
    user.GetAncestor.restype=w.HWND
    matches=[]
    @ctypes.WINFUNCTYPE(w.BOOL,w.HWND,w.LPARAM)
    def find(handle,_):
        title=ctypes.create_unicode_buffer(512)
        user.GetWindowTextW(handle,title,512)
        if user.IsWindowVisible(handle) and title.value=='天昭灯网':
            matches.append(handle)
        return True
    user.EnumWindows(find,0)
    if len(matches)!=1:
        raise RuntimeError('Expected the single authorized Tianzhao window')
    target=matches[0]
    user.ShowWindow(target,9)
    user.SetForegroundWindow(target)
    time.sleep(.5)
    evidence=Path(os.environ['LUMAFLOW_UPDATE_CONFIG']).parent/'catalogue-capture-20261108'
    evidence.mkdir(exist_ok=True)
    deadline=time.monotonic()+80*60
    last=''
    stopped=threading.Event()

    def intake():
        try:
            transfer_deploy.listen(address,key)
        except Exception as error:
            print('Batch intake needs review '+type(error).__name__,flush=True)
            stopped.set()
    threading.Thread(target=intake,daemon=True).start()

    def bounds():
        title=ctypes.create_unicode_buffer(512)
        user.GetWindowTextW(target,title,512)
        if title.value!='天昭灯网' or user.GetForegroundWindow()!=target:
            raise RuntimeError('The authorized mini program lost foreground')
        rect=w.RECT()
        user.GetWindowRect(target,ctypes.byref(rect))
        if not 300<=rect.right-rect.left<=1600 or not 500<=rect.bottom-rect.top<=2200:
            raise RuntimeError('Unexpected mini-program bounds')
        return rect

    def point(x,y):
        if not 0<=x<=1 or not 0<=y<=1:
            raise ValueError('Coordinate outside the mini program')
        rect=bounds()
        pos=w.POINT(round(rect.left+x*(rect.right-rect.left)),round(rect.top+y*(rect.bottom-rect.top)))
        if user.GetAncestor(user.WindowFromPoint(pos),2)!=target:
            raise RuntimeError('Mini program is covered')
        user.SetCursorPos(pos.x,pos.y)
        time.sleep(.04)

    def frame():
        rect=bounds()
        return ImageGrab.grab(bbox=(rect.left,rect.top,rect.right,rect.bottom),all_screens=True)

    def normalized(image):
        return image.crop((8,0,image.width-8,image.height)).resize((264,497))

    def header(image):
        return np.asarray(normalized(image).convert('L'))[15:33,103:164].astype(np.float32)

    def difference(first,second):
        return float(np.mean(np.abs(first.astype(np.float32)-second.astype(np.float32))))

    def tap(x,y):
        point(x,y)
        user.mouse_event(2,0,0,0,0)
        time.sleep(.06)
        user.mouse_event(4,0,0,0,0)

    def product(command):
        x,y=command['point']
        if not .1<=x<=.7 or not .19<=y<=.94:
            raise ValueError('Product is outside the verified catalogue rows')
        detail_ref=np.array(command['detail_header'],dtype=np.float32)
        list_ref=np.array(command['list_header'],dtype=np.float32)
        template=np.array(command['recommendation_template'],dtype=np.uint8)
        if detail_ref.shape!=(18,61) or list_ref.shape!=(18,61) or template.shape!=(26,79):
            raise ValueError('Unexpected product reference dimensions')
        minimum_score=float(command.get('recommendation_threshold',.90))
        if not .85<=minimum_score<=1:
            raise ValueError('Unexpected recommendation match threshold')
        if difference(header(frame()),list_ref)>6:
            raise RuntimeError('Product selection requires the verified list')
        tap(x,y)
        shots={}
        def detail():
            previous=None
            for _ in range(35):
                time.sleep(.18)
                image=frame()
                if difference(header(image),detail_ref)<=6:
                    pixels=np.asarray(normalized(image).convert('L'))[40:279,8:249]
                    if pixels.std()>8 and previous is not None and difference(previous,pixels)<2:
                        return image
                    previous=pixels
            raise RuntimeError('Product detail did not finish loading')
        main=detail()
        shots['01-main.png']=main
        gallery=[np.asarray(normalized(main).convert('L'))[40:279,8:249]]
        for index in range(2,16):
            point(.83,.35)
            user.mouse_event(2,0,0,0,0)
            try:
                for i in range(1,13):
                    point(.83+(.19-.83)*i/12,.35)
            finally:
                user.mouse_event(4,0,0,0,0)
            image=detail()
            pixels=np.asarray(normalized(image).convert('L'))[40:279,8:249]
            if any(difference(pixels,old)<3 for old in gallery):
                break
            gallery.append(pixels.copy())
            shots['02-gallery.png' if index==2 else f'gallery-{index:02}.png']=image
        boundary='page-limit'
        previous=None
        stuck=0
        for index in range(min(int(command.get('pages',90)),120)):
            point(.69,.60)
            user.mouse_event(0x800,0,0,-420 if index==0 else -170 if index==1 else -520,0)
            time.sleep(.38)
            image=frame()
            if difference(header(image),detail_ref)>6:
                raise RuntimeError('Product detail was covered')
            pixels=np.asarray(normalized(image).convert('L'))
            if previous is not None and difference(previous,pixels)<1:
                stuck+=1
                if stuck>=5:
                    boundary='stationary'
                    break
            else:
                stuck=0
                shots[f'{index+3:02}-detail.png']=image
                previous=pixels
            matches=[]
            for scale in (.90,1,1.10):
                resized=cv2.resize(template,None,fx=scale,fy=scale)
                scores=cv2.matchTemplate(pixels[34:451,80:185],resized,cv2.TM_CCOEFF_NORMED)
                matches.append(cv2.minMaxLoc(scores)[1])
            if max(matches)>minimum_score:
                boundary='candidate-recommendations'
                break
        identity=command['id']
        for name,image in shots.items():
            image.save(evidence/(identity+'-'+name))
        bundle=io.BytesIO()
        with ZipFile(bundle,'w',ZIP_DEFLATED) as archive:
            for name,image in shots.items():
                buffer=io.BytesIO()
                image.save(buffer,format='PNG')
                archive.writestr(name,buffer.getvalue())
        if len(bundle.getvalue())>40*1024*1024:
            raise ValueError('Product evidence exceeds the transfer frame limit')
        tap(.065,.049)
        for _ in range(30):
            time.sleep(.15)
            if difference(header(frame()),list_ref)<6:
                break
        else:
            raise RuntimeError('Product did not return to the verified list')
        return {'archive':base64.b64encode(bundle.getvalue()).decode(),'boundary':boundary,'images':len(shots)}

    def inspect_source():
        import psutil
        ports=set()
        source_pids=set()
        for process in psutil.process_iter(['pid','name']):
            if (process.info['name'] or '').lower() not in ('wechat.exe','wechatappex.exe','wmpfhost.exe'):
                continue
            source_pids.add(process.pid)
            try:
                arguments=process.cmdline()
            except (psutil.Error,OSError):
                arguments=[]
            for value in re.findall(r'--remote-debugging-port[= ]([0-9]+)',' '.join(arguments)):
                ports.add(int(value))
        try:
            connections=psutil.net_connections(kind='tcp')
        except (psutil.Error,OSError):
            connections=[]
        for connection in connections:
            if connection.pid in source_pids and connection.status=='LISTEN' and connection.laddr.ip in ('127.0.0.1','::1'):
                ports.add(connection.laddr.port)
        available=[]
        for port in sorted(ports):
            try:
                with urlopen(f'http://127.0.0.1:{port}/json/version',timeout=1) as response:
                    version=json.load(response)
                if 'Browser' in version:
                    available.append({'port':port,'browser':version['Browser']})
            except Exception:
                pass
        script=("[Console]::OutputEncoding=[Text.Encoding]::UTF8; "
            "Add-Type -AssemblyName UIAutomationClient; Add-Type -AssemblyName UIAutomationTypes; "
            f"$root=[System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]{target}); "
            "$nodes=$root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition); "
            "$rows=@(foreach($node in $nodes){if($node.Current.Name){[pscustomobject]@{name=$node.Current.Name;type=$node.Current.ControlType.ProgrammaticName}}}); "
            "ConvertTo-Json -InputObject @($rows | Select-Object -First 180) -Compress")
        try:
            process=subprocess.run(['powershell.exe','-NoProfile','-EncodedCommand',
                base64.b64encode(script.encode('utf-16le')).decode()],capture_output=True,
                encoding='utf-8',errors='replace',timeout=15,creationflags=0x08000000)
            accessible=json.loads(process.stdout.lstrip('\ufeff')) if process.returncode==0 else []
        except (OSError,subprocess.SubprocessError,json.JSONDecodeError):
            accessible=[]
        health={'state':'unavailable'}
        try:
            config=transfer_deploy.install_updates.read_config(Path(os.environ['LUMAFLOW_UPDATE_CONFIG']))
            token=config['token_file'].read_text(encoding='utf-8-sig').strip()
            headers={'Authorization':'Bearer '+token}
            with urlopen(Request('http://127.0.0.1:18745/local/health',headers=headers),timeout=3) as response:
                value=json.load(response)['data']
            health={'state':'available','product':value.get('product'),'version':value.get('version')}
        except Exception:
            pass
        return {'devtools':available,'accessible':accessible,'knowledge_service':health}

    while time.monotonic()<deadline and not stopped.is_set():
        try:
            with urlopen(address+'/task-ui.json',timeout=10) as response:
                signed=json.loads(response.read(128*1024))
        except Exception:
            time.sleep(.3)
            continue
        body=signed.get('body','')
        mac=hmac.new(secret,('catalog-ui:'+body).encode(),hashlib.sha256).hexdigest()
        if not hmac.compare_digest(mac,signed.get('mac','')):
            raise RuntimeError('Capture command signature differs')
        command=json.loads(body)
        identity=command.get('id','')
        if identity==last or not identity:
            time.sleep(.12)
            continue
        if abs(time.time()-command.get('timestamp',0))>75:
            last=identity
            continue
        result={'id':identity,'host':socket.gethostname()}
        try:
            op=command['op']
            if op=='stop':
                break
            bounds()
            if op=='product':
                result.update(product(command),status='PASS')
            elif op=='inspect-source':
                try:
                    result.update(inspect_source())
                except Exception as error:
                    result['inspection_error']=type(error).__name__
            elif op=='click':
                x,y=command['point']
                if x>.72 or y>.90:
                    raise ValueError('Click is outside the detail and navigation controls')
                point(x,y)
                user.mouse_event(2,0,0,0,0)
                time.sleep(.06)
                user.mouse_event(4,0,0,0,0)
            elif op=='scroll':
                amount=int(command['amount'])
                if not -1850<=amount<=1850:
                    raise ValueError('Scroll limit exceeded')
                point(.69,.60)
                user.mouse_event(0x800,0,0,amount,0)
            elif op=='drag':
                x,y,end=command['point']
                if not .15<=y<=.5:
                    raise ValueError('Drag is outside the product gallery')
                point(x,y)
                user.mouse_event(2,0,0,0,0)
                try:
                    for i in range(1,13):
                        point(x+(end-x)*i/12,y)
                finally:
                    user.mouse_event(4,0,0,0,0)
            elif op!='capture':
                raise ValueError('Unknown capture operation')
            if op!='product':
                time.sleep(.28 if op!='capture' else .03)
                rect=bounds()
                image=frame()
                # Keep full-resolution source images on the collection computer.
                name=identity+'.png'
                image.save(evidence/name)
                image.thumbnail((528,994))
                buffer=io.BytesIO()
                image.save(buffer,format='PNG')
                result.update(status='PASS',image=base64.b64encode(buffer.getvalue()).decode(),
                              bounds=[rect.left,rect.top,rect.right,rect.bottom])
        except Exception as error:
            result.update(status='review',error=str(error))
        raw=json.dumps(result,separators=(',',':')).encode()
        digest=hmac.new(secret,raw,hashlib.sha256).hexdigest()
        signed=json.dumps({'body':base64.b64encode(raw).decode(),'mac':digest}).encode()
        with urlopen(Request(address+'/report-ui.json',signed,method='POST'),timeout=15):
            pass
        last=identity
        if result['status']!='PASS':
            raise RuntimeError(result['error'])


if __name__=='__main__':
    main()
