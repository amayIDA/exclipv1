"""Surface-aligned footprints and layered depth completion for the universal exporter."""
import numpy as np
import cv2 as cv
from scipy.ndimage import distance_transform_edt

def pack_rotation(direction):
    """Spark OctXY1010R12. Shortest rotation from the X axis to a surface tangent."""
    length=np.maximum(np.linalg.norm(direction,axis=1),1.e-9)
    # The sign of an ellipsoid's principal axis is immaterial.
    x,y,z=(direction*(np.where(direction[:,0]<0,-1.,1.)/length)[:,None]).T
    angle=np.arccos(np.clip(x,0,1))
    denom=np.maximum(np.abs(y)+np.abs(z),1.e-8)
    u=np.where(y<0,-y/denom,0)
    v=np.where(y<0,np.where(z<=0,1.,-1.),-z/denom)
    qu=np.rint((u+1)*511.5).astype('<u4')
    qv=np.rint((v+1)*511.5).astype('<u4')
    theta=np.rint(angle*(4095/np.pi)).astype('<u4')
    return (theta<<20)|(qv<<10)|qu

def surface_axes(points,sigma):
    """Fit a local tangent to the observed surface. Never connect a foreground depth jump."""
    h,w=points.shape[:2]
    if min(h,w)<3:return None
    z=points[:,:,2]
    smooth=cv.bilateralFilter(z.astype('f'),5,.045,2.)
    dy,dx=np.gradient(smooth)
    norm=np.maximum(np.hypot(dx,dy),1e-7)
    x=dx/norm;y=dy/norm
    # The pixel step along the steepest depth direction in world space.
    ratio=norm/np.maximum(sigma,1.e-7)
    slope=np.stack((x+points[:,:,0]*ratio/z,y+points[:,:,1]*ratio/z,ratio),-1)
    stretch=np.clip(np.linalg.norm(slope,axis=2),1,5.2)
    stretch=np.where(norm>z*.045,1.15,stretch)
    return stretch.ravel(),pack_rotation(slope.reshape(-1,3))

def complete_colors(image,holes,report):
    """Predict missing splat colors once per shot. Known samples always win."""
    rgb=np.clip(image,0,255).astype('uint8')
    holes=holes.astype(bool)
    if not holes.any() or holes.all():return rgb
    from pathlib import Path
    path=Path(__file__).resolve().parents[2]/'MEMO-mine/models/big-lama.pt'
    if path.exists() and min(holes.shape)>=64 and holes.sum()>100:
        try:
            import torch
            device='cuda' if torch.cuda.is_available() and torch.cuda.mem_get_info()[0]>4*1024**3 else 'cpu'
            h,w=holes.shape
            scale=min(1,960/max(w,h))
            size=tuple(max(8,round(n*scale/8)*8) for n in (w,h))
            # Suppress bleed from masked-out subjects during resampling.
            mask=cv.dilate(holes.astype('uint8'),np.ones((5,5),'uint8'))
            m=cv.resize(mask,size,interpolation=cv.INTER_NEAREST)
            x=cv.resize(rgb[:,:,::-1],size,interpolation=cv.INTER_AREA)
            with torch.inference_mode():
                model=torch.jit.load(str(path),map_location=device).eval()
                inp=torch.from_numpy(x).permute(2,0,1)[None].to(device).float()/255
                pred=model(inp,torch.from_numpy(m)[None,None].to(device).float())
                result=pred[0].permute(1,2,0).float().cpu().numpy()
            if not np.isfinite(result).all():raise ValueError('invalid completion')
            patch=cv.resize(np.clip(result[:,:,::-1]*255,0,255), (w,h),interpolation=cv.INTER_CUBIC)
            rgb[holes]=np.clip(patch[holes],0,255)
            report['lamaPixels']=report.get('lamaPixels',0)+int(holes.sum())
            return rgb
        except Exception as exc:
            print('Using classical fill:',str(exc)[-300:],flush=True)
    report['classicalPixels']=report.get('classicalPixels',0)+int(holes.sum())
    return cv.inpaint(rgb,holes.astype('uint8'),4,cv.INPAINT_TELEA)

