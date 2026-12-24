"""Encode exact Ultra colors as corrections to an embedded source predictor."""
from compact_exclip import ROOT, TABLE, records, pixels, dictionary
from compact2_exclip import differences, predict, pack
import argparse,gzip,json,subprocess
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from zipfile import ZipFile
from scipy.spatial.transform import Rotation
import numpy as np
import cv2 as cv

KERNEL=np.array([1935,15425,30816,15425,1935],dtype='f8')
GROUP=32

def source(folder,i,wh):
    im=cv.imread(str(folder/'source'/f'{i}.jpg'))
    if im is None or im.shape[:2]!=tuple(wh[::-1]):
        raise ValueError('Expected the matching Ultra source folder')
    return im[:,:,::-1].copy()

def decorrelate(im):
    x=im.reshape(-1,3).copy()
    x[:,0]-=x[:,1]
    x[:,2]-=x[:,1]
    return x

def color_frame(z,row,pose,K,table,im,ref):
    g,c=records(z,row)
    # Use the same image-space address as the shared geometry where available.
    if table is not None:
        addr=pixels(g,K)
        start=row['subjectCount']
        ids=np.zeros(len(g),'<u4')
        hit=np.all(table[addr[start:]]==g[start:],axis=1)
        ids[start:]=np.where(hit,addr[start:]+1,0)
        literal=ids==0
        g=g[literal]
        lookup=differences(ids).view('u1').reshape(-1,4).T.tobytes()
    else:
        R=Rotation.from_quat(pose['quaternion']).as_matrix()
        flip=np.array([1,-1,-1])
        cam=((g[:,:12].view('<f4')*flip-pose['position'])@R)*flip
        addr=pixels(cam.astype('<f4').view('u1'),K)
        literal=slice(None)
        lookup=b''
    # All convolution accumulators stay below 2**53. The reader can use
    # integer-valued JS numbers, independent of the platform's JPEG decoder.
    blur=cv.sepFilter2D(im,cv.CV_64F,KERNEL,KERNEL,borderType=cv.BORDER_REFLECT_101)
    pred=np.floor((im.astype('f8')*38*65536**2-13*blur)/(25*2**18)+.5).clip(0,255*16384)
    codes=(pred/(255*16384)).astype('<f2').view('<u2').reshape(-1,3)
    error=c.copy().view('<u2')-codes[addr]
    image=decorrelate(im)
    stream=differences(image) if ref is None else image-ref
    index=differences(addr[literal].astype('<i4')).view('u1').reshape(-1,4)
    slope=predict(g)
    scale=g[:,16:22].view('<u2')
    scale[:,1:]-=scale[:,:1]
    raw=b''.join([b'UX03',len(g).to_bytes(4,'little'),stream.T.tobytes(),index.T.tobytes(),
                  error.view('u1').T.tobytes(),lookup,slope,g.T.tobytes()])
    return gzip.compress(raw,4,mtime=0)

def compact(src,dest,codec):
    if src.resolve()==dest.resolve() or dest.exists():raise FileExistsError(dest)
    dest.parent.mkdir(exist_ok=True,parents=True)
    temp=dest.with_suffix('.partial')
    with ZipFile(src) as z,ZipFile(temp,'w') as out:
        scene=json.loads(z.read('scene.json'))
        native=scene['native']
        if native.get('container') or native['splat_format']!='extended':
            raise ValueError('Expected original extended Ultra file')
        wh=native['rasterization']['reference_size']
        if min(wh)<3 or wh[0]*wh[1]>10000000:raise ValueError('Unsupported source dimensions')
        frames=native['frames']
        table=dictionary(z,scene)
        meta=native['container']=dict(layout='ultra-v3')
        if table is not None:
            meta['geometryCount']=len(table)
            out.writestr(TABLE,gzip.compress(table.tobytes(),4,mtime=0))
        if len(z.namelist())+(len(frames)+GROUP-1)//GROUP>10000:raise ValueError('Too many archive entries')
        env=native['layers']['environment']
        out.writestr(env,pack(z,dict(file=env,count=native['layers']['count']),None,None))
        keys={f['file'] for f in frames}|{env}
        for name in z.namelist():
            if name not in keys and name!='scene.json':out.writestr(name,z.read(name))
        with ThreadPoolExecutor(3) as pool:
            for start in range(0,len(frames),GROUP):
                end=min(start+GROUP,len(frames))
                ref=None
                if table is not None:
                    ref=decorrelate(source(src.parent,(start+end)//2,wh))
                    out.writestr(f'native/ref{start}.gz',gzip.compress(differences(ref).T.tobytes(),5,mtime=0))
                def encode(i):
                    return color_frame(z,frames[i],native['capture_poses'][i],native['capture_intrinsics'],
                                       table,source(src.parent,i,wh),ref)
                for i,data in enumerate(pool.map(encode,range(start,end)),start):
                    out.writestr(frames[i]['file'],data)
                print(src.stem,end,len(frames),flush=True)
        out.writestr('scene.json',json.dumps(scene,allow_nan=False),compress_type=8)
    subprocess.run(['node',str(ROOT/'viewer/compare-compact.mjs'),str(codec),str(src),str(temp)],check=True)
    temp.rename(dest)
    print(dest,src.stat().st_size,dest.stat().st_size,flush=True)

if __name__=='__main__':
    cv.setNumThreads(1)
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('files',type=Path,nargs='+')
    args=parser.parse_args()
    cache=ROOT/'temp/compact'
    cache.mkdir(exist_ok=True,parents=True)
    subprocess.run(['node',str(ROOT/'viewer/build.cjs'),str(cache)],check=True)
    for src in args.files:
        compact(src,ROOT/'out/Ultra-Compact3'/src.parent.parent.name/src.parent.name/src.name,cache/'codec.mjs')

