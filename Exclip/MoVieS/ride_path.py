from ride_extract import *
from functools import lru_cache
from scipy.spatial.transform import Rotation as Rot
from scipy.ndimage import gaussian_filter1d as smooth
from scipy.interpolate import PchipInterpolator
F=590.; N=1460
def depth(i):return np.load(f'out/FullFPS-6abcf28234b2/{i:06}.npy').astype('f')
@lru_cache(6)
def seg(j):
 import time
 f=root/f'mask{j}.npy'
 for t in range(240):
    if f.exists() and f.stat().st_size>=((cuts[cuts.index(j)+1]-j)*3*540*90+128):return np.load(f,mmap_mode='r')
    time.sleep(1)
 raise FileNotFoundError(f)
def labels(i):
 j=max(v for v in cuts if v<=i)
 return np.unpackbits(seg(j)[i-j],axis=-1).astype(bool)
# Approximate skyline roll, elevation and road vanishing direction. Refine
# local angular motion from background tracks between these guide poses.
keys=np.array([
[0,-9,-9,-11],[90,-17,-13,-20],[180,6,-5,-20],[270,-6,-6,-19],[300,-9,-10,-18],
[360,-11,-14,-21],[390,-10,-15,-23],[450,-6,-12,-17],[540,-4,-17,-15],[570,4,-14,-14],
[590,9,-16,-24],[600,9,-24,-44],[615,10,-46,-65],[630,5,-55,-75],[660,5,-47,-68],
[715,10,-53,-63],[780,12,-48,-65],[840,15,-47,-63],[870,12,-49,-65],[891,6,-47,-68],
[900,0,-43,-75],[915,6,-33,-72],[930,3,-23,-60],[945,-6,-10,-49],[960,-8,-5,-37],
[990,6,-5,-30],[1020,0,-4,-36],[1050,1,0,-47],[1080,-3,1,-61],[1100,-12,-4,-51],
[1125,-22,-10,-34],[1140,-24,-7,-29],[1175,-9,0,-13],[1200,-2,-2,1],[1230,-10,3,1],
[1260,-18,10,-3],[1290,-21,16,-4],[1320,-28,13,-7],[1350,-20,11,-11],[1380,-4,6,-10],
[1410,-3,10,-6],[1440,-23,15,-4],[1459,-23,13,-5]])
def rotations(angles):
 return Rot.from_euler('zxy',angles,degrees=True).as_matrix()
def solve():
 prior=rotations(PchipInterpolator(keys[:,0],keys[:,1:],axis=0)(np.arange(N)))
 inc=[];vel=[];stats=[]
 for i in range(N):
    cur=c.cvtColor(frame(i),c.COLOR_BGR2GRAY)
    if i:
        p=c.goodFeaturesToTrack(prev,550,.0006,7,mask=valid)
        if p is None or len(p)<10:p=np.zeros((10,1,2),'f')
        q,ok,_=c.calcOpticalFlowPyrLK(prev,cur,p,None,winSize=(19,19))
        back,ok2,_=c.calcOpticalFlowPyrLK(cur,prev,q,None,winSize=(19,19))
        keep=(ok*ok2).ravel().astype(bool)&(np.linalg.norm(back-p,axis=2).ravel()<1.)
        p=p[keep,0];q=q[keep,0];r=prior[i-1]
        x,y=((p-[360,270])/F).T
        ray=np.stack([x,y,np.ones(len(x))],-1)
        inv=np.maximum((ray@r.T)[:,1],0)
        A=np.zeros((len(x),2,5))
        A[:,0,:3]=np.stack([x*y,-1-x*x,y],1)
        A[:,1,:3]=np.stack([1+y*y,-x*y,-x],1)
        for k in (0,1):A[:,k,3:]=inv[:,None]*(ray[:,k,None]*r[[0,2],2]-r[[0,2],k])
        A*=F
        t=q-p; w=np.ones(len(x))
        pred=np.r_[Rot.from_matrix(r.T@prior[i]).as_rotvec(),0.,-.088]
        reg=np.diag([260,260,260,42,26])
        for _ in range(5):
            d=np.linalg.lstsq(np.vstack([(w[:,None,None]*A).reshape(-1,5),reg]),np.r_[(t*w[:,None]).ravel(),reg@pred],rcond=None)[0]
            err=np.linalg.norm(A@d-t,axis=1)
            w=1/np.sqrt(1+(err/1.5)**2)
        inc.append(d[:3]);vel.append(d[3:]);stats.append([len(x),np.median(err) if len(x) else 99,sum(inv>.12)])
    valid=1-c.dilate(labels(i).any(0).astype('u1'),np.ones((23,23),'u1'))
    prev=cur
    if i%250==0:print(i)
 est=[prior[0]]
 for a in inc:est.append(est[-1]@Rot.from_rotvec(a).as_matrix())
 drift=Rot.from_matrix(prior@np.asarray(est).transpose(0,2,1)).as_rotvec()
 R=Rot.from_rotvec(smooth(drift,9,axis=0,mode='nearest')).as_matrix()@est
 speed=np.clip(-np.array(vel)[:,1],.04,.144)
 dist=np.r_[0,np.cumsum(smooth(speed,12))]
 print('dist',dist[-1],np.median(stats,axis=0))
 # Bicycle stays near the track. Allow height change as the camera is raised.
 traj=np.zeros((N,3));traj[:,2]=dist[N//2]-dist
 traj[:,1]=np.interp(np.arange(N),[0,560,640,880,960,1200,1290,1459],[0,0,-.45,-.45,0,0,.36,.36])
 traj[:,1]=smooth(traj[:,1],10)
 np.savez(root/'solve.npz',R=R,dist=dist,T=traj,stats=stats,velocity=vel)
if __name__=='__main__':solve()
