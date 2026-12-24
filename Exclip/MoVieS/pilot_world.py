from pilot_path import F,img,cv,np,Path,Rot
from scipy.ndimage import distance_transform_edt
cv.setNumThreads(3)
D=Path('temp')
P=np.load(D/'path.npz')
R=P['R'].astype('f')
T=P['T'].astype('f')
T-=T[75].copy()
M=np.load(D/'masks.npy',mmap_mode='r')
B=np.load(D/'basket.npy',mmap_mode='r')
def masks(i):
    person,cat=M[i]
    basket=B[i].copy()
    basket[:270]=False;basket[445:]=False
    basket[:, :340]=False
    basket[:,475:]=False
    if basket.sum()>16000: basket[:]=0
    return person & ~cat,cat,basket&~(person|cat)
def splats(xyz,col,size):
    n=len(xyz)
    out=np.zeros((n,14),'f')
    out[:,:3]=xyz
    out[:,3:6]=np.broadcast_to(size,(n,3))
    out[:,6]=1
    out[:,10:13]=col[:,::-1]/255.
    out[:,13]=1
    return out
def finish(acc,weight,key):
    good=weight>.0001
    rgb=acc/np.maximum(weight[:,:,None],.0001)
    dist,rc=distance_transform_edt(~good,return_indices=True)
    fill=rgb[tuple(rc)]
    # Smooth unobserved patches, never bleed the foreground into the ground.
    for radius in [2,8,24]:
        soft=cv.blur(fill,(radius*2+1,)*2)
        blend=np.clip((dist-radius*.4)/radius,0,1)[...,None].astype('f')
        fill+=blend*(soft-fill)
    print(key,good.mean())
    cv.imwrite(f'temp/{key}.jpg',np.clip(fill,0,255).astype('u1'))
    np.save(f'temp/{key}_observed.npy',good)
    return fill
def fuse():
    heading=-T[-1]+T[0];heading/=np.linalg.norm(heading)
    side=np.array([heading[2],0,-heading[0]],'f')
    # Orthographic ground texture and distant angular panorama.
    g=96; gw=960; gh=2496
    ground=np.zeros((gh,gw,3),'f');gwgt=np.zeros((gh,gw),'f')
    sky=np.zeros((460,1450,3),'f');swgt=np.zeros(sky.shape[:2],'f')
    yy,xx=np.mgrid[:540,:720].astype('f')
    rays=np.stack([(xx-359.5)/F,(yy-269.5)/F,np.ones_like(xx)],2)
    border=np.clip(np.minimum.reduce([xx,yy,719-xx,539-yy])/40,.01,1)
    for i in range(150):
        frame=img(i)
        mask=cv.dilate(np.logical_or.reduce(masks(i)).astype('u1'),np.ones((23,23),'u1'))>0
        # Exclude small parts attached to the cycle missed by segmentation.
        mask[286:,330:456]=True
        ray=rays@R[i].T
        y=ray[:,:,1]
        good=(~mask)&(y>.09)
        xyz=ray[good]/y[good,None]+T[i]
        a=np.rint((xyz@side+6)*g).astype(int)
        b=np.rint((16-xyz@heading)*g).astype(int)
        ok=(a>=0)&(a<gw)&(b>=0)&(b<gh)
        ix=(b[ok],a[ok])
        w=(border[good]*y[good]**3)[ok]
        np.add.at(gwgt,ix,w)
        np.add.at(ground,ix,frame[good][ok]*w[:,None])
        good=(~mask)&(y<.22)
        x,z=ray[:,:,0][good],ray[:,:,2][good]
        a=np.rint(np.arctan2(x,z)*590+650).astype(int)
        b=np.rint(y[good]/np.hypot(x,z)*590+320).astype(int)
        ok=(a>=0)&(a<1450)&(b>=0)&(b<460)
        ix=(b[ok],a[ok])
        w=border[good][ok]
        np.add.at(swgt,ix,w)
        np.add.at(sky,ix,frame[good][ok]*w[:,None])
    ground=finish(ground,gwgt,'ground')
    sky=finish(sky,swgt,'sky')
    # Preserve the dirt track; blend shadows on low-contrast grass at missing-view boundaries.
    grass=np.clip((ground[:,:,1]-ground[:,:,2]+22)/24,0,1)
    smooth=cv.GaussianBlur(ground,(0,0),5)
    ground+=grass[...,None]*(smooth-ground)*.85
    # Blend missing and observed terrain away from the road with a soft transition.
    unavailable=cv.GaussianBlur((gwgt<.001).astype('f'),(0,0),10)
    ground+=(cv.blur(ground,(37,37))-ground)*unavailable[...,None]*.9
    # Coarse outer terrain; fine road strip follows travel direction.
    r,c=np.indices((gh,gw))
    dense=(c>=g*3.7)&(c<g*6.9)
    sel=dense|((r%3==0)&(c%3==0))
    xyz=(c[sel,None]/g-6)*side+(16-r[sel,None]/g)*heading+[0,1,0]
    size=np.where(dense[sel,None],.74,2.35)/g
    floor=splats(xyz,ground[sel],size*np.array([1,.4,1]))
    # Fade the distant end of the terrain into the panorama.
    floor[:,13]=np.clip(np.minimum.reduce([r[sel]/230,c[sel]/80,(gw-1-c[sel])/80]),.002,1)**2
    # Distant hills and sky, blend into the finite road at the far edge.
    r,c=np.indices(sky.shape[:2])
    ang=(c.ravel()-650)/590
    xyz=120*np.stack([np.sin(ang),(r.ravel()-320)/590,np.cos(ang)],1)
    back=splats(xyz,sky.reshape(-1,3),.167)
    world=np.concatenate([floor,back])
    print('world',world.shape)
    np.save(D/'world.npy',world)
if __name__=='__main__':fuse()
