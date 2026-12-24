"""Filter relative depth along image tracks, keeping the current RGB and edges."""
import ride_subject as subject
import ride_align as lane
from ride_subject import *
from functools import lru_cache

out=root/'stable'
out.mkdir(exist_ok=True)
grid=np.stack(np.meshgrid(np.arange(720),np.arange(540)),axis=-1).astype('f')

@lru_cache(32)
def sample(i):
    gray=c.cvtColor(frame(i),c.COLOR_BGR2GRAY)
    small=c.resize(gray,(360,270),interpolation=c.INTER_AREA)
    m=masks(i)
    label=m[0].astype('u1')+2*m[1]+3*m[2]
    z=depth(i)
    z/=np.median(z[m[0]])
    return gray,small,label,z

def stable_depth(i):
    gray,small,label,z=sample(i)
    total=z.copy()
    weight=np.ones_like(z)
    flow=c.DISOpticalFlow_create(c.DISOPTICAL_FLOW_PRESET_FAST)
    for j in (i-1,i+1):
        if j<0 or j>=N:continue
        g,s,l,d=sample(j)
        uv=grid+2*c.resize(flow.calc(small,s,None),(720,540))
        prev=c.remap(d,uv,None,c.INTER_LINEAR)
        valid=(label>0)&(label==c.remap(l,uv,None,c.INTER_NEAREST))
        error=c.absdiff(gray,c.remap(g,uv,None,c.INTER_LINEAR))
        # Reject mismatched tracks, occlusion edges and sudden scene changes.
        w=.85*valid.astype('f')*np.maximum(0,1-error.astype('f')/42)*np.maximum(0,1-np.abs(z-prev)/.13)
        total+=prev*w
        weight+=w
    return total/weight

def make(i):
    path=out/f'{i:04}.gz'
    if path.exists():return
    # ride_align has already moved T onto the lane.
    xyz,col,size=scene_object(i)
    geom=lane.geometry
    extra=geom[:,:3]+np.array([lane.axis[i],0,lane.zpath[i]],'f')
    data=encode(np.vstack((xyz,extra)),np.vstack((col,geom[:,4:])),np.r_[size,geom[:,3]])
    tmp=path.with_suffix('.tmp')
    tmp.write_bytes(data)
    tmp.replace(path)

if __name__=='__main__':
    subject.depth=stable_depth
    with ThreadPoolExecutor(7) as pool:
        for i,_ in enumerate(pool.map(make,range(N))):
            if i%100==0:print(i,flush=True)
