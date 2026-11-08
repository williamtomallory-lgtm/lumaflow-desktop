"""Read only the capabilities needed for the user's remote mini-program capture."""
import ctypes
from ctypes import wintypes as w
import importlib.util
import json
import os
import socket

if socket.gethostname().upper()!='PC-20240909DGOQ':
    raise RuntimeError('Unexpected collection computer')
u=ctypes.windll.user32
u.SetProcessDPIAware()
names=[]
@ctypes.WINFUNCTYPE(w.BOOL,w.HWND,w.LPARAM)
def inspect(handle,_):
    name=ctypes.create_unicode_buffer(256)
    u.GetWindowTextW(handle,name,256)
    if u.IsWindowVisible(handle) and any(term in name.value for term in ('天昭','微信','WeChat','LumaFlow')):
        rect=w.RECT()
        u.GetWindowRect(handle,ctypes.byref(rect))
        names.append({'title':name.value,'bounds':[rect.left,rect.top,rect.right,rect.bottom]})
    return True
u.EnumWindows(inspect,0)
pid=ctypes.windll.kernel32.GetCurrentProcessId()
session=w.DWORD()
ctypes.windll.kernel32.ProcessIdToSessionId(pid,ctypes.byref(session))
print(json.dumps({'host':socket.gethostname(),'session':session.value,'windows':names,
    'modules':{name:importlib.util.find_spec(name) is not None for name in
               ('PIL','numpy','cv2','paddleocr','rapidocr_onnxruntime','pywinauto','cryptography')}},ensure_ascii=True))
