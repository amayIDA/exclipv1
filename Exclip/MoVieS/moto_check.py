from moto_scene import *
import torch
from gsplat import rasterization
def load(name):
    b=gzip.decompress((root/f'{name}.gz').read_bytes())
    n=len(b)//32
    pos=np.frombuffer(b,'<f4',n*4).reshape(n,4)
    color=np.frombuffer(b,'<f2',n*8,n*16).reshape(n,8)
    val=np.empty((n,14),'f')
    val[:,:3]=pos[:,:3];val[:,3:6]=np.exp(color[:,3:6].astype('f'))
    val[:,6:10]=[1,0,0,0];val[:,10:13]=color[:,:3];val[:,13]=1
    return torch.as_tensor(val,device='cuda')
K=torch.tensor([[[F,0,W/2],[0,F,H/2],[0,0,1]]],device='cuda')
world=load('world');frames=json.loads((root/'frames.json').read_text())
def render(i,degrees):
    layer=load(i)
    if degrees:layer=layer[:frames[i]['subjectCount']]
    d=torch.cat([world,layer])
    rr=R[i]@Rot.from_euler('y',degrees,degrees=True).as_matrix()
    eye=T[i]+(R[i][:,2]-rr[:,2])*D[i]
    v=np.eye(4);v[:3,:3]=rr.T;v[:3,3]=-rr.T@eye
    view=torch.tensor(v[None],device='cuda',dtype=torch.float32)
    rgb,alpha,_=rasterization(d[:,:3],d[:,6:10],d[:,3:6],d[:,13],d[:,10:13],view,K,W,H,packed=True)
    return (rgb[0].clamp(0,1)*255).byte().cpu().numpy()[:,:,::-1]
rows=[];metrics=[]
for i in range(N):
    f=frame(i);r=render(i,0)
    m=mask(i)>0
    err=c.absdiff(f,r)
    metrics.append([i,err[m].mean(),err[~m].mean()])
    if i in [0,12,23,32,40,52,59]:
        triple=[f,r,render(i,-9 if i<42 else 8)]
        rows.append(np.hstack([c.resize(im,(480,270),interpolation=c.INTER_AREA) for im in triple]))
sheet=np.vstack(rows)
label=np.full((42,sheet.shape[1],3),(24,31,27),'u1')
for j,title in enumerate(['DAVIS source','Original camera   /   3D','Manual orbit   /   3D']):
    c.putText(label,title,(j*480+12,28),c.FONT_HERSHEY_SIMPLEX,.7,(242,248,245),1,c.LINE_AA)
sheet=np.vstack((label,sheet))
c.imwrite(str(out/'Comparison.jpg'),sheet,[1,96]);c.imwrite('temp/moto_qa.jpg',c.resize(sheet,(864,1159)))
np.savetxt(out/'validation.csv',metrics,delimiter=',',header='frame,rider_and_bike_mae,background_mae')
print(np.mean(metrics,axis=0),np.max(metrics,axis=0))
