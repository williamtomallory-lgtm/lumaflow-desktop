import concurrent.futures,zipfile,os,subprocess,io
from pathlib import Path
from PIL import Image
z=zipfile.ZipFile('01-products.zip');out=Path('newocr');out.mkdir(exist_ok=True)
groups={}
for n in z.namelist():
 if n.endswith('.png'):
  groups.setdefault(n.split('/')[1],[]).append(n)
def run(kv):
 c,ns=kv;n=min(ns,key=lambda s:(next((i for i,t in enumerate(['01-选中配置','参数-1.png','商品编码页面']) if t in s),9),len(s),s));data=z.read(n)
 im=Image.open(io.BytesIO(data)).convert('RGB');im.thumbnail((1100,1400));buf=io.BytesIO();im.save(buf,format='PNG')
 r=subprocess.run(['tesseract','stdin','stdout','--tessdata-dir','.','-l','chi_sim','--psm','6'],input=buf.getvalue(),capture_output=True,env={**os.environ,'OMP_THREAD_LIMIT':'1'},timeout=50)
 if r.returncode==0:(out/(c+'.txt')).write_text(n+'\n'+r.stdout.decode())
with concurrent.futures.ThreadPoolExecutor(4) as pool:list(pool.map(run,groups.items()))
