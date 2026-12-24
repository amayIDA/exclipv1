import numpy as np,cv2 as c
from pathlib import Path
from PIL import Image
from scipy.spatial.transform import Rotation as Rot,Slerp
from scipy.ndimage import gaussian_filter1d as smooth
root=Path('temp/moto')
N=60;W=1920;H=1080;F=4816.
def frame(i):return c.imread(str(root/f'{i:05}.jpg'))
def mask(i):return np.array(Image.open(root/f'{i:05}.png'))
def solve():
    r=[np.eye(3)]
    k=np.array([[F/2,0,W/4],[0,F/2,H/4],[0,0,1]])
    inv=np.linalg.inv(k)
    for i in range(N):
        g=c.cvtColor(c.resize(frame(i),(W//2,H//2)),c.COLOR_BGR2GRAY)
        if i:
            a=c.goodFeaturesToTrack(prev,1800,.002,6,mask=m).reshape(-1,2)
            b,s,e=c.calcOpticalFlowPyrLK(prev,g,a,None,winSize=(31,31),maxLevel=4)
            ok=(s.ravel()>0)&(e.ravel()<32)
            a=a[ok];b=b[ok]
            aff,sel=c.estimateAffinePartial2D(b,a,ransacReprojThreshold=3)
            if aff is None:raise ValueError(i)
            def vec(x):
                v=c.convertPointsToHomogeneous(x).reshape(-1,3)@inv.T
                return v/np.linalg.norm(v,axis=1,keepdims=True)
            ok=sel.ravel()>0
            o=Rot.align_vectors(vec(a[ok]),vec(b[ok]))[0]
            print(i,ok.sum(),o.as_rotvec().round(4))
            r.append(r[-1]@o.as_matrix())
        prev=g;m=1-c.dilate((c.resize(mask(i),(W//2,H//2),interpolation=c.INTER_NEAREST)>0).astype('u1'),np.ones((23,23),'u1'))
    demo=np.load('resources/DAVIS/motocross-bumps.npz')['C2W']
    delta=Rot.from_matrix(demo[:,:3,:3]@np.array(r)[0:25:2].transpose(0,2,1))
    rot=Slerp(np.arange(0,25,2),delta)(np.minimum(np.arange(N),24)).as_matrix()@r
    t=np.array([np.interp(np.arange(N),np.arange(0,25,2),v) for v in demo[:,:3,3].T]).T
    print(Rot.from_matrix(rot[::5]).as_euler('yxz',degrees=True).round(1))
    np.savez(root/'pose.npz',R=rot,T=t)
if __name__=='__main__':solve()
