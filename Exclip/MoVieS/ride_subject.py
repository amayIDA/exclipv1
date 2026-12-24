from ride_path import *
from concurrent.futures import ThreadPoolExecutor
import gzip,sys
c.setNumThreads(1)
sol=np.load(root/'solve.npz')
R=sol['R'].astype('f')
T=sol['T'].astype('f')
measure=np.load(root/'measures.npy')
anchor=np.clip(.80*np.sqrt(88/smooth(measure[:,2],7)),.66,.95).astype('f')
anchor+=np.interp(np.arange(N),[0,580,620,890,940,1240,1300,1459],[0,0,.23,.23,0,0,.11,.11])
# Use filtered foreground centroids to position the camera relative to the road.
centers=smooth(measure[:,:2],6,axis=0)
centers[:,1]=np.clip(centers[:,1],230,380)
rays=np.column_stack([(centers-[360,270])/F,np.ones(N)])
aim=(R@rays[...,None]).squeeze(-1)*anchor[:,None]
T[:,0]=-aim[:,0]
T[:,2]-=aim[:,2]
T[:,1]+=np.interp(np.arange(N),[0,620,890,960,1150,1260,1459],[0,0,0,0,0,.10,.10])
def masks(i):
    person,cat,bike=labels(i)
    person=c.morphologyEx(person.astype('u1'),c.MORPH_CLOSE,np.ones((5,5),'u1'))>0
    if 1220<=i<1290:
        f=frame(i)
        handle=(f[:,:300].max(2)<78)&(np.arange(540)[:,None]>285)
        bike[:,:300]|=handle
    return person&~cat,cat,bike&~person&~cat
def scene_object(i,soft=False):
    f=frame(i);d=depth(i)
    region=masks(i)
    base=anchor[i]
    d*=base/np.median(d[region[0]])
    pieces=[]
    for j,m in enumerate(region):
        if m.sum()<50:continue
        x0,y0,w,h=c.boundingRect(m.astype('u1'))
        if min(w,h)<2:continue
        crop=np.s_[y0:y0+h,x0:x0+w]
        m=m[crop];rgb=f[crop];z=d[crop];mw=m.astype('f')
        radius=[.115,.069,.042][j]
        delta=[.155,.077,.26][j]
        ctr=base+[0,.049,.08][j]
        if j==2:ctr=np.clip(np.median(z[m]),base-.22,base+.28)
        allowed=(np.abs(z-ctr)<delta*2.6)&m
        blur=lambda a:c.GaussianBlur(a,(0,0),4)
        z=blur(np.clip(z-ctr,-delta,delta)*allowed)/np.maximum(blur(allowed.astype('f')),.02)
        z=ctr+.84*blur(z*mw)/np.maximum(blur(mw),.01)+.10*z
        dist=c.distanceTransform(c.copyMakeBorder(m.astype('u1'),1,1,1,1,c.BORDER_CONSTANT),c.DIST_L2,5)[1:-1,1:-1]
        thick=radius*np.sqrt(np.clip(dist*base/(F*radius),0,1))
        z+=.32*(radius-blur(thick))
        grow=np.minimum(.82,np.hypot(*np.gradient(z))*.48*F/base)
        def add(sel,zz,col,size):
            a,b=np.nonzero(sel);Z=zz[a,b]
            pts=np.empty((len(Z),3),'f');pts[:,0]=(b+x0-359.5)*Z/F;pts[:,1]=(a+y0-269.5)*Z/F;pts[:,2]=Z
            world=pts@R[i].T+T[i]
            pieces.append((world,col[a,b],Z*size/F))
        if soft:
            # Preserve the source antialiasing and taper splats near the silhouette.
            edge=np.clip((dist-1)/4,0,1)
            add(m,z,rgb,(.65+.10*edge+grow*edge)[m])
            # Recess the back and side behind the front face. Eight oversized,
            # dark layers projected to the same pixels made a heavy outline.
            sel=np.zeros_like(m);sel[::2,::2]=dist[::2,::2]>3
            shade=c.GaussianBlur(rgb,(5,5),1)
            add(sel,z+thick*1.55,shade,1.24)
            rim=(dist>2)&(dist<=3.15)
            for k in range(1,7):
                add(rim,z+thick*(1.55*k/7),rgb,.81)
            continue
        add(m,z,rgb,.75+grow[m])
        # Rounded back cap and a band of side splats complete each silhouette.
        shade=np.clip(blur(rgb.astype('f')*mw[...,None])*.89/np.maximum(blur(mw)[...,None],.01),0,255).astype('u1')
        sel=np.zeros_like(m);sel[::2,::2]=m[::2,::2]
        add(sel,z+thick*1.55,shade,1.65)
        rim=m&(dist<=1.05)
        for k in range(1,9):
            add(rim,z+thick*(1.55*k/9),shade,1.98)
    # Estimate a woven continuation and rail where the rider hides the near end.
    if not soft and (i<600 or 920<=i<1120):
        sy,sx=np.where(region[2]&(np.arange(720)[None,:]>centers[i,0]+45))
        if len(sx)>240:
            top,bottom=int(np.percentile(sy,4)),int(np.percentile(sy,94))
            left=int(centers[i,0])
            outer=int(np.percentile(sx,75))
            if 15<bottom-top<210 and 25<outer-left<265:
                Y,X=np.mgrid[top:bottom,left:outer]
                sel=((X-left)%13<2)|((Y-top)%12<2)|(Y<top+4)|(Y>bottom-6)
                Y,X=Y[sel],X[sel]
                z0=np.clip(np.median(d[sy,sx]),base+.08,base+.24)
                zz=z0+.05*(outer-X)/(outer-left)
                pts=np.column_stack([(X-359.5)*zz/F,(Y-269.5)*zz/F,zz])
                col=np.broadcast_to(np.median(f[sy,sx],axis=0)*.66,pts.shape)
                pieces.append((pts@R[i].T+T[i],col,zz*1.25/F))
    return tuple(np.concatenate(v) for v in zip(*pieces))
def encode(xyz,bgr,scale,opacity=1):
    # Spark extended data layout. Keep center precision on the long world path.
    n=len(xyz);a=np.zeros((n,4),'<f4');b=np.empty((n,8),'<f2')
    a[:,:3]=np.rint(xyz*4096)/4096
    a.view('<f2')[:,6]=opacity
    b[:,:3]=bgr[:,::-1]/255.
    s=np.maximum(scale,1e-6)
    logs=np.rint(np.log(s)*24)/24
    b[:,3:6]=logs[:,None] if logs.ndim==1 else logs
    b.view('<u4')[:,3]=525311
    if not np.isfinite(a[:,:3]).all() or not np.isfinite(b[:,:6]).all():raise ValueError('invalid frame')
    return gzip.compress(a.tobytes()+b.tobytes(),compresslevel=2,mtime=0)
dst=root/'subjects';dst.mkdir(exist_ok=True)
def save(i):
    file=dst/f'{i:04}.gz'
    if file.exists():return file.stat().st_size
    values=scene_object(i)
    blob=encode(*values)
    temp=file.with_suffix('.tmp');temp.write_bytes(blob);temp.replace(file)
    return len(blob)
if __name__=='__main__':
    jobs=list(map(int,sys.argv[1:])) or list(range(N))
    with ThreadPoolExecutor(6) as pool:
        size=0
        for j,n in enumerate(pool.map(save,jobs)):
            size+=n
            if len(jobs)<30 or j%100==0 or j==len(jobs)-1:print(jobs[j],round(n/1e6,2),'MB; projected GB',round(size/(j+1)*N/1e9,2))

