"""Add a depth-aware background and soft angular border to a full_depth EXCLIP."""
from pathlib import Path
from zipfile import ZipFile
from concurrent.futures import ThreadPoolExecutor
from collections import deque
import cv2, numpy as np, gzip, json, sys

cv2.setNumThreads(1)
H,W=135,180
Y,X=np.mgrid[:H,:W].astype(np.float32)
u=(X+.5-W/2)/H
v=(Y+.5-H/2)/H

def pack(x,y,z,rgb,sigma,alpha):
    p=np.zeros((16,z.size),np.uint8)
    p[:3]=np.clip(rgb.reshape(-1,3).T+.5,0,255).astype(np.uint8)
    p[3]=np.asarray(alpha).ravel()
    for i,c in enumerate((x,y,z)):
        a=c.astype('<f2').view('<u2').ravel()
        p[4+i*2]=a
        p[5+i*2]=a>>8
    p[10:12]=np.array([[255],[128]])
    p[12:15]=np.clip(np.rint((np.log(np.asarray(sigma).ravel())+12)*254/21)+1,1,255).astype('u1')
    return p

# Soft fallback beyond the camera frustum. Angular samples keep coverage when turning.
a,b=np.meshgrid(np.deg2rad(np.linspace(-91,91,320,dtype='f')),np.deg2rad(np.linspace(-77,77,256,dtype='f')))
sx=np.sin(a)*np.cos(b)
sy=np.sin(b)
sz=np.cos(a)*np.cos(b)
mx=np.clip(sx/np.maximum(sz,.01)*H+W/2-.5,0,W-1)
my=np.clip(sy/np.maximum(sz,.01)*H+H/2-.5,0,H-1)
shell=pack(38*sx,38*sy,38*sz,np.zeros((*a.shape,3)),.39,255)

def background(data):
    p=np.frombuffer(gzip.decompress(data),'u1').reshape(16,540,720)
    rgb=cv2.resize(np.ascontiguousarray(p[:3].transpose(1,2,0)),(W,H),interpolation=cv2.INTER_AREA).astype('f')
    z=(p[8].astype('<u2')+(p[9].astype('<u2')<<8)).view('<f2').astype('f')
    z=cv2.resize(z,(W,H),interpolation=cv2.INTER_AREA)
    layers=[]
    for radius in (3,12,32):
        # Propagate the deeper side of an occlusion, with normalized color weights.
        kernel=np.ones((2*radius+1,2*radius+1),np.uint8)
        deeper=cv2.dilate(z,kernel)
        seeds=(z>=.94*cv2.dilate(z,np.ones((radius+2,radius+2),np.uint8))).astype('f')
        weights=seeds*np.minimum(z,6)**3
        blur=lambda x: cv2.boxFilter(x,-1,kernel.shape,normalize=False)
        den=blur(weights)
        colors=blur(rgb*weights[...,None])/np.maximum(den[...,None],1e-7)
        colors=np.where((den>1e-6)[...,None],colors,rgb)
        d=deeper*1.035
        alpha=np.clip((deeper/z-1.025)*1600,0,255).astype('u1')
        layer=pack(u*d,v*d,d,colors,d*(.95/H),alpha)
        layer[:,alpha.ravel()==0]=0
        layers.append(layer)
    sky=shell.copy()
    far=cv2.GaussianBlur(colors,(0,0),3)
    sky[:3]=cv2.remap(far,mx,my,cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE).reshape(-1,3).T.clip(0,255)
    planes=np.concatenate([*layers,sky],axis=1)
    return gzip.compress(planes.tobytes(),compresslevel=2,mtime=0),planes.shape[1]

def main(source):
    dest=source.with_name(source.stem+'-Filled.exclip')
    tmp=dest.with_suffix('.partial')
    with ZipFile(source) as src,ZipFile(tmp,'w') as out,ThreadPoolExecutor(6) as pool:
        scene=json.loads(src.read('scene.json'))
        frames=scene['native']['frames']
        pending=deque()
        for i,f in enumerate(frames):
            while len(pending)<10 and i+len(pending)<len(frames):
                item=src.read(frames[i+len(pending)]['file'])
                pending.append((item,pool.submit(background,item)))
            data,task=pending.popleft()
            fill,count=task.result()
            out.writestr(f['file'],data)
            out.writestr(f['file'].replace('native/','fill/'),fill)
            if i%200==0: print(i+1,len(fill),round(tmp.stat().st_size/1e6,1),'MB')
        for key in src.namelist():
            if key!='scene.json' and not key.startswith('native/'): out.writestr(key,src.read(key))
        scene['native']['fill']=dict(dir='fill',count=count,shuffle=True,method='Three depth extensions and extrapolated angular background')
        scene['name']+=' • Filled'
        scene['provenance']+='; auxiliary background colors extrapolated from visible surfaces.'
        out.writestr('scene.json',json.dumps(scene))
    if tmp.stat().st_size>=4*1024**3: raise ValueError('Studio file limit exceeded')
    tmp.replace(dest)
    print(dest,dest.stat().st_size)

if __name__=='__main__': main(Path(sys.argv[1]))
