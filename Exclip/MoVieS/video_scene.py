"""Multi-view scene, local splats and camera bookmarks for one continuous shot."""
from video_infer import *
from scipy.ndimage import distance_transform_edt,map_coordinates
import gzip
from functools import lru_cache

def encode(p,col,s,axes=None):
    n=len(s)
    if not 0<n<=2000000 or not np.isfinite(p).all() or not np.isfinite(s).all():raise ValueError('Invalid splat layer')
    a=np.zeros((n,4),'<f4');b=np.empty((n,8),'<f2')
    a[:,:3]=np.round(p*16384)/16384;a.view('<f2')[:,6]=1
    b[:,:3]=col[:,::-1].clip(0,255)/255.
    b[:,3:6]=(np.round(np.log(np.maximum(s,1e-6))*48)/48)[:,None];b.view('<u4')[:,3]=525311
    if axes is not None:
        stretch,rotation=axes
        length=len(stretch)
        b[:length,3]=np.log(np.maximum(s[:length]*stretch,1e-6))
        b.view('<u4')[:length,3]=rotation
    return gzip.compress(a.tobytes()+b.tobytes(),compresslevel=2,mtime=0)

def angles(q):
    return np.arctan2(q[...,0],q[...,2]),np.arctan2(q[...,1],np.hypot(q[...,0],q[...,2]))

def dirs(u,v):
    return np.stack([np.sin(u)*np.cos(v),np.sin(v),np.cos(u)*np.cos(v)],-1)

def smoothstep(t):
    x=np.clip(t,0,1);return x*x*(3-2*x)