def behind_surface(image,depth,rays,focal,limit,report=None):
    """Extend far-side texture beneath occluders and beyond the recorded image."""
    h,w=depth.shape
    if min(h,w)<10 or limit<100:return None
    # Two supports cover thin edges and wide disocclusions. Quantized depth
    # bands let us borrow only from pixels farther away than the foreground.
    scale=max(5,round(min(h,w)*.13))
    far=cv.dilate(depth,np.ones((scale*2+1,)*2,'uint8'))
    hidden=far>depth*1.09
    pad=max(3,int(min(h,w)*.35))
    margin=max(pad,round(.36*w))
    outer=np.ones((h+2*pad,w+2*margin),bool)
    outer[pad:-pad,margin:-margin]=False
    yy,xx=np.where(outer)
    yy=yy-pad;xx=xx-margin
    # Texture continuation is restricted to the margin; it is an estimate.
    sy=np.clip(yy,0,h-1);sx=np.clip(xx,0,w-1)
    ext=np.hypot(xx-sx,yy-sy)
    edge_z=cv.bilateralFilter(depth.astype('f'),9,.14,4)
    # Continue the boundary depth without folding foreground shapes back into view.
    z=edge_z[sy,sx]*(1.012+.14*ext/pad)
    smooth=cv.GaussianBlur(image.astype('f'),(0,0),2)
    color=smooth[sy,sx]
    if report is not None:
        canvas=cv.copyMakeBorder(image,pad,pad,margin,margin,cv.BORDER_REPLICATE)
        color=complete_colors(canvas,outer,report)[outer]
    border=min(len(xx),int(limit*.52))
    # Stratify the angular coverage to avoid randomly clustered holes.
    ids=np.floor(np.arange(border)*(len(xx)/border)).astype(int)
    p=rays(xx[ids],yy[ids])*z[ids,None]
    col=color[ids];s=z[ids]/focal*1.08*np.sqrt(len(xx)/border)
    if not hidden.any():return p,col,s
    if report is not None:
        # Only complete sharp depth breaks. A sloping ground plane must remain
        # visible to the model as context even where the wide search spans it.
        jump=cv.dilate(depth,np.ones((13,13),'uint8'))>depth*1.085
        mask=hidden & (cv.dilate(jump.astype('uint8'),np.ones((39,39),'uint8'))>0)
        mask=cv.morphologyEx(mask.astype('uint8'),cv.MORPH_CLOSE,np.ones((17,17),'uint8'))
        if 0<mask.mean()<.65:
            patch3d=complete_colors(image,mask,report)
        else:mask=None
    hy,hx=np.where(hidden)
    if len(hy)>limit-border:
        keep=np.random.default_rng(41).choice(len(hy),limit-border,replace=False)
        hy=hy[keep];hx=hx[keep]
    target=far[hy,hx]*.965
    iy=hy.copy();ix=hx.copy()
    bounds=np.geomspace(float(depth.min())*.96,float(depth.max())*1.001,13)
    for lo,hi in zip(bounds,bounds[1:]):
        ids=np.where((target>=lo)&(target<hi))[0]
        if not len(ids):continue
        nn=distance_transform_edt(depth<lo,return_distances=False,return_indices=True)
        iy[ids],ix[ids]=nn[:,hy[ids],hx[ids]]
    z=np.maximum(depth[iy,ix],target)*1.04
    # Inpaint narrow missing regions to suppress long color streaks.
    base=smooth[iy,ix]
    patch=cv.inpaint(image.clip(0,255).astype('uint8'),hidden.astype('uint8'),3,cv.INPAINT_TELEA)
    mix=np.clip(np.hypot(ix-hx,iy-hy)/32,0,.62)[:,None]
    b=base*(1-mix)+patch[hy,hx]*mix
    # Restore observed high frequencies in flat inpainted areas. Sample the
    # unobstructed side of the boundary, with a depth test to reject the occluder.
    ry=np.clip(iy+(iy-hy),0,h-1);rx=np.clip(ix+(ix-hx),0,w-1)
    good=depth[ry,rx]>=target*.91
    residual=image[ry,rx].astype('f')-smooth[ry,rx]
    b+=good[:,None]*np.clip(residual,-36,36)*.77
    if report is not None and mask is not None:
        take=mask[hy,hx]>0
        b[take]=patch3d[hy[take],hx[take]]
    return (np.vstack((p,rays(hx,hy)*z[:,None])),np.vstack((col,b)),
            np.r_[s,z/focal*1.05*np.sqrt(hidden.sum()/len(z))])

