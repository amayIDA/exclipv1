"""Create a full-motion Memofoam EXCLIP plus a self-contained local comparison viewer."""
from video_scene import *
from zipfile import ZipFile
import html,shutil,base64,argparse
from concurrent.futures import ThreadPoolExecutor
from universal_scene import AdaptiveShot
from universal_pose import landmarks

def chunk(data,key,b):
    (data/f'{key}.js').write_bytes(b'window.manualChunk("'+str(key).encode()+b'","'+base64.b64encode(b)+b'");')

def write_part(j,shot,part,begin,entries):
    dest=j.out/f'Part-{part:03}'
    data=dest/'manual-data';source=dest/'source'
    for directory in (data,source):directory.mkdir(parents=True,exist_ok=True)
    shutil.copyfile(j.cache/'viewer.js',data/'viewer.js')
    env=shot.world
    n=len(entries);fps=j.fps
    scene=dict(version=3,name=j.name+f' {part:03}',tracks=[],duration=n/fps,
        provenance='MoVieS depth, VGGT cameras, automatic segmentation and motion-compensated depth, estimated surfaces and view-dependent detail.',
        source_timing=dict(nominal_fps=fps,average_fps=fps),
        native=dict(fov=float(np.degrees(2*np.arctan(j.h*.5/shot.F))),aspect=j.w/j.h,splat_format='extended',frames=[],
        layers=dict(kind='world',environment='environment/static.packed.gz',count=int.from_bytes(env[-4:],'little')//32)))
    if hasattr(shot,'provenance'):scene['provenance']=shot.provenance
    if hasattr(shot,'report'):
        scene['reconstruction']=shot.report
        (dest/'reconstruction.json').write_text(json.dumps(shot.report,indent=2))
    scene['native'].update(capture_intrinsics=[shot.F,0,j.w/2,0,shot.F,j.h/2,0,0,1],
        rasterization=dict(reference_size=[j.w,j.h],covariance_floor=.062 if hasattr(shot,'report') else .30,opacity_compensation=False))
    poses=[]
    final=dest/(j.name+'.exclip')
    temp=final.with_suffix('.partial')
    with ZipFile(temp,'w') as archive:
        archive.writestr(scene['native']['layers']['environment'],env)
        chunk(data,'world',env)
        for index,(row,pose) in enumerate(entries):
            i=begin+index;stamp=index/fps
            key=f'native/{index:06}.packed.gz'
            blob=(j.cache/f'frame{i}.gz').read_bytes()
            archive.writestr(key,blob);chunk(data,index,blob)
            shutil.copyfile(j.source/f'{i}.jpg',source/f'{index}.jpg')
            scene['native']['frames'].append(dict(row,timestamp=stamp,file=key))
            poses.append(dict(pose,timestamp=stamp))
            if index==0:
                b=gzip.decompress(blob);count=len(b)//32
                pos=np.frombuffer(b,'<f4',count*4).reshape(-1,4)
                colors=np.frombuffer(b,'<f2',count*8,count*16).reshape(-1,8)
                scene['gaussians']=[[float(x),float(-y),float(-z),.025,.025,.025,*map(float,col[:3]),1,0,1] for (x,y,z,_),col in zip(pos[::max(1,count//650)],colors[::max(1,count//650)])]
        audio=data/'audio.m4a';tmp=j.cache/'audio.m4a'
        if tmp.exists():tmp.unlink()
        run=subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),'-v','error','-y','-ss',str(j.offset+begin/fps),'-i',str(j.video),'-t',str(n/fps),'-map','0:a:0?','-vn','-c:a','aac','-b:a','160k',str(tmp)],capture_output=True)
        if run.returncode==0 and tmp.exists() and tmp.stat().st_size:
            shutil.copyfile(tmp,audio);archive.write(audio,audio.name);scene['audio']=audio.name
        elif b'does not contain any stream' not in run.stderr and run.returncode:
            print('No audio added:',run.stderr.decode(errors='replace')[:200])
        dump=lambda x:json.dumps(x,allow_nan=False)
        (data/'scene.js').write_text('window.manualScene='+dump(scene)+';window.bookmarks='+dump(poses)+';window.calibration='+dump(dict(width=j.w,height=j.h,focal=shot.F))+';',encoding='utf8')
        scene['native']['capture_poses']=poses
        archive.writestr('scene.json',dump(scene))
    if temp.stat().st_size>=4*1024**3:raise ValueError('Clip exceeds Memofoam limit')
    subprocess.run(['node',str(BASE/'viewer/check.mjs'),str(j.cache/'codec.mjs'),str(temp)],check=True)
    temp.replace(final)
    print('Saved',final)
    return dest,n

def package(j,adaptive=True):
    parts=[]
    for lo,hi in zip(j.cuts,j.cuts[1:]):
        print('Reconstructing frames',lo+1,'through',hi)
        shot=(AdaptiveShot if adaptive else Shot)(j,lo,hi)
        if shot.fallback:print('Depth-based foreground on',len(shot.fallback),'frames without a confident object mask.')
        def save(i):
            blob,row,pose=shot.render(i)
            (j.cache/f'frame{i}.gz').write_bytes(blob)
            return len(blob),row,pose
        start=lo;entries=[];size=len(shot.world)
        workers=max(1,min(4,2800000//(j.w*j.h)))
        with ThreadPoolExecutor(workers) as pool:
            iterator=map(save,range(lo,hi)) if workers==1 else pool.map(save,range(lo,hi))
            for i,(sz,row,pose) in enumerate(iterator,lo):
                if len(entries)>=9900 or size+sz>3850000000:
                    parts.append(write_part(j,shot,len(parts)+1,start,entries))
                    start=i;entries=[];size=len(shot.world)
                size+=sz;entries.append((row,pose))
                if (i-lo)%50==0:print('Splats',i+1,'/',j.n)
        parts.append(write_part(j,shot,len(parts)+1,start,entries))
    template=(BASE/'viewer/index.html').read_text(encoding='utf8')
    for dest,n in parts:
        select=''
        if len(parts)>1:
            options=''.join(f'<option value="../{p.name}/Explore.html" {"selected" if p==dest else ""}>Part {i+1} / {len(parts)}</option>' for i,(p,_) in enumerate(parts))
            select='<select id="parts" aria-label="Choose part">'+options+'</select>'
        text=template
        for k,v in dict(NAME=html.escape(j.name),W=j.w,H=j.h,ASPECT=100*j.w/j.h,FPS=f'{j.fps:.4g}',LAST=n-1,PARTS=select).items():
            text=text.replace('@'+k+'@',str(v))
        if adaptive:
            controls=(BASE/'viewer/universal.js').read_text(encoding='utf8')
            text=text.replace('</body>','<script>'+controls+'</script></body>')
        (dest/'Explore.html').write_text(text,encoding='utf8')
    page=parts[0][0]/'Explore.html'
    (j.out/'Explore.html').write_text('<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=Part-001/Explore.html"><a href="Part-001/Explore.html">Open viewer</a>',encoding='utf8')
    return page

def completed(j,manifest,version):
    if not manifest.exists():return False
    try:
        rec=json.loads(manifest.read_text())
        return rec['version']==version and all((j.out/name).stat().st_size==size for name,size in rec['files'].items())
    except (OSError,ValueError,KeyError):
        return False

def exporter_version():
    version=hashlib.sha256()
    for path in [BASE/'make_exclip.py',BASE/'video_infer.py',BASE/'video_scene.py',BASE/'universal_scene.py',BASE/'universal_pose.py',BASE/'high_quality.py',*sorted((BASE/'viewer').glob('*'))]:
        if path.is_file():version.update(path.read_bytes())
    return version.hexdigest()

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('video',type=Path,nargs='?')
    parser.add_argument('--start',type=float,default=0)
    parser.add_argument('--seconds',type=float,default=0,help='0 processes the rest of the file')
    parser.add_argument('--open',action=argparse.BooleanOptionalAction,default=True)
    parser.add_argument('--rebuild',action='store_true',help='Recreate the EXCLIP and viewer using cached inference')
    parser.add_argument('--legacy',action='store_true',help='Use the original atlas-based exporter')
    args=parser.parse_args()
    if not args.video:
        from tkinter import Tk,filedialog
        window=Tk();window.withdraw()
        path=filedialog.askopenfilename(title='Choose video for 3D EXCLIP',filetypes=[('Video','*.mp4 *.mov *.mkv *.webm *.avi *.m4v *.mts'),('All files','*.*')])
        window.destroy()
        if not path:return
        args.video=Path(path)
    j=Job(args.video,args.start,args.seconds,universal=not args.legacy)
    os.chdir(BASE)
    print('Output',j.out)
    version=exporter_version()
    manifest=j.out/'completed.json'
    page=j.out/'Part-001'/'Explore.html'
    if not args.rebuild and completed(j,manifest,version):
        print('Already verified. Reusing',page)
        if args.open:os.startfile(page)
        return
    manifest.unlink(missing_ok=True)
    subprocess.run(['node',str(BASE/'viewer/build.cjs'),str(j.cache)],check=True)
    j.extract()
    print(j.w,'x',j.h,j.n,'frames at',j.fps,'FPS',len(j.cuts)-1,'shots')
    infer(j)
    if not args.legacy:
        landmarks(j);release()
    page=package(j,not args.legacy)
    files={str(f.relative_to(j.out)):f.stat().st_size for f in j.out.rglob('*') if f.is_file() and f.suffix in ('.exclip','.html','.js','.m4a','.jpg')}
    manifest.write_text(json.dumps(dict(version=version,files=files)))
    print('Viewer',page)
    if args.open:os.startfile(page)
if __name__=='__main__':main()
