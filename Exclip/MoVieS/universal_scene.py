"""Automatic per-shot reconstruction from local depth, camera, mask and RGB observations."""
import math
from high_quality import complete_colors,surface_axes,behind_surface,coherent_pan,nearest_layer,separate_foreground
import cv2 as cv
import numpy as np
from scipy.ndimage import distance_transform_edt
from scipy.spatial.transform import Rotation
from video_scene import Shot,encode,angles,dirs
from universal_pose import tracks,limb_depth

def sharpen(im):
    f=im.astype('f')
    return np.clip(f+.52*(f-cv.GaussianBlur(f,(5,5),.85)),0,255)

def resized(a,wh,method=cv.INTER_LINEAR):
    if a.shape[:2]==wh[::-1]:return a
    return cv.resize(a,wh,interpolation=method)

def component_depth(z,labels):
    """Constrain depth outliers at silhouettes using each object's own interior."""
    count,regions,stats,_=cv.connectedComponentsWithStats((labels>0).astype('uint8'))
    out=z.copy()
    for k in np.flatnonzero(stats[1:,4]>=48)[:128]+1:
        x,y,w,h,_=stats[k]
        box=np.s_[y:y+h,x:x+w]
        mask=regions[box]==k
        interior=cv.erode(mask.astype('uint8'),np.ones((5,5),'uint8'),borderType=cv.BORDER_CONSTANT,borderValue=0)>0
        core=z[box][interior if interior.sum()>24 else mask]
        lo,mid,hi=np.percentile(core,[12,50,88])
        values=z[box][mask]
        out[box][mask]=np.clip(values,lo-.025*mid,hi+.025*mid)
    return out

def camera_motion(shot,indices):
    # An optical check prevents depth-network jitter moving a tripod-mounted camera.
    def thumbnail(i):
        return cv.resize(cv.cvtColor(shot.j.rgb(i),cv.COLOR_BGR2GRAY),(320,180),interpolation=cv.INTER_AREA)
    base=thumbnail(indices[0])
    points=cv.goodFeaturesToTrack(base,350,.012,6)
    moves=[]
    if points is not None and len(points)>=12:
        for i in indices[1:]:
            target=thumbnail(i)
            tracked,ok,err=cv.calcOpticalFlowPyrLK(base,target,points,None)
            good=(ok[:,0]>0)&(err[:,0]<24)
            if good.sum()>=max(10,len(points)*.18):
                moves.append(float(np.median(np.linalg.norm(tracked[good]-points[good],axis=-1))))
    estimate=float(np.percentile(moves,90)) if moves else None
    rot=Rotation.from_matrix(shot.R@shot.R[0].T).magnitude()
    angle=float(np.degrees(np.max(rot)))
    span=float(np.linalg.norm(np.ptp(shot.T,axis=0))/shot.unit)
    locked=len(indices)==1 or (estimate is not None and estimate<.85 and len(moves)>=.45*(len(indices)-1) and angle<5 and span<.10)
    return dict(camera='fixed' if locked else 'moving',rotationDegrees=round(angle,2),
                translationOverDepth=round(span,4),flowPixelsAt320=estimate,
                limitedParallax=span<.06)

