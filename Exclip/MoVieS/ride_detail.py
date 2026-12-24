from ride_observed import *
yy,xx=np.mgrid[1:540:3,1:720:3].astype('f')
rays=np.stack([(xx-359.5)/F,(yy-269.5)/F,np.ones_like(xx)],2)
def detail(i):
    f=frame(i)
    mask=np.logical_or.reduce(masks(i)).astype('u1')
    ok=c.dilate(mask,np.ones((3,3),'u1'))[1::3,1::3]==0
    z=depth(i)[1::3,1::3]
    rgb=c.blur(f,(3,3))[1::3,1::3].astype('f')
    # First-order color residual for the splat footprint at the measured camera.
    rgb+=.65*(rgb-c.GaussianBlur(rgb,(0,0),.94))
    rgb=np.clip(rgb,0,255)
    ray=rays@R[i].T
    green=np.clip((rgb[:,:,1]-rgb[:,:,0]-14)/44,0,1)
    plane=(.872-T[i,1]-green*.068)/np.maximum(.003,ray[:,:,1])
    near=(plane<5)&ok
    ratio=np.median(plane[near]/z[near]) if near.any() else 1.
    dist=plane*np.clip((z*ratio/plane)**.22,.86,1.03)
    far=92+np.clip((z-1)*33,-15,35)+np.clip((rgb.mean(2)-154)*2,0,56)
    dist=np.minimum(dist,far)
    p=ray[ok]*dist[ok,None]+T[i]
    return encode(p,rgb[ok],dist[ok]*2.34/F)
def make(i):
    name=f'{i:04}.gz'
    a=gzip.decompress((root/'stable'/name).read_bytes())
    b=gzip.decompress(detail(i))
    n=len(a)//2;k=len(b)//2
    blob=gzip.compress(a[:n]+b[:k]+a[n:]+b[k:],compresslevel=2,mtime=0)
    (folder/name).write_bytes(blob)
    return len(blob)
if __name__=='__main__':
 with ThreadPoolExecutor(7) as pool:
    total=0
    for i,size in enumerate(pool.map(make,range(N))):
        total+=size
        if i%200==0 or i==N-1:print(i,total/(i+1)*N/1e9)
