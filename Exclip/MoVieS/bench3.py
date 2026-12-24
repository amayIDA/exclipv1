from compact2_exclip import *
import cv2 as cv
from scipy.spatial.transform import Rotation
k=np.round(cv.getGaussianKernel(5,.85)*65536);k[2]+=65536-k.sum()
print(k.ravel())
for f in Path('out').glob('Ultra-EXCLIP-*/Part-001/*.exclip'):
 z=ZipFile(f);s=json.loads(z.read('scene.json'));native=s['native'];K=native['capture_intrinsics']
 def sz(a):return len(gzip.compress(a.copy().view('B').T.tobytes(),4))
 for i in [5,10]:
  row=native['frames'][i];g,c=records(z,row);pose=native['capture_poses'][i]
  R=Rotation.from_quat(pose['quaternion']).as_matrix(); flip=np.array([1,-1,-1])
  p=((g[:,:12].view('f')*flip-pose['position'])@R)*flip
  idx=pixels(p.astype('f').view('B'),K)
  im=cv.imread(str(f.parent/f'source/{i}.jpg'))[:,:,::-1].copy()
  blur=cv.sepFilter2D(im,cv.CV_64F,k,k)
  pred=np.floor((im.astype(float)*38*65536**2-13*blur)/(25*2**22)+.5).clip(0,255*1024)
  col=(pred/(255*1024)).astype('e').view('H').reshape(-1,3)
  residual=c.copy().view('H')-col[idx]
  x=im.reshape(-1,3).copy();x[:,[0,2]]-=x[:,1:2]
  if i==5:ref=x.copy()
  print(f.stem,i,len(g),'hit',round((residual==0).mean(),3),'res',sz(residual),'image',sz(differences(x)),sz(x-ref),'index',sz(differences(idx)))