class AdaptiveShot(Shot):
    def read(self,i,wh):
        with np.load(self.j.cache/f's{i}.npz') as f:
            z=resized(f['z'],wh).clip(.28,3.6)
        label=resized(self.j.mask(i),wh,cv.INTER_NEAREST)
        rgb=resized(self.j.rgb(i),wh,cv.INTER_AREA)
        return rgb,z,label

    def landscape(self):
        self.axes=None
        self.bodies=tracks(self)
        indices=np.unique(np.linspace(self.lo,self.hi-1,min(17,self.hi-self.lo)).round().astype(int))
        self.report=camera_motion(self,indices)
        self.fixed=self.report['camera']=='fixed'
        self.report.update(quality='Ultra',firstFrame=int(self.lo),frames=int(self.hi-self.lo),
                           poseFrames=len(self.bodies),maskFallbackFrames=len(self.fallback))
        self.provenance='Automatic reconstruction with MoVieS depth and VGGT cameras. '+(
            'Stationary scene with temporal background estimation.' if self.fixed else
            'Moving camera with depth samples fused across keyframes.')+' Hidden surfaces are estimates.'
        scale=min(1.,math.sqrt(540000/(self.h*self.w)))
        wh=max(1,round(self.w*scale)),max(1,round(self.h*scale))
        if self.fixed:
            self.R[:]=np.eye(3);self.T[:]=0
            p,col,size=self.stable_world(indices,wh)
        else:p,col,size=self.fuse(indices,wh)
        self.visibility=p[::3].astype('f') if self.report.get('fusion')=='voxel' else None
        self.report['surfaceSamples']=len(p)
        # Conservative walking obstacles only where static samples cross camera height.
        mid=float(np.median(self.T[:,1]))
        band=p[np.abs(p[:,1]-mid)<.38]
        cells=np.floor(band[:,[0,2]]/.12).astype(int)
        occupied,n=np.unique(cells,axis=0,return_counts=True)
        self.report['walkCells']=occupied[n>=12].tolist()
        # Sparse distant context for missing directions. Do not extrude the last image edge.
        context=self.context(p,col)
        self.world=encode(*[np.concatenate((a,b)) for a,b in zip((p,col,size),context)],axes=self.axes)
        self.report['worldSamples']=len(p)+len(context[0])
        print('Automatic shot',{k:v for k,v in self.report.items() if k!='walkCells'},flush=True)

    def stable_world(self,indices,wh):
        frames=[self.read(i,wh) for i in indices]
        rgb,z,classes=map(np.stack,zip(*frames))
        # Always reject people from background candidates when a clear sample exists.
        # Other detections are static if their location and appearance persist.
        dynamic=(classes>0)&((classes==1)|((classes>0).mean(0)<.72))
        valid=~dynamic
        seen=valid.any(0)
        if not seen.any():
            seen[:]=True;valid[:]=True
        # Pick an observed medoid. A per-channel median alone produces ghost colors.
        index=np.maximum(0,(valid.sum(0)-1)//2)
        gray=np.stack([cv.cvtColor(a,cv.COLOR_BGR2GRAY) for a in rgb])
        order=np.argsort(np.where(valid,gray.astype('int16'),256),axis=0)
        y,x=np.indices(index.shape)
        best=order[index,y,x]
        ref=rgb[best,y,x].copy()
        d=z[best,y,x]
        stable=valid&(np.abs(z-d)<.085)&(np.abs(gray.astype('f')-gray[best,y,x])<18)
        d=(d+np.sum(stable*z,axis=0))/(1+stable.sum(0))
        if not seen.all():
            hole=(~seen).astype('uint8')
            ref=complete_colors(ref,hole,self.report)
            _,nn=distance_transform_edt(hole,return_indices=True)
            d=np.where(seen,d,np.maximum(1.07,d[tuple(nn)]*1.08))
        self.ref=ref
        self.refDepth=cv.bilateralFilter(cv.medianBlur(d.astype('f'),5),9,.085,4)
        self.report['unseenFraction']=round(float((~seen).mean()),4)
        # Keep the geometry stable at native resolution even when detail depth is smaller.
        s=min(1.,math.sqrt(1450000/(self.h*self.w)))
        width,height=max(1,round(self.w*s)),max(1,round(self.h*s))
        y,x=np.indices((height,width),dtype='f')
        rays=self.rays((x+.5)*self.w/width-.5,(y+.5)*self.h/height-.5)
        distance=resized(self.refDepth,(width,height))*self.unit
        tex=resized(ref,(width,height))
        if width>wh[0] or height>wh[1]:
            # Fetch actual RGB observations at full color resolution, even when
            # inference ran on a smaller depth grid.
            choice=resized(best.astype('uint8'),(width,height),cv.INTER_NEAREST)
            usable=resized(seen.astype('uint8'),(width,height),cv.INTER_NEAREST)>0
            for k,i in enumerate(indices):
                take=(choice==k)&usable
                if take.any():tex[take]=resized(self.j.rgb(i),(width,height),cv.INTER_AREA)[take]

        pts=rays*distance[...,None]
        sigma=distance/self.F*max(self.w/width,self.h/height)
        self.axes=surface_axes(pts,sigma)
        size=.52*sigma
        primary=pts.reshape(-1,3),sharpen(tex).reshape(-1,3),size.ravel()
        def ray(x,y):return self.rays((x+.5)*self.w/width-.5,(y+.5)*self.h/height-.5)
        extra=behind_surface(tex,distance,ray,self.F*width/self.w,1710000-width*height,self.report)
        self.report['estimatedFillSamples']=len(extra[0]) if extra is not None else 0
        return primary if extra is None else tuple(np.concatenate((a,b)) for a,b in zip(primary,extra))

    def fuse(self,indices,wh):
        if self.report['limitedParallax']:
            pan=coherent_pan(self,indices,wh)
            if pan is not None:
                self.report['fusion']='panorama'
                return pan
        self.report['fusion']='voxel'
        # Sample each view in camera coordinates. Keep one high-confidence observation
        # in each world voxel to avoid averaging textures across occlusion boundaries.
        w,h=wh
        step=max(1,int(np.ceil(np.sqrt(w*h*len(indices)/3700000))))
        yy,xx=np.mgrid[0:h:step,0:w:step]
        rays=self.rays((xx+.5)*self.w/w-.5,(yy+.5)*self.h/h-.5)
        pieces=[]
        for i in indices:
            rgb,z,m=self.read(i,wh);k=i-self.lo
            mask=cv.dilate(m,np.ones((5,5),'uint8'))[yy,xx]==0
            if not mask.any():continue
            depth=z[yy,xx]*self.unit
            p=(rays*depth[...,None])@self.R[k].T+self.T[k]
            detail=np.abs(cv.Laplacian(cv.cvtColor(rgb,cv.COLOR_BGR2GRAY),cv.CV_32F))[yy,xx]
            edge=np.minimum.reduce((xx,yy,w-xx,h-yy))
            score=np.clip(edge/24,.15,1)*(.7+.3*np.minimum(detail/50,1))
            pieces.append((p[mask],sharpen(rgb)[yy,xx][mask],depth[mask]/self.F*(self.w/w)*step,score[mask]))
        if not pieces:
            # A tightly cropped shot has no reliable background. Use only a distant neutral fill.
            self.report['noBackground']=True
            return np.array([[0.,0.,40.]]),np.median(self.j.rgb(self.lo),axis=(0,1))[None],np.array([.1])
        p,col,size,score=[np.concatenate(a) for a in zip(*pieces)]
        cell=max(.002,float(np.median(size))*.86)
        xyz=np.floor(p/cell).astype('int64')
        key=xyz[:,0]+(xyz[:,1]<<20)+(xyz[:,2]<<40)
        idx=np.lexsort((-score,key))
        keep=idx[np.r_[True,np.diff(key[idx])!=0]]
        if len(keep)>1450000:
            keep=keep[np.linspace(0,len(keep)-1,1450000).astype(int)]
        return p[keep],col[keep],size[keep]*.86

    def context(self,p,col):
        # A low frequency matte fills only the directions without geometry.
        h,w=360,720
        u,v=angles(p)
        x=np.clip(((u+np.pi)*w/(2*np.pi)).astype(int),0,w-1)
        y=np.clip(((v+np.pi/2)*h/np.pi).astype(int),0,h-1)
        acc=np.zeros((h,w,3),'f');cnt=np.zeros((h,w),'f')
        np.add.at(acc,(y,x),col);np.add.at(cnt,(y,x),1)
        tex=acc/np.maximum(cnt[...,None],1)
        dist,nn=distance_transform_edt(cnt==0,return_indices=True)
        fill=cv.GaussianBlur(tex[tuple(nn)],(0,0),5)
        a=np.clip((dist[...,None]-10)/60,0,1)
        fill=fill*(1-a)+np.median(col[::8],axis=0)*a
        y,x=np.indices((h,w),dtype='f')
        q=dirs((x+.5)*2*np.pi/w-np.pi,(y+.5)*np.pi/h-np.pi/2)
        context=q.reshape(-1,3)*32,fill.reshape(-1,3),np.full(h*w,.31)
        if self.fixed or len(p)<1000:return context
        # Project fused observations onto an angular grid. Extend only its
        # perimeter, keeping estimated samples out of visibility and collisions.
        mid=np.angle(np.exp(1j*u).mean())
        a=(u-mid+np.pi)%(2*np.pi)-np.pi
        left,right=np.percentile(a,[.1,99.9])+np.array([-.19,.19])
        top,bottom=np.clip(np.percentile(v,[.1,99.9])+np.array([-.16,.16]),-1.57,1.57)
        density=min(550,np.sqrt(520000/((right-left)*(bottom-top))))
        W,H=int((right-left)*density),int((bottom-top)*density)
        x=np.floor((a-left)*density).astype(int)
        y=np.floor((v-top)*density).astype(int)
        use=(x>=0)&(x<W)&(y>=0)&(y<H)
        grid=np.zeros((H,W,3),'f')
        weight=np.zeros((H,W),'f')
        np.add.at(grid,(y[use],x[use]),col[use])
        np.add.at(weight,(y[use],x[use]),1)
        if (weight>0).mean()<.08:return context
        blank=cv.dilate(weight,np.ones((5,5),'uint8'))==0
        if not blank.any():return context
        tex=grid/np.maximum(weight[...,None],1)
        nn=distance_transform_edt(weight==0,return_indices=True,return_distances=False)
        tex=complete_colors(tex[tuple(nn)],blank,self.report)
        y,x=np.where(blank)
        k=max(1,int(np.ceil(len(x)/280000)))
        x=x[::k];y=y[::k]
        radius=min(30,float(np.percentile(np.linalg.norm(p,axis=1),98))*1.16)
        layer=(dirs((x+.5)/density+left+mid,(y+.5)/density+top)*radius,
               tex[y,x],np.full(len(x),radius*1.45*np.sqrt(k)/density))
        self.report['estimatedMarginSamples']=len(x)
        return tuple(np.concatenate(pair) for pair in zip(context,layer))

    def render(self,i):
        k=i-self.lo;r=self.R[k];t=self.T[k]
        im,z,labels=self.read(i,(self.w,self.h))
        z=component_depth(z,labels)
        near=labels>0
        background=delta=None
        visibility=None
        if self.visibility is not None:
            visibility=nearest_layer(self.visibility,r,t,self.w,self.h,self.F)
        if self.fixed:
            ref=resized(self.ref,(self.w,self.h))
            background=resized(self.refDepth,(self.w,self.h))
            delta=np.max(cv.absdiff(im,ref),axis=2)
            diff=cv.GaussianBlur(delta,(5,5),1.2)>12
            # Keep non-semantic motion, including water, smoke, flags or moving shadows.
            change=cv.morphologyEx(diff.astype('uint8'),cv.MORPH_CLOSE,np.ones((5,5),'uint8'))>0
            # Exclude tiny color changes from solid geometry. This prevents
            # JPEG flicker on parked objects from creating floating speckles.
            change=cv.morphologyEx(change.astype('uint8'),cv.MORPH_OPEN,np.ones((3,3),'uint8'))>0
            near=change|(labels==1)
            labels=np.where(near,labels,0)
            z=np.where(near,np.minimum(z,background*.982),background)
        z,labels=separate_foreground(z,labels,near,background,delta)
        # At full frame size budget for observed foreground plus shallow side surfaces.
        stride=max(1,math.ceil(math.sqrt(near.sum()/700000)))
        dist=cv.distanceTransform(near.astype('uint8'),cv.DIST_L2,5)
        y,x=np.where(near[::stride,::stride]);x*=stride;y*=stride
        sharp=sharpen(im);pieces=[]
        def add(x,y,d,b,s):
            if not len(x):return
            p=(self.rays(x,y)*d[:,None])@r.T+t
            pieces.append((p,b,d*s/self.F))
        if len(x):
            # Filter depth within semantic regions; every subject keeps its own range.
            weights=near.astype('f')
            inner=cv.erode(weights,np.ones((3,3),'uint8'))
            weights=weights*.16+inner*.84
            local=cv.GaussianBlur(z*weights,(11,11),2.1)/np.maximum(cv.GaussianBlur(weights,(11,11),2.1),1e-5)
            # In particular, never average a person with the wall or vehicle behind them.
            semantic=labels>0
            local[semantic]=z[semantic]
            baseline=local[y,x]*self.unit
            d=limb_depth(self,i,x,y,baseline.copy(),labels[y,x]==1)
            d=np.clip(d,baseline*.959,baseline*1.041)
            if visibility is not None:d=np.minimum(d,visibility[y,x]*.975)
            if self.fixed:d=np.minimum(d,background[y,x]*self.unit*.982)
            else:d*=.925
            sem=labels[y,x]>0
            thickness=np.minimum(.092,np.sqrt(np.minimum(dist[y,x],self.F)/self.F)*.32)*d*sem
            d=d-thickness*.33
            color=sharp[y,x]
            # Increase overlap only on oblique foreground patches.
            grad=cv.morphologyEx(local,cv.MORPH_GRADIENT,np.ones((3,3),'uint8'))
            slope=np.minimum(.46,grad[y,x]*self.F*.12/np.maximum(.25,local[y,x]))
            scale=np.where(dist[y,x]>2.2,.5+slope,.51)
            add(x,y,d,color,scale if stride==1 else stride*.76)
            # Taper toward the silhouette, with a diffuse estimate on the unseen side.
            back=(x%(2*stride)==0)&(y%(2*stride)==0)&(thickness>0)
            diffuse=cv.GaussianBlur(im,(9,9),2.2)[y,x]
            add(x[back],y[back],(d+thickness)[back],diffuse[back]*.81,stride*1.32)
            side=np.flatnonzero(sem&(dist[y,x]<2.6*stride))
            side=side[::max(1,math.ceil(len(side)/26000))]
            for f in [.2,.4,.6,.8]:
                add(x[side],y[side],(d+thickness*f)[side],diffuse[side]*(1-.17*f),stride*.82)
            center=self.center[k];base=float(np.median(d))
        else:
            center=[.5,.5];base=float(np.median(z))*self.unit
        subject=sum(len(p) for p,_,_ in pieces)
        detail=~near
        if self.fixed and self.ref.shape[:2]==im.shape[:2]:
            detail&=delta>2
        step=max(1,int(np.ceil(np.sqrt(detail.sum()/(1860000-subject)))))
        y,x=np.where(detail[::step,::step]);x*=step;y*=step
        detail_z=z[y,x]*self.unit*(.99 if self.fixed else .91)
        if visibility is not None:detail_z=np.minimum(detail_z,visibility[y,x]*.974)
        add(x,y,detail_z,sharp[y,x],.48 if step==1 else .74*step)
        if not pieces:
            # Memofoam requires at least one packed sample in a static frame.
            add(np.array([0]),np.array([0]),np.array([40.]),im[:1,0],.01)
        pos,b,s=[np.concatenate(a) for a in zip(*pieces)]
        flip=np.diag([1,-1,-1])
        target=t+r@np.array([(center[0]-.5)*self.w/self.F,(center[1]-.5)*self.h/self.F,1])*base
        pose=dict(position=(flip@t).tolist(),quaternion=Rotation.from_matrix(flip@r@flip).as_quat().tolist(),distance=base,target=(flip@target).tolist())
        return encode(pos,b,s),dict(count=len(s),subjectCount=subject,edgeEnd=subject),pose