def coherent_pan(shot,indices,wh):
    """Reproject complete keyframes onto a direction grid for near-pure rotation."""
    w,h=wh
    corners=shot.rays(*[v.ravel() for v in np.meshgrid(np.linspace(0,shot.w-1,12),np.linspace(0,shot.h-1,12))])
    q=corners@shot.R[indices-shot.lo].transpose(0,2,1)
    u=np.arctan2(q[...,0],q[...,2]);v=np.arcsin(q[...,1]/np.linalg.norm(q,axis=2))
    mid=np.angle(np.exp(1j*u).mean());u=(u-mid+np.pi)%(2*np.pi)-np.pi+mid
    du=max(.015,float(np.ptp(u)));dv=max(.015,float(np.ptp(v)))
    density=min(np.sqrt(1400000/(du*dv)),shot.F*w/shot.w*1.45)
    width,height=max(2,int(density*du)),max(2,int(density*dv))
    U,V=np.meshgrid(np.linspace(u.min(),u.max(),width,dtype='f'),np.linspace(v.min(),v.max(),height,dtype='f'))
    directions=np.stack((np.sin(U)*np.cos(V),np.sin(V),np.cos(U)*np.cos(V)),-1)
    best=np.zeros((height,width),'f');rgb=np.zeros((height,width,3),'f')
    depth=np.zeros_like(best);weight=np.zeros_like(best)
    for i in indices:
        k=i-shot.lo
        image,z,m=shot.read(i,wh)
        cam=directions@shot.R[k]
        f=shot.F/np.maximum(cam[...,2],.01)
        x=((cam[...,0]*f/shot.w+.5)*w-.5).astype('f')
        y=((cam[...,1]*f/shot.h+.5)*h-.5).astype('f')
        edge=np.minimum.reduce([x+.5,y+.5,w-.5-x,h-.5-y])
        exclude=cv.dilate(m,np.ones((7,7),'uint8'))
        good=(edge>0)&(cam[...,2]>.04)&(cv.remap(exclude,x,y,cv.INTER_NEAREST)==0)
        score=np.where(good,1+edge,0).astype('f')
        use=score>best
        if use.any():
            # Use coherent regions from the same frame, not per-pixel winners.
            rgb[use]=cv.remap(image,x,y,cv.INTER_CUBIC,borderMode=cv.BORDER_REPLICATE)[use]
            best[use]=score[use]
        depth+=score*cv.remap(z,x,y,cv.INTER_LINEAR)*shot.unit/np.maximum(.1,cam[...,2])
        weight+=score
    if not np.any(weight):return None
    holes=weight==0
    depth/=np.maximum(weight,.01)
    if holes.any():
        idx=distance_transform_edt(holes,return_indices=True,return_distances=False)
        depth[holes]=depth[tuple(idx)][holes]
        rgb=complete_colors(rgb,holes,shot.report).astype('f')
    depth=cv.bilateralFilter(depth,7,.24,4)
    depth*=1.06
    rgb+=.37*(rgb-cv.GaussianBlur(rgb,(5,5),.9))
    return (directions*depth[...,None]).reshape(-1,3),rgb.reshape(-1,3),depth.ravel()*.70/density

