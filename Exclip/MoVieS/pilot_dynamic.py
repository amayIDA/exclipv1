from pilot_world import *
from scipy.ndimage import gaussian_filter1d
from functools import lru_cache
def depth(i):
    return np.load(f'out/FullFPS-6abcf28234b2/{390+i:06}.npy').astype('f')
@lru_cache(1)
def track():
    # Use a slowly varying image size reference to exclude global depth-scale drift.
    measures=[]
    for i in range(150):
        m=masks(i)[0]
        p=cv.distanceTransform(m.astype('u1'),cv.DIST_L2,5)
        measures.append(np.percentile(p[m],94))
    return np.clip(.79*np.median(measures)/gaussian_filter1d(measures,5),.69,.91)
def actor(i):
    frame=img(i); d=depth(i)
    regions=masks(i)
    anchor=track()[i]; d*=anchor/np.median(d[regions[0]])
    xyz_parts=[]
    for index,m in enumerate(regions):
        if m.sum()<40:continue
        # Smooth within object boundaries, reject depth leaking in from the road.
        center=anchor+[0,.042,.20][index]
        r=[.103,.048,.064][index]
        good=m&(abs(d-center)<2.6*r)
        w=good.astype('f')
        blur=lambda x:cv.GaussianBlur(x,(0,0),4)
        z=center+blur(np.clip(d-center,-r,r)*w)/np.maximum(blur(w),.025)
        # Limit the apparent depth slope at silhouettes to avoid stretching texels into stripes.
        blur2=lambda x: cv.GaussianBlur(x,(0,0),7)
        mw=m.astype('f')
        smooth=blur2((z-center)*mw)/np.maximum(blur2(mw),.001)
        z=center+.77*smooth+.12*(z-center)
        pad=cv.copyMakeBorder(m.astype('u1'),1,1,1,1,cv.BORDER_CONSTANT,value=0)
        distance=cv.distanceTransform(pad,cv.DIST_L2,5)[1:-1,1:-1]
        radius=[.098,.056,.052][index]
        # Round the silhouette into a shallow closed shell; back colors are extrapolated.
        thick=radius*np.sqrt(np.clip(distance*center/F/radius,0,1))
        z=z+.28*(radius-cv.GaussianBlur(thick,(0,0),3))
        dz=np.hypot(*np.gradient(z))
        extra_size=np.minimum(.77,dz*F*.48/anchor)
        if index==2:
            # Continue visible wire rows behind the rider to the center of the rear rack.
            by,bx=np.where(m)
            if len(bx)<100:continue
            mid=int(np.median(np.where(regions[0][300:425])[1]))
            extra=np.zeros_like(m)
            for row in range(by.min(),by.max()+1):
                cols=np.flatnonzero(m[row])
                if not len(cols):continue
                end=cols[0]
                if end<=mid:continue
                ix=np.arange(mid,end)
                # Thin cross bars backed by a denser lower basket.
                use=(ix%11<2)|(row%13<2)|(row<by.min()+5)|(row>by.max()-15)
                ix=ix[use]
                extra[row,ix]=True
                frame[row,ix]=(frame[row,cols].mean(0)*.72).astype('u1')
                z[row,ix]=max(center,z[row,end])+.02
            m=m|extra
        def part(sel,zz,colors,width):
            a,b=np.where(sel)
            Z=zz[sel]
            ray=np.stack([(b-359.5)/F,(a-269.5)/F,np.ones(len(a))],1)
            pts=(Z[:,None]*ray)@R[i].T+T[i]
            return splats(pts,colors[sel],(Z*width/F)[:,None])
        xyz_parts.append(part(m,z,frame,.73+extra_size[m]))
        # Inset back cap using local low-frequency color, and bridge both rims.
        mm=m.astype('f')
        sm=lambda x:cv.GaussianBlur(x,(0,0),7)
        shade=sm(frame.astype('f')*mm[...,None])/np.maximum(sm(mm)[...,None],.001)
        yy,xx=np.indices(m.shape)
        xyz_parts.append(part(m&(yy%2==0)&(xx%2==0),z+1.5*thick,shade*.87,1.56))
        rim=m&(distance<=2.1)
        for j in range(1,10):
            xyz_parts.append(part(rim,z+1.5*thick*j/10,shade*(1-.013*j),1.48))
    return np.concatenate(xyz_parts)
if __name__=='__main__':
    p=Path('temp/actors');p.mkdir(exist_ok=True)
    for i in [0,75,149]+[i for i in range(150) if i not in (0,75,149)]:
        x=actor(i)
        if i%20==0:print(i,track()[i],len(x))
        np.save(p/f'{i:03}.npy',x)

