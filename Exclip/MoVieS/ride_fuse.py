from ride_subject import *
from scipy.ndimage import distance_transform_edt
G=68;W=G*14; H=G*145
start=float(np.ceil(T[0,2])+21)
def fill(acc,key):
    wt=acc[:,:,0]; good=wt>1.e-5
    raw=acc[:,:,1:]/np.maximum(wt[...,None],1e-5)
    dist,rc=distance_transform_edt(~good,return_indices=True)
    filled=raw[tuple(rc)]
    for k in (3,10,30,70):
        soft=c.blur(filled,(k*2+1,)*2)
        filled+=(soft-filled)*np.clip((dist-k*.25)/k,0,1).astype('f')[...,None]
    print(key,'coverage',good.mean())
    np.savez(root/f'{key}.npz',color=filled[:,:,:3].clip(0,255).astype('u1'),height=filled[:,:,3],support=wt)
    c.imwrite(str(root/f'{key}.jpg'),c.resize(filled[:,:,:3],(240,1640) if key=='track' else (920,300)).clip(0,255).astype('u1'))
def fuse():
    ground=np.zeros((H,W,5),'f')
    mountains=np.zeros((560,1900,5),'f')
    yy,xx=np.mgrid[1:540:3,1:720:3].astype('f')
    rays=np.stack([(xx-359.5)/F,(yy-269.5)/F,np.ones_like(xx)],2)
    edges=np.clip(np.minimum.reduce([xx,yy,719-xx,539-yy])/42,.04,1)
    for i in range(0,N,2):
        if i%200==0:print(i)
        f=frame(i); fg=np.logical_or.reduce(masks(i))
        valid=c.dilate(fg.astype('u1'),np.ones((21,21),'u1'))[1::3,1::3]==0
        rgb=c.blur(f,(3,3))[1::3,1::3].astype('f')
        d=depth(i)[1::3,1::3]
        ray=rays@R[i].T
        # Robust depth calibration against open path, where ground is visible.
        plane=(1-T[i,1])/np.maximum(.045,ray[:,:,1])
        proj=ray*plane[...,None]+T[i]
        near=(plane<5)&valid
        road=near&(rgb[:,:,2]>rgb[:,:,1]+10)&(abs(proj[:,:,0])<1.5)
        fit=road if road.sum()>120 else near
        ratio=np.median(plane[fit]/d[fit]) if fit.any() else 1.
        h=np.clip(1-(T[i,1]+ray[:,:,1]*d*ratio),-.14,.52)
        # Reproject depth residuals, retaining road support under noisy depth.
        height=h*.55
        p=ray*((1-T[i,1]-height)/np.maximum(.04,ray[:,:,1]))[...,None]+T[i]
        a=np.rint(p[:,:,0]*G+W/2).astype(int)
        b=np.rint((start-p[:,:,2])*G).astype(int)
        ok=valid&(a>=0)&(a<W)&(b>=0)&(b<H)&(plane<13)&(ray[:,:,1]>.065)
        w=edges[ok]/plane[ok]**1.8
        vals=np.column_stack([w,rgb[ok]*w[:,None],height[ok]*w])
        np.add.at(ground,(b[ok],a[ok]),vals)
        # Terrain observations in azimuth and elevation, retaining relative depth.
        elev=np.arcsin(np.clip(ray[:,:,1]/np.linalg.norm(ray,axis=2),-1,1))
        az=np.arctan2(ray[:,:,0],ray[:,:,2])
        a=np.rint(az*540+1270).astype(int)
        b=np.rint(elev*540+438).astype(int)
        ok=valid&(b>=0)&(b<560)&(a>=0)&(a<1900)
        w=edges[ok]
        relative=d[ok]/max(.01,np.percentile(d[ok],85)) if len(w) else np.zeros(0)
        np.add.at(mountains,(b[ok],a[ok]),np.column_stack([w,rgb[ok]*w[:,None],relative*w]))
    fill(ground,'track');fill(mountains,'ridge')
if __name__=='__main__':fuse()