def separate_foreground(z,labels,near,background,delta):
    """Resolve mixed pixels where a moving instance overlaps a stationary subject."""
    if not np.any(labels):return z,labels
    out=z.copy()
    groups=labels.copy()
    kernel=np.ones((5,5),'uint8')
    for label in sorted(np.unique(labels),key=lambda k:k==1):
        if label in (0,101):continue
        count,ids,stats,_=cv.connectedComponentsWithStats((labels==label).astype('uint8'))
        for k in np.flatnonzero(stats[1:,4]>=54)[:36]+1:
            x,y,w,h,_=stats[k]
            pad=min(15,max(4,round(.06*min(w,h))))
            if label==1 and background is not None:
                pad=min(24,max(pad,round(.10*min(w,h))))
            rect=np.s_[max(0,y-pad):y+h+pad,max(0,x-pad):x+w+pad]
            region=ids[rect]==k
            core=cv.erode(region.astype('uint8'),kernel,borderType=cv.BORDER_CONSTANT,borderValue=0)>0
            if core.sum()<18:continue
            values=z[rect][core]
            low,mid,high=np.percentile(values,[15,50,85])
            if background is not None:
                if label!=1 and np.median(delta[rect][core])<12:continue
                # A moving subject can touch a different object of the same semantic class.
                # Only attach changed pixels whose depth or tracked label supports the merge.
                band=cv.dilate(region.astype('uint8'),kernel,iterations=max(1,pad//2))>0
                rim=band&near[rect]&((labels[rect]==0)|(labels[rect]==101))
                if label==1:
                    # Recover changed pixels assigned to the occluded stationary object.
                    # Grow only along a connected path of changed colors. This
                    # keeps unrelated movement across a static gap separate.
                    allowed=near[rect]&(background[rect]>mid*1.15)
                    grow=region.astype('uint8')
                    for _ in range(max(1,pad//2)):
                        grow|=cv.dilate(grow,kernel)&allowed.astype('uint8')
                    region|=grow>0
                region|=rim&((z[rect]<high*1.22)|(delta[rect]>28))
            else:
                region|=(cv.dilate(region.astype('uint8'),kernel)>0)&(labels[rect]==101)&(z[rect]<high*1.1)
            # Avoid smearing far background through a silhouette. Favor the interior
            # of the same instance when there is a large depth residual.
            weight=core.astype('f')
            numerator=cv.GaussianBlur(z[rect]*weight,(0,0),2.8)
            norm=cv.GaussianBlur(weight,(0,0),2.8)
            local=np.where(norm>.025,numerator/np.maximum(norm,.001),mid)
            d=.42*z[rect]+.58*local
            spread=max(.032*mid,(high-low)*.65)
            if label==1:spread=min(spread,.11*mid)
            d=np.clip(d,mid-spread,mid+spread)
            out[rect][region]=d[region]
            groups[rect][region]=label
    return out,groups

def nearest_layer(points,rotation,translation,w,h,f):
    """Conservative visibility grid for moving shots with inconsistent depth scales."""
    scale=min(.4,480/max(w,h))
    W,H=max(1,int(np.ceil(w*scale))),max(1,int(np.ceil(h*scale)))
    q=(points-translation)@rotation
    x,y,z=q.T
    fx=f*scale/np.maximum(z,.1)
    a=(x*fx+w*.5*scale).astype(int)
    b=(y*fx+h*.5*scale).astype(int)
    valid=(a>=0)&(a<W)&(b>=0)&(b<H)&(z>.2)
    depth=np.full((H,W),100.,'f')
    np.minimum.at(depth,(b[valid],a[valid]),z[valid])
    return cv.resize(cv.erode(depth,np.ones((3,3),'uint8')),(w,h))
