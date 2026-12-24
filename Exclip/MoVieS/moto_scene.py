from moto import *
import gzip,json,shutil,base64
from scipy.ndimage import distance_transform_edt
from zipfile import ZipFile
from concurrent.futures import ThreadPoolExecutor
c.setNumThreads(1)
out=Path('out/Motocross');data=out/'manual-data'
for p in [out,data,out/'source']:p.mkdir(exist_ok=True,parents=True)
pose=np.load(root/'pose.npz')
R=pose['R'].astype('f');T=pose['T'].astype('f')
boxes=np.array([c.boundingRect((mask(i)==1).astype('u1')) for i in range(N)])
D=F*.81/smooth(boxes[:,2].astype(float),1.6,mode='nearest')
D[40:]=np.interp(np.arange(40,N),[40,44,49,53,59],[D[40],5,4.55,4.9,5.7])
D=smooth(D,1.25,mode='nearest')
def depths():
    a=np.zeros((N,308,560),'f');weight=np.zeros(N)
    for j in range(0,49,8):
        for k,d in enumerate(np.load(root/f'd{j}.npy')):
            m=c.resize(mask(j+k),(560,308),interpolation=0)
            w=min(k+1,12-k,4)
            a[j+k]+=d/np.median(d[m==1])*w;weight[j+k]+=w
    a/=weight[:,None,None]
    gray=[c.resize(c.cvtColor(frame(i),c.COLOR_BGR2GRAY),(560,308)) for i in range(N)]
    labels=[c.resize(mask(i),(560,308),interpolation=0) for i in range(N)]
    xy=np.indices((308,560),dtype='f')[::-1].transpose(1,2,0)
    flow=c.DISOpticalFlow_create(c.DISOPTICAL_FLOW_PRESET_MEDIUM)
    result=[]
    for i in range(N):
        z=a[i].copy();wt=np.ones_like(z)
        for j in (i-1,i+1):
            if j<0 or j>=N:continue
            uv=xy+flow.calc(gray[i],gray[j],None)
            def warp(v,mode=1):return c.remap(v,uv,None,mode)
            prev=warp(a[j])
            w=(warp(labels[j],0)==labels[i])*.88*np.clip(1-c.absdiff(gray[i],warp(gray[j]))/55,0,1)*np.clip(1-np.abs(a[i]-prev)/.26,0,1)
            z+=prev*w;wt+=w
        result.append(z/wt)
    return np.array(result)
def encode(p,col,s):
    n=len(s);a=np.zeros((n,4),'<f4');b=np.empty((n,8),'<f2')
    a[:,:3]=np.round(p*16384)/16384;a.view('<f2')[:,6]=1
    b[:,:3]=col[:,::-1].clip(0,255)/255.
    b[:,3:6]=(np.round(np.log(s)*48)/48)[:,None];b.view('<u4')[:,3]=525311
    assert np.isfinite(a).all() and np.isfinite(b[:,:6]).all() and n<=2000000
    return gzip.compress(a.tobytes()+b.tobytes(),compresslevel=2,mtime=0)
def ray(x,y):return np.stack([(x+.5-W/2)/F,(y+.5-H/2)/F,np.ones_like(x)],-1).astype('f')
def world():
    scale=1130;h,w=560,2770
    sums=np.zeros((h,w,5),'f');floor=np.zeros((h,w),'f')
    y,x=np.mgrid[1:H:3,1:W:3].astype('f')
    rays=ray(x,y)
    edge=np.minimum.reduce([x,W-x,y,H-y])/140
    for i in range(N):
        m=c.dilate((mask(i)>0).astype('u1'),np.ones((33,33),'u1'))[1::3,1::3]
        q=rays@R[i].T
        a=np.rint((np.arctan2(q[:,:,0],q[:,:,2])+.29)*scale).astype(int)
        b=np.rint((np.arctan2(q[:,:,1],np.hypot(q[:,:,0],q[:,:,2]))+.205)*scale).astype(int)
        valid=(a>=0)&(a<w)&(b>=0)&(b<h)
        np.maximum.at(floor,(b[valid],a[valid]),D[i]+1.65)
        ok=valid&(m==0)
        z=c.resize(dep[i],(640,360))
        dist=D[i]*(1.28+np.clip(z-1,-.15,2)*1.65)
        rgb=c.resize(frame(i),(640,360),interpolation=c.INTER_AREA)
        wt=np.clip(edge[ok],.02,1)**2
        np.add.at(sums,(b[ok],a[ok]),np.column_stack([wt,rgb[ok]*wt[:,None],dist[ok]*wt]))
    d,idx=distance_transform_edt(sums[:,:,0]==0,return_indices=True)
    v=sums[:,:,1:]/np.maximum(sums[:,:,:1],1.e-6)
    v=v[tuple(idx)]
    for k in (2,8,26,64):
        v+=(c.blur(v,(k,k))-v)*np.clip(d/k,0,1)[:,:,None]
    # Extend only the unseen margin at the beginning of the pan. Continue
    # terrain at the local elevation, skipping the distant rider on the left.
    edge=int((.29-np.arctan(W/(2*F)))*scale)
    col=np.arange(edge)
    v[:,:edge]=v[:,edge+np.minimum(2*(edge-col),180)]
    rad0=c.GaussianBlur(v[:,:,3],(0,0),6)
    floor[:,:edge]=np.maximum(floor[:,:edge],D[0]+1.65)
    c.imwrite(str(root/'panorama.jpg'),c.resize(v[:,:,:3],(1108,224)).astype('u1'))
    el,az=np.mgrid[:h,:w].astype('f')/scale
    el-=.205;az-=.29
    rad=np.maximum(rad0,c.dilate(floor,np.ones((19,19),'u1')))
    rad=c.GaussianBlur(rad,(0,0),3)
    p=np.stack([np.sin(az)*np.cos(el),np.sin(el),np.cos(az)*np.cos(el)],2)*rad[...,None]
    # Extend coverage beyond the recorded pan, using only colors at the scene margins.
    u,t=np.mgrid[-1.57:1.58:.009,-np.pi:np.pi:.009].astype('f')
    extra=(u<-.20)|(u>.286)|(t<-.284)|(t>2.15)
    u=u[extra];t=t[extra]
    far=108*np.column_stack([np.sin(t)*np.cos(u),np.sin(u),np.cos(t)*np.cos(u)])
    colors=c.GaussianBlur(v[:,:,:3],(0,0),32)[np.clip(((u+.205)*scale).astype(int),0,h-1),np.clip(((t+.29)*scale).astype(int),0,w-1)]
    (root/'world.gz').write_bytes(encode(np.vstack((p.reshape(-1,3),far)),np.vstack((v[:,:,:3].reshape(-1,3),colors)),np.r_[rad.ravel()*.79/scale,np.full(len(far),.87)]))
if __name__=='__main__':
    dep=depths();np.save(root/'depth.npy',dep)
    print('world');world();print('ready')
else:dep=np.load(root/'depth.npy')
