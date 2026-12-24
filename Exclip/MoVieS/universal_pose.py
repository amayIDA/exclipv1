"""Scene-independent person landmarks and consistent bone lengths. No clip presets."""
import numpy as np
import cv2 as cv
from scipy.ndimage import gaussian_filter1d
from scipy.optimize import linear_sum_assignment

BONES=((5,6),(5,7),(7,9),(6,8),(8,10),(5,11),(6,12),(11,12),(11,13),(13,15),(12,14),(14,16))
def landmarks(job,models=None):
    import torch
    from torchvision.models.detection import keypointrcnn_resnet50_fpn
    model=(models or {}).get('skeleton')
    for i in range(job.n):
        dest=job.cache/f'keypoints1-{i}.npy'
        if dest.exists():continue
        labels=job.mask(i)
        pts=[]
        if (labels==1).sum()>32:
            if model is None:
                model=keypointrcnn_resnet50_fpn(weights='DEFAULT',min_size=640,max_size=1024).eval().cuda()
                if models is not None:models['skeleton']=model
            with torch.inference_mode():
                rgb=np.ascontiguousarray(job.rgb(i)[:,:,::-1])
                o=model([torch.from_numpy(rgb).cuda().permute(2,0,1).float()/255])[0]
                for k in (o['scores']>.65).nonzero().flatten().tolist()[:16]:
                    a=o['keypoints'][k].cpu().numpy().copy()
                    a[:,2]=o['keypoints_scores'][k].cpu().numpy()
                    x,y=np.rint(a[:,:2]*[labels.shape[1]/job.w,labels.shape[0]/job.h]).astype(int).T
                    hits=labels[y.clip(0,labels.shape[0]-1),x.clip(0,labels.shape[1]-1)]==1
                    if (hits&(a[:,2]>1)).sum()>=5:pts.append(a)
                del o
        tmp=job.cache/'pose.tmp.npy'
        np.save(tmp,np.array(pts,'f').reshape(-1,17,3));tmp.replace(dest)

def tracks(shot):
    """Associate detections within a shot only. Drop ambiguous limbs from rendering."""
    seq=[]
    for i in range(shot.lo,shot.hi):
        file=shot.j.cache/f'keypoints1-{i}.npy'
        if not file.exists():continue
        people=np.load(file)
        if not len(people):continue
        active=[s for s in seq if i-s[-1][0]<=3]
        cost=np.full((len(active),len(people)),100.)
        for a,s in enumerate(active):
            prev=s[-1][1]
            for b,p in enumerate(people):
                valid=(prev[:,2]>1)&(p[:,2]>1)
                if valid.sum()<4:continue
                size=max(16,np.ptp(prev[valid,:2],axis=0).max())
                cost[a,b]=np.median(np.linalg.norm(p[valid,:2]-prev[valid,:2],axis=1))/size
        matches={b:active[a] for a,b in zip(*linear_sum_assignment(cost)) if cost[a,b]<.38}
        for b,p in enumerate(people):
            if b not in matches:
                matches[b]=[];seq.append(matches[b])
            matches[b].append((i,p))
    result={}
    for s in seq:
        if len(s)<3:continue
        observations=[]
        for i,p in s:
            z=np.load(shot.j.cache/f'hq{i}.npy')
            x,y=p[:,:2].T
            ix=np.rint(x*z.shape[1]/shot.w).astype(int).clip(0,z.shape[1]-1)
            iy=np.rint(y*z.shape[0]/shot.h).astype(int).clip(0,z.shape[0]-1)
            d=z[iy,ix]
            root=np.median(d[p[:,2]>1])
            d=np.clip(d,root*.93,root*1.07)*shot.unit
            observations.append(shot.rays(x,y)*d[:,None])
        raw=np.stack(observations)
        valid=np.stack([p[:,2]>1.15 for _,p in s])
        wt=gaussian_filter1d(valid.astype(float),.85,axis=0)
        q=gaussian_filter1d(raw*valid[...,None],.85,axis=0)/np.maximum(wt[...,None],1e-7)
        lengths={}
        for a,b in BONES:
            ok=valid[:,a]&valid[:,b]
            if ok.sum()>=3:
                lengths[a,b]=np.percentile(np.linalg.norm(raw[ok,a]-raw[ok,b],axis=1),65)
        for iteration in range(15):
            for (a,b),length in lengths.items():
                d=q[:,b]-q[:,a];n=np.maximum(np.linalg.norm(d,axis=1),1e-6)
                delta=d*((n-length)*.43/n*(valid[:,a]&valid[:,b]))[:,None]
                q[:,a]+=delta;q[:,b]-=delta
        for (i,_),joints,good in zip(s,q,valid):
            result.setdefault(i,[]).append((joints,good,lengths))
    return result

def limb_depth(shot,i,x,y,d,person):
    """Fit observed pixels to the near surface of articulated limbs inside a person mask."""
    idx=np.flatnonzero(person)
    if not len(idx) or i not in shot.bodies:return d
    uv=np.stack((x[idx],y[idx]),axis=1).astype('f')
    nearest=np.ones(len(idx));new=d[idx].copy()
    for q,valid,lengths in shot.bodies[i]:
        for (a,b),length in lengths.items():
            if not (valid[a] and valid[b]) or length<.01:continue
            A,B=q[[a,b]]
            if min(A[2],B[2])<.1:continue
            u,v=q[[a,b],:2]*shot.F/q[[a,b],2:]+[shot.w/2,shot.h/2]
            axis=v-u
            t=np.clip(np.sum((uv-u)*axis,1)/(axis@axis+.001),0,1)
            z=A[2]+t*(B[2]-A[2])
            r=length*(.20 if b in (7,8,9,10,13,14,15,16) else .32)
            ratio=np.sum((uv-u-t[:,None]*axis)**2,1)*(z/(shot.F*r))**2
            keep=(ratio<nearest)&(np.abs(z-d[idx])<.24*z)
            nearest[keep]=ratio[keep]
            new[keep]=z[keep]-r*np.sqrt(1-ratio[keep])
    d[idx]+=.56*(new-d[idx])*(1-nearest)
    return d
