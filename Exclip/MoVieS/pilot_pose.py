import cv2, numpy as np, run_video
m=np.load('temp/masks.npy').any(1)
ix=np.linspace(0,149,21).round().astype(int)
images=[]
for i in ix:
 f=cv2.imread(f'temp/shot/{i:05}.jpg')
 f[cv2.dilate(m[i].astype('u1'),np.ones((11,11),'u1'))>0]=[54,94,100]
 images.append(cv2.resize(f,(336,252),interpolation=cv2.INTER_AREA)[:,:,::-1])
run_video.N=len(ix)
run_video.prepare(np.stack(images).transpose(0,3,1,2).astype('f')/255,'temp/vg.npz')
a=np.load('temp/vg.npz')
from scipy.spatial.transform import Rotation as R
print(np.column_stack([ix,a['C2W'][:,:3,3],R.from_matrix(a['C2W'][:,:3,:3]).as_euler('xyz',degrees=True),a['fxfycxcy'][:,0]*720]).round(3))
