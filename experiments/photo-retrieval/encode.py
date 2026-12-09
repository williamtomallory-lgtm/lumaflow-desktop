from pathlib import Path
import numpy as np, onnxruntime as ort,time
from PIL import Image,ImageOps
out=Path('vectors');out.mkdir(exist_ok=True)
op=ort.SessionOptions();op.intra_op_num_threads=2;s=ort.InferenceSession('vision.onnx',op)
while True:
 files=[p for p in Path('assets').glob('*.jpg') if not (out/(p.stem+'.npy')).exists()]
 for p in files:
  try:
   x=np.asarray(ImageOps.fit(Image.open(p).convert('RGB'),(224,224),method=Image.Resampling.BICUBIC),dtype=np.float32)/255
   x=(x-np.array([.48145466,.4578275,.40821073],'f'))/np.array([.26862954,.26130258,.27577711],'f');v=s.run(None,{'pixel_values':x.transpose(2,0,1)[None]})[0][0];np.save(out/(p.stem+'.npy'),v/np.linalg.norm(v))
  except OSError:continue
 if Path('collection.done').exists() and not files:break
 time.sleep(1)
