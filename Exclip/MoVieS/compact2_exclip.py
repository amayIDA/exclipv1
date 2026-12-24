"""Losslessly repack extended Ultra splats for Memofoam Studio."""
import argparse, gzip, json, subprocess
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from zipfile import ZipFile
import numpy as np

from compact_exclip import ROOT, TABLE, records, pixels, dictionary

def differences(values):
    return np.diff(values,axis=0,prepend=np.zeros_like(values[:1]))

def predict(g):
    # Exact Ultra grid. Reserve an out-of-range code for negative zero.
    pos=g[:,:12].view('<f4')
    if np.any(~np.isfinite(pos)) or np.any(np.abs(pos)>=32768):
        raise ValueError("Coordinates outside the Ultra grid")
    scaled=(pos*16384).astype('<i4')
    if not np.array_equal(scaled.astype('f')/16384,pos):
        raise ValueError("Off-grid position")
    scaled[(pos==0)&np.signbit(pos)]=-1073741824
    delta=differences(scaled)
    # Local slope from changes in depth to changes in x and y. Send the
    # integer coefficients so decoder arithmetic is independent of the fit.
    blocks=np.pad(delta,((0,(-len(g))%32),(0,0))).reshape(-1,32,3).astype('f')
    z=blocks[:,:,2:]
    slope=((z-z.mean(1,keepdims=True))*blocks[:,:,:2]).sum(1)/np.maximum(1,z.var(1)*32)
    slope=np.clip(np.rint(slope*128),-127,127).astype('i1')
    estimate=(np.repeat(slope,32,axis=0)[:len(g)]*delta[:,2:].astype('i8')+64)//128
    delta[:,:2]-=estimate.astype('i4')
    g[:,:12].view('<u4')[:]=((delta<<1)^(delta>>31)).astype('u4')
    return slope.tobytes()

def pack(z,f,K,table):
    g,c=records(z,f)
    colors=c.copy().view('<i2')
    colors[:,0]-=colors[:,1]
    colors[:,2]-=colors[:,1]
    d=differences(colors)
    rgb=((d<<1)^(d>>15)).astype('<u2').view('u1')
    chunks=[rgb.T.tobytes()]
    if table is not None:
        start=f['subjectCount']
        ids=np.zeros(len(g),'<u4')
        detail=g[start:]
        addr=pixels(detail,K)
        hit=np.all(table[addr]==detail,axis=1)
        ids[start:]=np.where(hit,addr+1,0)
        g=g[ids==0]
        ids[1:]=ids[1:]-ids[:-1]
        chunks.append(ids.view('u1').reshape(-1,4).T.tobytes())
    chunks.insert(0,b'UX02'+len(g).to_bytes(4,'little'))
    chunks.append(predict(g))
    scale=g[:,16:22].view('<u2')
    scale[:,1:]=scale[:,1:]-scale[:,:1]
    chunks.append(g.T.tobytes())
    return gzip.compress(b''.join(chunks),compresslevel=4,mtime=0)

def compact(src,dest,codec):
    if src.resolve()==dest.resolve() or dest.exists():raise FileExistsError(dest)
    dest.parent.mkdir(exist_ok=True,parents=True)
    temp=dest.with_suffix('.partial')
    with ZipFile(src) as z,ZipFile(temp,'w') as out:
        scene=json.loads(z.read('scene.json'))
        native=scene['native']
        if native.get('container') or native['splat_format']!='extended':
            raise ValueError('Expected original extended Ultra file')
        frames=native['frames']
        table=dictionary(z,scene)
        meta=native['container']=dict(layout='ultra-v2')
        if table is not None:
            meta['geometryCount']=len(table)
            out.writestr(TABLE,gzip.compress(table.tobytes(),4,mtime=0))
        env=native['layers']['environment']
        world=pack(z,dict(file=env,count=native['layers']['count']),None,None)
        out.writestr(env,world)
        keys={f['file'] for f in frames}|{env}
        for name in z.namelist():
            if name not in keys and name!='scene.json':out.writestr(name,z.read(name))
        with ThreadPoolExecutor(5) as pool:
            for start in range(0,len(frames),10):
                batch=frames[start:start+10]
                for f,data in zip(batch,pool.map(lambda row:pack(z,row,native.get('capture_intrinsics'),table),batch)):
                    out.writestr(f['file'],data)
                if start%100==0:print(src.stem,start,len(frames),flush=True)
        out.writestr('scene.json',json.dumps(scene,allow_nan=False))
    subprocess.run(['node',str(ROOT/'viewer/compare-compact.mjs'),str(codec),str(src),str(temp)],check=True)
    temp.rename(dest)
    print(dest,src.stat().st_size,dest.stat().st_size,flush=True)

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('files',type=Path,nargs='+')
    args=parser.parse_args()
    cache=ROOT/'temp/compact'
    cache.mkdir(exist_ok=True,parents=True)
    subprocess.run(['node',str(ROOT/'viewer/build.cjs'),str(cache)],check=True)
    for src in args.files:
        compact(src,ROOT/'out/Ultra-Compact2'/src.parent.parent.name/src.parent.name/src.name,cache/'codec.mjs')
