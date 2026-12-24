from ride_align import *
dst=root/'feather'
if not all((dst/f'{i:04}.gz').is_file() for i in range(N)):
    raise RuntimeError('Run ride_feather.py to finish all frames before packaging.')
from zipfile import ZipFile
import json,base64
OUT=Path('out/Field-Study')
data=OUT/'manual-data'
data.mkdir(exist_ok=True,parents=True)
dest=OUT/'Field-Study.exclip'
def chunk(name,file,key):
    b=file.read_bytes()
    count=int.from_bytes(b[-4:],'little')//32
    assert 0<count<=2000000
    archive.writestr(key,b)
    (data/(str(name)+'.js')).write_bytes(b'window.manualChunk("'+str(name).encode()+b'","'+base64.b64encode(b)+b'");')
    return count
def setup():
    world='environment/static.packed.gz'
    env=chunk('world',root/'observed'/'world.gz',world)
    poses=[];frames=[]
    flip=np.diag([1,-1,-1])
    for i in range(N):
        name=f'native/{i:06d}.packed.gz'
        count=chunk(i,dst/f'{i:04}.gz',name)
        poses.append(dict(timestamp=i/30,position=(flip@T[i]).tolist(),quaternion=Rot.from_matrix(flip@R[i]@flip).as_quat().tolist(),distance=float(anchor[i])))
        frames.append(dict(timestamp=i/30,file=name,count=count))
    print('Frames',len(frames),'splats',min(f['count'] for f in frames),max(f['count'] for f in frames))
    first=scene_object(0,soft=True)
    previews=[[*map(float,flip@p),float(s),float(s),float(s),*(bgr[::-1]/255).tolist(),1,0,1] for p,bgr,s in zip(*(v[::1400] for v in first))]
    audio=next(Path('out').glob('FullFPS-6abcf28234b2/source.m4a')).read_bytes()
    (data/'audio.m4a').write_bytes(audio)
    archive.writestr('audio.m4a',audio)
    scene=dict(version=3,name='Field ride • Field study • 720 × 540 • 30 FPS',duration=N/30,gaussians=previews,audio='audio.m4a',tracks=[],
        provenance='Monocular reconstruction with tracked silhouettes, inferred rear surfaces, observed bicycle parts, multi-view terrain and view-dependent edge and background details.',
        source_timing=dict(nominal_fps=30,average_fps=30,time_base='1/15360'),
        native=dict(frames=frames,fov=float(np.degrees(2*np.arctan(270/F))),aspect=720/540,
        splat_format='extended',layers=dict(kind='world',environment=world,count=env)))
    source=OUT/'source'
    source.mkdir(exist_ok=True)
    for i,row in enumerate(frames):
        row['subjectCount']=int((dst/f'{i:04}.count').read_text())
        mask=np.logical_or.reduce(masks(i)).astype('u1')
        row['edgeEnd']=row['subjectCount']+int((c.dilate(mask,np.ones((11,11),'u1'))-mask).sum())
        assert row['subjectCount']<row['edgeEnd']<=row['count']
        (source/f'{i}.jpg').write_bytes(shot(i).read_bytes())
    (data/'scene.js').write_text('window.manualScene='+json.dumps(scene)+';window.bookmarks='+json.dumps(poses)+';',encoding='utf8')
    scene['native']['capture_poses']=[dict(poses[0],timestamp=f['timestamp']) for f in frames]
    archive.writestr('scene.json',json.dumps(scene,allow_nan=False))
if __name__=='__main__':
    tmp=dest.with_suffix('.part')
    with ZipFile(tmp,'w') as archive:setup()
    assert tmp.stat().st_size<4*1024**3
    tmp.replace(dest)
    print(dest,dest.stat().st_size)

