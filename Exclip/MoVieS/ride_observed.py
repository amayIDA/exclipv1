from ride_align import *
from scipy.ndimage import distance_transform_edt
folder=root/'observed'
folder.mkdir(exist_ok=True)
def fill(a):
    ok=a[:,:,0]>1e-8
    val=a[:,:,1:]/np.maximum(a[:,:,:1],1e-9)
    dist,idx=distance_transform_edt(~ok,return_indices=True)
    v=val[tuple(idx)]
    for k in (2,6,25,80):
        v+=(c.blur(v,(2*k+1,)*2)-v)*np.clip(dist/k-.2,0,1).astype('f')[...,None]
    return v
def collect():
    ground=np.zeros((H,W,5),'f')
    far=np.zeros((620,2020,5),'f')
    yy,xx=np.mgrid[1:540:3,1:720:3].astype('f')
    rays=np.stack([(xx-359.5)/F,(yy-269.5)/F,np.ones_like(xx)],2)
    edge=np.clip(np.minimum.reduce([xx,yy,719-xx,539-yy])/48,.01,1)
    for i in range(N):
        if i%200==0:print(i)
        fg=np.logical_or.reduce(masks(i))
        valid=c.dilate(fg.astype('u1'),np.ones((17,17),'u1'))[1::3,1::3]==0
        rgb=c.blur(frame(i),(3,3))[1::3,1::3].astype('f')
        d=depth(i)[1::3,1::3]
        ray=rays@R[i].T
        plane=(1-T[i,1])/np.maximum(.04,ray[:,:,1])
        near=(plane<5)&valid
        ratio=np.median(plane[near]/d[near]) if near.any() else 1.
        green=np.clip((rgb[:,:,1]-rgb[:,:,0]-12)/48,0,1)
        h=np.clip(1-T[i,1]-ray[:,:,1]*d*ratio,-.13,.26)*.29+green*.066
        p=ray*((1-T[i,1]-h)/np.maximum(.04,ray[:,:,1]))[...,None]+T[i]
        a=np.rint(p[:,:,0]*G+W/2).astype(int)
        b=np.rint((start-p[:,:,2])*G).astype(int)
        ok=valid&(a>=0)&(a<W)&(b>=0)&(b<H)&(plane<13)&(ray[:,:,1]>.085)
        w=edge[ok]/plane[ok]**2.2
        np.add.at(ground,(b[ok],a[ok]),np.column_stack([w,rgb[ok]*w[:,None],h[ok]*w]))
        el=np.arcsin(ray[:,:,1]/np.linalg.norm(ray,axis=2))
        az=np.arctan2(ray[:,:,0],ray[:,:,2])
        a=np.rint(az*590+1390).astype(int);b=np.rint(el*590+548).astype(int)
        ok=valid&(b>=0)&(b<620)&(a>=0)&(a<2020)
        # Prefer coherent observations of the distant houses and sunset over averaging across camera drift.
        cost=np.minimum.reduce([abs(i-485)+np.abs(az+.12)*135,abs(i-1050)+np.abs(az+1.1)*135,abs(i-1270)+np.abs(el+.55)*280+55])
        w=edge[ok]**.45*np.exp(-cost[ok]/9)
        np.add.at(far,(b[ok],a[ok]),np.column_stack([w,rgb[ok]*w[:,None],d[ok]*w]))
    for a,name in [(far,'distant'),(ground,'surface')]:
        v=fill(a)
        np.save(folder/(name+'.npy'),v)
        c.imwrite(str(folder/(name+'.jpg')),c.resize(v[:,:,:3],(1010,310) if name=='distant' else (160,1000)).clip(0,255).astype('u1'))
if __name__=='__main__':collect()

