"""Losslessly repack extended Ultra splats for Memofoam Studio."""
import argparse, gzip, json, subprocess
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from zipfile import ZipFile
import numpy as np

ROOT=Path(__file__).resolve().parent
TABLE='native/geometry.gz'

def records(z,f):
    raw=gzip.decompress(z.read(f['file']))
    if len(raw)!=32*f['count']:raise ValueError('Unexpected splat size')
    a,b=np.frombuffer(raw,'u1').reshape(2,-1,16)
    return np.concatenate((a,b[:,6:]),axis=1),b[:,:6]

def pixels(g,K):
    # A projected pixel only proposes a match. All 26 geometry bytes must agree.
    x,y,z=g[:,:12].view('<f4').T
    w,h=round(2*K[2]),round(2*K[5])
    a=np.floor(K[0]*x/z+K[2]).astype('i').clip(0,w-1)
    b=np.floor(K[4]*y/z+K[5]).astype('i').clip(0,h-1)
    return b*w+a

def dictionary(z,s):
    if s.get('reconstruction',{}).get('camera')!='fixed':return None
    native=s['native']
    K=native['capture_intrinsics']
    size=round(2*K[2])*round(2*K[5])
    if not 0<size<=2000000:return None
    table=np.zeros((size,26),'u1')
    frames=native['frames']
    for i in np.unique(np.linspace(0,len(frames)-1,min(14,len(frames)),dtype=int)):
        f=frames[i]
        g=records(z,f)[0][f['subjectCount']:]
        table[pixels(g,K)]=g
    return table

def pack(z,f,K,table):
    g,c=records(z,f)
    chunks=[b'UX01',c.T.tobytes()]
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
    # Differences of the original bit patterns preserve signed zeros too.
    coords=g[:,:12].view('<u4')
    coords[1:]=coords[1:]-coords[:-1]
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
        meta=native['container']=dict(layout='ultra-v1')
        if table is not None:
            meta['geometryCount']=len(table)
            out.writestr(TABLE,gzip.compress(table.tobytes(),4,mtime=0))
        keys={f['file'] for f in frames}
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
        compact(src,ROOT/'out/Ultra-Compact'/src.parent.parent.name/src.parent.name/src.name,cache/'codec.mjs')
