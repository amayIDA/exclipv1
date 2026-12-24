import torch
from gsplat import rasterization
from ride_align import *
dst=adjusted
OUT=Path('out/Full-Manual')
OUT.mkdir(exist_ok=True)
def unpack(path):
    b=gzip.decompress(path.read_bytes())
    n=len(b)//32
    a=np.frombuffer(b,'<f4',n*4).reshape(n,4)
    color=np.frombuffer(b,'<f2',n*8,n*16).reshape(n,8)
    val=np.empty((n,14),'f')
    val[:,:3]=a[:,:3];val[:,3:6]=np.exp(color[:,3:6].astype('f'))
    val[:,6:10]=[1,0,0,0];val[:,10:13]=color[:,:3];val[:,13]=1
    return torch.as_tensor(val,device='cuda')
@torch.inference_mode()
def check():
    world=unpack(root/'world.gz')
    K=torch.tensor([[[F,0,360],[0,F,270],[0,0,1]]],device='cuda')
    rows=[]
    for i in [0,210,485,633,800,943,1070,1240,1415]:
        d=torch.cat([world,unpack(dst/f'{i:04}.gz')])
        row=[]
        for angle in [-19,0,19]:
            rr=R[i]@Rot.from_euler('y',angle,degrees=True).as_matrix()
            eye=T[i]+(R[i][:,2]-rr[:,2])*anchor[i]
            mat=np.eye(4);mat[:3,:3]=rr.T;mat[:3,3]=-rr.T@eye
            view=torch.tensor(mat[None],device='cuda',dtype=torch.float32)
            rgb,alpha,_=rasterization(d[:,:3],d[:,6:10],d[:,3:6],d[:,13],d[:,10:13],view,K,720,540,packed=True)
            rgb=(rgb[0].clamp(0,1)*255).byte().cpu().numpy()
            if (alpha<.5).float().mean()>.001:print(i,angle,float((alpha<.5).float().mean()))
            row.append(c.resize(rgb,(320,240),interpolation=c.INTER_AREA))
        rows.append(np.hstack(row))
    for k in range(3):c.imwrite(str(OUT/f'views-{k}.jpg'),np.vstack(rows[3*k:3*k+3])[:,:,::-1],[1,96])
if __name__=='__main__':check()
