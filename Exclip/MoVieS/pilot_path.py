import cv2 as cv, numpy as np
from scipy.spatial.transform import Rotation as Rot,Slerp
from scipy.ndimage import gaussian_filter1d
from pathlib import Path
F=590.
def img(i):return cv.imread(f'temp/shot/{i:05}.jpg')
def solve():
    a=np.load('temp/vg.npz')
    mask=np.load('temp/masks.npy').any(1)
    ix=np.linspace(0,149,21).round().astype(int)
    prior=Slerp(ix,Rot.from_matrix(a['C2W'][:,:3,:3]))(np.arange(150)).as_matrix()
    # Align the first view to the visible horizon. World units are camera heights.
    prior=Rot.from_euler('zx',[-10,-15],degrees=True).as_matrix()@prior
    r=prior[0]; Rs=[r]; moves=[]; records=[]
    prev=cv.cvtColor(img(0),cv.COLOR_BGR2GRAY)
    for i in range(1,150):
        cur=cv.cvtColor(img(i),cv.COLOR_BGR2GRAY)
        m=1-cv.dilate(mask[i-1].astype('u1'),np.ones((31,31),'u1'))
        p=cv.goodFeaturesToTrack(prev,700,.0007,7,mask=m)
        q,ok,_=cv.calcOpticalFlowPyrLK(prev,cur,p,None,winSize=(19,19))
        pp,ok2,_=cv.calcOpticalFlowPyrLK(cur,prev,q,None,winSize=(19,19))
        valid=(ok*ok2).ravel().astype(bool)&(np.linalg.norm(pp-p,axis=2).ravel()<1.)
        p=p[valid,0];q=q[valid,0]; prev=cur
        x,y=((p-[360,270])/F).T
        ray=np.stack([x,y,np.ones(len(x))],-1)
        inv=np.maximum((ray@r.T)[:,1],0)
        A=np.zeros((len(x),2,5))
        A[:,0,:3]=np.stack([x*y,-1-x*x,y],1)
        A[:,1,:3]=np.stack([1+y*y,-x*y,-x],1)
        for k in (0,1):A[:,k,3:]=inv[:,None]*(ray[:,k,None]*r[[0,2],2]-r[[0,2],k])
        A*=F
        t=q-p
        w=np.ones(len(x))
        pred=np.r_[Rot.from_matrix(r.T@prior[i]).as_rotvec()*.12,0.,-.055]
        reg=np.diag([80,80,80,22,18])
        for _ in range(6):
            d=np.linalg.lstsq(np.vstack([(w[:,None,None]*A).reshape(-1,5),reg]),np.r_[(t*w[:,None]).ravel(),reg@pred],rcond=None)[0]
            err=np.linalg.norm(A@d-t,axis=1)
            w=1/np.sqrt(1+(err/1.5)**2)
        r=r@Rot.from_rotvec(d[:3]).as_matrix()
        Rs.append(r); moves.append(d[3:]);records.append([len(p),np.median(err),sum(inv>.12)])
    Rs=np.array(Rs)
    delta=Rot.from_matrix(prior@Rs.transpose(0,2,1)).as_rotvec()
    print('rotation drift',np.rad2deg(delta[::30]),'tracks/error/ground',np.median(records,axis=0))
    print('translation percentiles',np.percentile(moves,[5,50,95],axis=0))
    pos=np.zeros((150,3))
    pos[1:,[0,2]]=np.cumsum(gaussian_filter1d(np.array(moves),3,axis=0),0)
    print(pos[::15],Rot.from_matrix(Rs[::15]).as_euler('zxy',degrees=True))
    np.savez('temp/path.npz',R=Rs,T=pos,stats=records)
if __name__=='__main__':solve()