class Shot:
    def __init__(self,j,lo,hi):
        self.j=j;self.lo=lo;self.hi=hi
        self.w,self.h=j.w,j.h
        with np.load(j.cache/'camera.npz') as a:
            self.F=float(a['F']);p=a['P'][lo:hi]
        self.R=p[:,:3,:3].astype('f')
        pos=p[:,:3,3];pos=pos-np.median(pos,axis=0)
        self.T=(pos*min(5,1.65/max(np.max(np.linalg.norm(pos,axis=1)),.001))).astype('f')
        self.unit=5.
        self.sample=lru_cache(9)(self.raw)
        self.build_masks()
        self.landscape()

    def raw(self,i):
        d=np.load(self.j.cache/f'hq{i}.npy')
        size=d.shape[::-1]
        gray=c.resize(c.cvtColor(self.j.rgb(i),c.COLOR_BGR2GRAY),size,interpolation=c.INTER_AREA)
        m=c.resize(self.j.mask(i),size,interpolation=c.INTER_NEAREST)
        return d,gray,m

    def build_masks(self):
        # Warp both neighbours into the current image, rejecting occlusions and cuts.
        flow=c.DISOpticalFlow_create(c.DISOPTICAL_FLOW_PRESET_FAST)
        center=[];self.fallback=[]
        for i in range(self.lo,self.hi):
            d,g,m=self.sample(i)
            xy=np.indices(g.shape,dtype='f')[::-1].transpose(1,2,0)
            total=d.copy();weight=np.ones_like(d);votes=[]
            for k in (i-1,i+1):
                if k<self.lo or k>=self.hi:continue
                prev,b,label=self.sample(k)
                uv=xy+flow.calc(g,b,None)
                def warp(f,mode=1):return c.remap(f,uv,None,mode)
                z=warp(prev);l=warp(label,0)
                err=c.absdiff(g,warp(b))
                votes.append(np.where(err<38,l,0))
                wt=(l==m)*.9*np.clip(1-err/52,0,1)*np.clip(1-np.abs(z-d)/.21,0,1)
                total+=wt*z;weight+=wt
            if len(votes)==2:
                m=np.where((votes[0]==votes[1])&(votes[0]>0)&(m==0),votes[0],m)
            z=total/weight
            # Unknown objects can still contribute dense near surfaces from depth.
            if not .001<=(m>0).mean()<=.96:
                self.fallback.append(i)
                m=(z<min(.89,np.percentile(z,28))).astype('u1')*100
            elif np.median(z[m>0])<.77:
                # Keep attached near objects, even when the detector missed
                # an accessory that moves with the main subject.
                front=(z<.86).astype('u1')
                _,ids,stats,_=c.connectedComponentsWithStats(front)
                hits=np.bincount(ids[m>0],minlength=len(stats))
                keep=(hits>=.14*stats[:,4])&(stats[:,4]<.80*m.size)
                keep[0]=False
                m[(m==0)&keep[ids]]=101
            m=c.morphologyEx(m,c.MORPH_CLOSE,np.ones((3,3),'u1'))
            np.savez(self.j.cache/f's{i}.npz',z=z,m=m)
            yy,xx=np.where(m>0)
            if len(xx):
                center.append([np.median(xx)/m.shape[1],np.median(yy)/m.shape[0],np.median(z[yy,xx])])
            else:center.append([.5,.5,1.])
        self.center=gaussian_filter1d(np.array(center),1.15,axis=0,mode='nearest')
        self.sample.cache_clear()

    def rays(self,x,y):
        return np.stack([(x+.5-self.w/2)/self.F,(y+.5-self.h/2)/self.F,np.ones_like(x)],-1).astype('f')
    def grid(self,q):
        u,v=angles(q)
        return ((u-self.mid+np.pi)%(2*np.pi)-np.pi+self.mid-self.left)*self.scale,(v-self.top)*self.scale
    def landscape(self):
        # The atlas adapts to the lens, pan, tilt and aspect ratio of this shot.
        y,x=np.mgrid[0:self.h:complex(0,12),0:self.w:complex(0,12)].astype('f')
        q=self.rays(x,y).reshape(-1,3)
        u,v=angles(q@self.R.transpose(0,2,1))
        self.mid=float(np.angle(np.exp(1j*u).mean()))
        u=(u-self.mid+np.pi)%(2*np.pi)-np.pi+self.mid
        pad=.17
        self.left=max(self.mid-np.pi,u.min()-pad);right=min(self.mid+np.pi,u.max()+pad)
        self.top=max(-np.pi/2,v.min()-pad);bottom=min(np.pi/2,v.max()+pad)
        self.scale=min(3600,np.sqrt(1450000/((right-self.left)*(bottom-self.top))))
        h,w=[int(np.ceil(k*self.scale))+1 for k in (bottom-self.top,right-self.left)]
        acc=np.zeros((h,w,5),'f')
        # Fuse only static samples, weighted toward the sharp interior of each frame.
        best=np.zeros((h,w),'f')
        detail=np.zeros((h,w,3),'f')
        for k,r in enumerate(self.R):
            i=self.lo+k
            with np.load(self.j.cache/f's{i}.npz') as a:
                m,z=a['m'],a['z']
            size=(min(self.w,m.shape[1]*2),min(self.h,m.shape[0]*2))
            rgb=c.resize(self.j.rgb(i),size,interpolation=c.INTER_AREA)
            if k==0:
                y,x=np.indices(rgb.shape[:2],dtype='f')
                edge=np.clip(np.minimum.reduce([x,y,size[0]-x,size[1]-y])/45,.03,1)
                rays=self.rays((x+.5)*self.w/size[0]-.5,(y+.5)*self.h/size[1]-.5)
            dist=c.resize(z,size).clip(.34,3.5)*self.unit+2.
            q=(rays@r.T)*dist[...,None]+self.T[k]
            a,b=[np.rint(coord).astype(int) for coord in self.grid(q)]
            visible=c.dilate(m,np.ones((7,7),'u1'))==0
            if not visible.any():visible=m==0
            ok=c.resize(visible.astype('u1'),size,interpolation=0).astype(bool)&(a>=0)&(a<w)&(b>=0)&(b<h)
            wt=edge[ok]
            # Retain a coherent observation for high frequencies instead of
            # averaging misregistered texture across the whole camera path.
            score=edge*(1+.25*np.minimum(1,np.abs(c.Laplacian(c.cvtColor(rgb,c.COLOR_BGR2GRAY),c.CV_32F))/30))
            np.maximum.at(best,(b[ok],a[ok]),score[ok])
            winner=ok&(score==best[b.clip(0,h-1),a.clip(0,w-1)])
            detail[b[winner],a[winner]]=rgb[winner]
            np.add.at(acc,(b[ok],a[ok]),np.column_stack([wt,rgb[ok]*wt[:,None],np.linalg.norm(q[ok],axis=1)*wt]))
        known=acc[:,:,0]>0
        if not known.any():raise ValueError('No visible background. Select footage with more of the surroundings in view.')
        dist,idx=distance_transform_edt(~known,return_indices=True)
        atlas=acc[:,:,1:]/np.maximum(acc[:,:,:1],1.e-6)
        atlas[:,:,:3]+=.52*np.clip(detail-atlas[:,:,:3],-24,24)
        atlas=atlas[tuple(idx)]
        # Continue nearby texture into unobserved margins, feathering the joins.
        gy,gx=np.indices((h,w),dtype='f')
        inside=distance_transform_edt(c.GaussianBlur(known.astype('f'),(0,0),4)>.12)
        safe=inside>min(24,inside.max()*.7)
        if safe.any():
            sy,sx=distance_transform_edt(~safe,return_indices=True)[1]
            rx=np.clip(2*sx-gx,0,w-1);ry=np.clip(2*sy-gy,0,h-1)
            extra=c.remap(atlas,rx.astype("f"),ry.astype("f"),c.INTER_LINEAR)
            atlas+=(extra-atlas)*smoothstep((dist-2)/19)[...,None]
        c.imwrite(str(self.j.cache/f'world-{self.lo}.jpg'),atlas[:,:,:3].clip(0,255).astype('u1'))
        smooth=c.GaussianBlur(atlas[:,:,3],(0,0),max(5,.023*self.scale))
        relief=c.GaussianBlur(atlas[:,:,3],(0,0),3)-smooth
        self.radius=9.75+.81*(smooth-6.8)+.44*np.clip(relief,-1.3,1.3)
        self.radius=np.maximum(self.radius,8.8)
        self.radius=c.GaussianBlur(self.radius,(0,0),3)
        grad=np.hypot(*np.gradient(self.radius))
        sz=.86*self.radius/self.scale+np.minimum(.22*grad,1.25*self.radius/self.scale)
        xyz=dirs(gx/self.scale+self.left,gy/self.scale+self.top)*self.radius[...,None]
        # Underlay covers gaps when a user orbits past the filmed angles.
        v,u=np.mgrid[-1.572:1.575:.007,-np.pi:np.pi:.007].astype('f')
        q=dirs(u,v)
        a,b=self.grid(q)
        border=c.remap(c.GaussianBlur(atlas[:,:,:3],(0,0),6),a.astype('f'),b.astype('f'),c.INTER_LINEAR,borderMode=c.BORDER_REFLECT_101)
        self.world=encode(np.vstack((xyz.reshape(-1,3),q.reshape(-1,3)*38)),np.vstack((atlas[:,:,:3].reshape(-1,3),border.reshape(-1,3))),np.r_[sz.ravel(),np.full(a.size,.27)])

    def render(self,i):
        k=i-self.lo;r=self.R[k];t=self.T[k]
        im=self.j.rgb(i)
        with np.load(self.j.cache/f's{i}.npz') as a:
            m=c.resize(a['m'],(self.w,self.h),interpolation=c.INTER_NEAREST)
            z=c.resize(a['z'],(self.w,self.h),interpolation=c.INTER_CUBIC).clip(.28,3.6)
        if i not in self.fallback:
            # Never downsample the tracked boundary through the depth grid.
            tracked=c.resize(self.j.mask(i),(self.w,self.h),interpolation=c.INTER_NEAREST)
            m=np.where((tracked>0)|(m!=101),tracked,m)
            m=c.morphologyEx(m,c.MORPH_CLOSE,np.ones((3,3),'u1'))
        near=m>0
        # Preserve source resolution, bounding splat density for the Memofoam codec.
        stride=max(1,math.ceil(math.sqrt(near.sum()/890000)))
        pieces=[];n=0
        def add(x,y,d,col,scale):
            nonlocal n
            p=(self.rays(x,y)*d[:,None])@r.T+t
            pieces.append((p,col,d*scale/self.F));n+=len(d)
        dist=c.distanceTransform(near.astype('u1'),c.DIST_L2,5)
        mask=near[::stride,::stride]
        y,x=np.nonzero(mask);y*=stride;x*=stride
        center=self.center[k]
        base=float(np.clip(center[2]*self.unit,1.8,5.7))
        # Normalized convolution excludes background depth across boundaries.
        mw=near.astype('f')
        sigma=np.clip(self.w/220,1.3,5)
        blur=lambda a:c.GaussianBlur(a,(0,0),sigma)
        local=blur(z*mw)/np.maximum(blur(mw),.001)
        relief=np.tanh((local[y,x]-center[2])*2.3)*base*.18
        thick=.112*base*np.sqrt(np.clip(dist[y,x]/(.11*self.F),0,1))
        d=base+relief-thick*.52
        # Compensate for the Gaussian footprint, preserving the original color
        # at silhouettes instead of sharpening across the foreground mask.
        sharp=im.astype('f')+.62*(im.astype('f')-c.GaussianBlur(im,(0,0),1.05))
        col=sharp[y,x]
        col[dist[y,x]<2]=im[y,x][dist[y,x]<2]
        # The renderer adds a 0.3 pixel² covariance floor. A full-density
        # layer needs a smaller footprint than a decimated lattice.
        add(x,y,d,col,.46 if stride==1 else stride*.76)
        back=(x%(2*stride)==0)&(y%(2*stride)==0)&(dist[y,x]>3*stride)
        add(x[back],y[back],d[back]+1.3*thick[back],col[back],stride*1.3)
        side=np.flatnonzero((dist[y,x]>2*stride)&(dist[y,x]<=3.2*stride))
        side=side[::max(1,math.ceil(len(side)/33000))]
        for frac in np.linspace(.16,1.24,7):
            add(x[side],y[side],d[side]+frac*thick[side],col[side],stride*.84)
        subject=n
        y,x=np.where((c.dilate(m,np.ones((11,11),'u1'))>0)&~near)
        st=max(1,math.ceil(len(x)/140000));y,x=y[::st],x[::st]
        add(x,y,np.full(len(x),base*1.24,'f'),im[y,x],.5*math.sqrt(st))
        edge=n
        # Use every background pixel when the native layer fits. Otherwise
        # supplement a regular grid with the highest-contrast missing samples.
        budget=1910000-n
        step=max(1,math.ceil(math.sqrt((m.size-int(near.sum()))/budget)))
        y,x=np.mgrid[step//2:self.h:step,step//2:self.w:step]
        ok=~near[y,x];y,x=y[ok],x[ok]
        grid_count=len(x)
        if step>1 and grid_count<budget:
            gray=c.cvtColor(im,c.COLOR_BGR2GRAY)
            score=c.morphologyEx(gray,c.MORPH_GRADIENT,np.ones((3,3),'u1'))
            score[near]=0;score[y,x]=0
            ys,xs=np.nonzero(score>7)
            extra=budget-grid_count
            if len(xs)>extra:
                ids=np.argpartition(score[ys,xs],-extra)[-extra:]
                ys,xs=ys[ids],xs[ids]
            y=np.r_[y,ys];x=np.r_[x,xs]
        q=self.rays(x,y)@r.T
        a,b=self.grid(q)
        radius=map_coordinates(self.radius,[b,a],order=1,mode='nearest')
        a,b=self.grid(q*(radius/np.linalg.norm(q,axis=1))[:,None]+t)
        radius=map_coordinates(self.radius,[b,a],order=1,mode='nearest')*.89
        raylen=np.linalg.norm(q,axis=1)
        dot=q@t/raylen
        depth=(np.sqrt(radius**2-t@t+dot**2)-dot)/raylen
        # Keep the capture detail ahead of neighbouring terrain at grazing angles.
        depth=np.minimum(depth,9.1/raylen)
        # Blend the measured local depth into the shared terrain. Keep
        # the detailed samples slightly in front of the fused layer.
        depth=np.maximum(base*1.12,.75*depth+.25*(base+1.1+np.clip(z[y,x]-1,-.6,1.2)))
        widths=np.full(len(x),.48,'f')
        widths[:grid_count]=.46 if step==1 else step*.77
        if step>1:depth[grid_count:]*=.996
        add(x,y,depth,sharp[y,x],widths)
        p,col,s=tuple(np.concatenate(v) for v in zip(*pieces))
        blob=encode(p,col,s)
        flip=np.diag([1,-1,-1])
        target=t+r@np.array([(center[0]-.5)*self.w/self.F,(center[1]-.5)*self.h/self.F,1])*base
        pose=dict(position=(flip@t).tolist(),quaternion=Rot.from_matrix(flip@r@flip).as_quat().tolist(),distance=base,target=(flip@target).tolist())
        return blob,dict(count=n,subjectCount=subject,edgeEnd=edge),pose

