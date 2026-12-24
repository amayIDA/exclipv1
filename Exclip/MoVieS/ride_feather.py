import ride_stable as stable
from ride_detail import *
from ride_observed import folder as original
from ride_align import geometry
dest=root/'feather'
dest.mkdir(exist_ok=True)
stable.subject.depth=stable.stable_depth
def make(i):
    name=f'{i:04}.gz'
    if (dest/name).exists():return
    # Use only the captured bicycle; do not append the artificial second bike.
    xyz,bgr,size=scene_object(i,soft=True)
    n=len(size)
    # The source pixels immediately outside the silhouette bridge the gap to
    # the 3-pixel background lattice. Keep them in the view-dependent layer.
    mask=np.logical_or.reduce(masks(i)).astype('u1')
    ring=(c.dilate(mask,np.ones((11,11),'u1'))-mask)>0
    y,x=np.nonzero(ring)
    z=anchor[i]*1.47
    p=np.column_stack([(x-359.5)/F,(y-269.5)/F,np.ones(len(x))]).astype('f')*z@R[i].T+T[i]
    a=gzip.decompress(encode(np.vstack((xyz,p)),np.vstack((bgr,frame(i)[ring])),np.r_[size,np.full(len(x),.78*z/F,'f')]))
    b=gzip.decompress(detail(i))
    h=len(a)//2;k=len(b)//2
    blob=gzip.compress(a[:h]+b[:k]+a[h:]+b[k:],compresslevel=2,mtime=0)
    (dest/f'{i:04}.count').write_text(str(n))
    tmp=dest/(name+'.tmp');tmp.write_bytes(blob);tmp.replace(dest/name)
if __name__=='__main__':
    ids=list(map(int,sys.argv[1:])) or list(range(N))
    with ThreadPoolExecutor(7) as pool:
        for j,_ in enumerate(pool.map(make,ids)):
            if j%100==0:print(j)
