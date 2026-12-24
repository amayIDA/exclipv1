from ride_check import *
from ride_observed import folder
out=Path('out/Field-Study')
out.mkdir(exist_ok=True)
K=torch.tensor([[[F,0,360],[0,F,270],[0,0,1]]],device='cuda')
def render(world,path,i):
    d=torch.cat([world,unpack(path/f'{i:04}.gz')])
    mat=np.eye(4);mat[:3,:3]=R[i].T;mat[:3,3]=-R[i].T@T[i]
    view=torch.tensor(mat[None],device='cuda',dtype=torch.float32)
    rgb,alpha,_=rasterization(d[:,:3],d[:,6:10],d[:,3:6],d[:,13],d[:,10:13],view,K,720,540,packed=True)
    return (rgb[0].clamp(0,1)*255).byte().cpu().numpy()[:,:,::-1]
@torch.inference_mode()
def run(ids):
    world=unpack(folder/'world.gz');old=unpack(root/'world.gz')
    rows=[];metrics=[]
    for i in ids:
        f=frame(i)
        actual=render(world,folder,i)
        before=render(old,root/'stable',i)
        mask=c.dilate(np.logical_or.reduce(masks(i)).astype('u1'),np.ones((21,21),'u1'))==0
        errs=[c.absdiff(f,r)[mask].mean() for r in [before,actual]]
        metrics.append([i,*errs])
        if i%100==0:print(i,errs)
        if i in [0,485,800,1070,1240,1415]:
            row=np.hstack([c.resize(v,(360,270),interpolation=c.INTER_AREA) for v in (f,before,actual)])
            for j,title in enumerate(['Source   %.2fs'%(i/30),'Previous 3D','Updated 3D']):
                c.rectangle(row,(j*360,0),(j*360+359,24),(23,30,26),-1)
                c.putText(row,title,(j*360+10,17),c.FONT_HERSHEY_SIMPLEX,.48,(245,245,245),1,c.LINE_AA)
            rows.append(row)
            c.imwrite(str(out/'Comparison.jpg'),np.vstack(rows),[1,96])
    np.savetxt(out/'background-error.csv',metrics,header='frame,previous_mae,new_mae',delimiter=',',fmt='%.4f')
    print('Mean',np.mean(metrics,axis=0))
if __name__=='__main__':run(range(N))
