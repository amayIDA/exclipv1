import torch,cv2 as cv, numpy as np, sys
from gsplat import rasterization
from pilot_world import F,R,T,Rot,D
from pathlib import Path
import imageio.v2 as io
OUT=Path('out/World-Pilot')
OUT.mkdir(exist_ok=True)
@torch.inference_mode()
def main():
    world=torch.as_tensor(np.load(D/'world.npy'),device='cuda')
    K=torch.tensor([[[F,0,360],[0,F,270],[0,0,1]]],device='cuda')
    def render(i,angle=0):
        a=torch.as_tensor(np.load(D/f'actors/{i:03}.npy'),device='cuda')
        d=torch.cat([world,a])
        rr=R[i]@Rot.from_euler('y',angle,degrees=True).as_matrix()
        eye=T[i]+(R[i][:,2]-rr[:,2])*.79
        mat=np.eye(4)
        mat[:3,:3]=rr.T;mat[:3,3]=-rr.T@eye
        c=torch.tensor(mat[None],device='cuda',dtype=torch.float32)
        rgb,alpha,_=rasterization(d[:,:3],d[:,6:10],d[:,3:6],d[:,13],d[:,10:13],c,K,720,540,packed=True)
        return (rgb[0].clamp(0,1)*255).byte().cpu().numpy(),float((alpha<.5).float().mean())
    rows=[]
    for i in [0,75,149]:
        row=[]
        for angle in [-20,0,20]:
            rgb,miss=render(i,angle)
            print(i,angle,round(miss,5))
            row.append(cv.resize(rgb,(360,270),interpolation=cv.INTER_AREA))
        rows.append(np.hstack(row))
    cv.imwrite(str(OUT/'views.jpg'),np.vstack(rows)[:,:,::-1],[1,96])
    if '--video' in sys.argv:
        with io.get_writer(str(OUT/'orbit.mp4'),fps=30,macro_block_size=1,quality=9) as out:
            for i in range(150):
                a=19*np.sin(2*np.pi*i/149)
                out.append_data(render(i,a)[0])
            for a in 26*np.sin(np.linspace(0,2*np.pi,121)):
                out.append_data(render(149,a)[0])
if __name__=='__main__':main()
