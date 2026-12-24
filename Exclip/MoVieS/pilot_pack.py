import imageio_ffmpeg as ff,subprocess,gzip,json,sys
from zipfile import ZipFile
from pilot_world import D,F,T,R,Rot,np,Path
OUT=Path('out/World-Pilot')
OUT.mkdir(parents=True,exist_ok=True)
src=next((Path.home()/'Downloads').glob('*beginner*obsessed*.mp4'))
subprocess.run([ff.get_ffmpeg_exe(),'-loglevel','error','-y','-ss','13','-i',str(src),'-t','5','-vn','-c:a','aac','-b:a','160k',str(D/'pilot.m4a')],check=True)
proc=subprocess.Popen(['node','../../MEMO-mine/apps/studio/native-pack-extended.mjs'],text=True,stdin=subprocess.PIPE,stdout=subprocess.PIPE)
def encode(data,key):
    assert data.shape[1]==14 and np.isfinite(data).all() and (data[:,3:6]>0).all()
    raw=D/'pilot.f32'; packed=D/'pilot.gz'
    data.astype('<f4',copy=False).tofile(raw)
    print(json.dumps(dict(input=str(raw),output=str(packed))),file=proc.stdin,flush=True)
    result=json.loads(proc.stdout.readline())
    if result.get('count')!=len(data):raise RuntimeError(result)
    out.write(packed,key)
    return len(data)
flip=np.diag([1,-1,-1])
frames=[];poses=[]
target=OUT/'Shared-World-13-18.exclip'
tmp=target.with_suffix('.part')
try:
    with ZipFile(tmp,'w') as out:
        world=np.load(D/'world.npy')
        name='environment/static.packed.gz'
        n=encode(world,name)
        print('background',n)
        for i in range(150):
            actor=np.load(D/f'actors/{i:03}.npy')
            key=f'native/{i:06}.packed.gz'
            count=encode(actor,key)
            frames.append(dict(file=key,timestamp=i/30,count=count))
            poses.append(dict(timestamp=i/30,position=(flip@T[i]).tolist(),quaternion=Rot.from_matrix(flip@R[i]@flip).as_quat().tolist()))
            if i==0:
                preview=actor[::1000,:][:,[0,1,2,3,4,5,10,11,12,13]].copy()
                preview[:,1:3]*=-1
            if i%25==0:print(i,count)
        scene=dict(version=3,name='Field ride • Shared world • 13–18s',duration=5,
            provenance='Tracked 150 views. Assumed planar terrain and distant panorama. SAM2 masks, MoVieS depth, estimated silhouette thickness and hidden basket bars. Unseen colors extrapolated.',
            gaussians=[x+[0,1] for x in preview.tolist()],audio='audio.m4a',tracks=[],
            native=dict(frames=frames,fov=float(np.degrees(2*np.arctan(270/F))),aspect=720/540,
                splat_format='extended',capture_poses=poses,layers=dict(kind='world',environment=name,count=n)))
        out.write(D/'pilot.m4a','audio.m4a')
        out.writestr('scene.json',json.dumps(scene,allow_nan=False))
    tmp.replace(target)
    print(target,target.stat().st_size)
finally:
    proc.stdin.close();proc.wait()
