"""Encode every original frame as camera-local Spark splats in a compact EXCLIP."""
import argparse, gzip, json, subprocess, time
from concurrent.futures import ThreadPoolExecutor
from collections import deque
from zipfile import ZipFile
import imageio_ffmpeg
from full_depth import folder, Path, cv2, np


def package(video, wait=False):
    dest=folder(video)
    timing=json.loads((dest/'timing.json').read_text())
    w,h,fps,n=[timing[k] for k in ('width','height','fps','count')]
    x=(np.arange(w,dtype=np.float32)+.5-w/2)/h
    y=(np.arange(h,dtype=np.float32)[:,None]+.5-h/2)/h
    def depth(i):
        f=dest/f'{i:06}.npy'
        deadline=time.monotonic()+180
        while wait and not f.exists() and time.monotonic()<deadline: time.sleep(.25)
        return np.load(f).astype(np.float32)

    def encode(i,bgr):
        z=depth(i)
        # Smooth depth noise only where nearby frames agree. Keep discontinuities.
        near=depth(max(0,i-1))
        far=depth(min(n-1,i+1))
        mid=np.maximum(np.minimum(near,far),np.minimum(z,np.maximum(near,far)))
        z+=np.where(np.abs(mid-z)<.035*z,.6*(mid-z),0)
        z=np.clip(z,.05,32)
        # Spark packed layout: RGBA8, XYZ half, identity rotation, log scales.
        planes=np.empty((16,h,w),np.uint8)
        planes[:3]=bgr[:,:,::-1].transpose(2,0,1)
        planes[3]=255
        for index,coord in enumerate((z*x,z*y,z)):
            half=coord.astype('<f2').view('<u2')
            planes[4+2*index]=half
            planes[5+2*index]=half>>8
        planes[10]=255
        planes[11]=128
        size=.64*z/h
        def scale(s):
            return np.clip(np.rint((np.log(s)+12)*(254/21))+1,1,255).astype(np.uint8)
        planes[12]=planes[13]=scale(size)
        planes[14]=scale(.32*size)
        planes[15]=0
        preview=[]
        if i==0:
            for r in range(h//16,h,max(1,h//8)):
                for c in range(w//24,w,max(1,w//12)):
                    s=float(size[r,c])
                    d=float(z[r,c])
                    preview.append([float(x[c])*d,-float(y[r,0])*d,-d,s,s,s*.32,
                                    *(bgr[r,c,::-1]/255).tolist(),1,0,1])
        return gzip.compress(planes.tobytes(),compresslevel=2,mtime=0),preview

    audio=dest/'source.m4a'
    audio_result=subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),'-loglevel','error','-y','-i',str(video),
                    '-vn','-c:a','aac','-b:a','160k',str(audio)],check=False)
    final=dest/f'Full-{w}x{h}-{fps:g}fps.exclip'
    temp=final.with_suffix('.partial')
    cap=cv2.VideoCapture(str(video))
    pending=deque()
    frames=[]
    with ZipFile(temp,'w') as archive, ThreadPoolExecutor(max_workers=6) as pool:
        for i in range(n):
            while len(pending)<12 and i+len(pending)<n:
                ok,frame=cap.read()
                if not ok: raise ValueError('Unexpected end of video')
                pending.append(pool.submit(encode,i+len(pending),frame))
            packed,preview=pending.popleft().result()
            if i==0: first=preview
            file=f'native/{i:06d}.packed.gz'
            archive.writestr(file,packed)
            frames.append(dict(file=file,timestamp=i/fps,count=h*w))
            if i%100==0: print(i+1,round(temp.stat().st_size/1e6,2),'MB')
        scene=dict(version=3,name=f'{video.stem[:47]} • {fps:g} FPS',duration=n/fps,
            provenance='Original RGB frames with camera-local MoVieS depth, one Gaussian per pixel',
            gaussians=first,tracks=[],
            native=dict(fov=float(np.degrees(2*np.arctan(.5))),aspect=w/h,frames=frames,
                        splat_format='packed',container=dict(shuffle=True,key=0)))
        if audio_result.returncode==0 and audio.exists() and audio.stat().st_size:
            archive.write(audio,'source.m4a')
            scene['audio']='source.m4a'
        archive.writestr('scene.json',json.dumps(scene,allow_nan=False))
    cap.release()
    if temp.stat().st_size>=4*1024**3: raise ValueError('Over Studio size limit')
    temp.replace(final)
    print(final,final.stat().st_size)

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('video',type=Path)
    p.add_argument('--wait',action='store_true')
    a=p.parse_args()
    package(a.video,a.wait)
