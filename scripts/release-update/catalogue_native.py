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
import socket
import threading
import time
from urllib.request import Request, urlopen

from PIL import ImageGrab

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

    while time.monotonic()<deadline and not stopped.is_set():
        try:
            with urlopen(address+'/task-ui.json',timeout=10) as response:
                signed=json.loads(response.read(8192))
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
        result={'id':identity,'host':socket.gethostname()}
        try:
            if abs(time.time()-command['timestamp'])>75:
                raise ValueError('Capture command expired')
            op=command['op']
            if op=='stop':
                break
            bounds()
            if op=='click':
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
            time.sleep(.28 if op!='capture' else .03)
            rect=bounds()
            image=ImageGrab.grab(bbox=(rect.left,rect.top,rect.right,rect.bottom),all_screens=True)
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
