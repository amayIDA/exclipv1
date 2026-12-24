"""Full clip reconstruction. All frame numbers and camera estimates are local to a job."""
from pathlib import Path
import os,sys,math,subprocess,json,hashlib,re,gc
import cv2 as c,numpy as np
from scipy.spatial.transform import Rotation as Rot,Slerp
from scipy.ndimage import gaussian_filter1d
import imageio_ffmpeg
BASE=Path(__file__).resolve().parent
sys.path.insert(0,str(BASE/'extensions/vggt'))
c.setNumThreads(1)

class Job:
    def __init__(self,video,start=0,seconds=0,*,universal=False):
        self.video=Path(video).resolve(strict=True)
        if not self.video.is_file() or not all(math.isfinite(v) and v>=0 for v in (start,seconds)):
            raise ValueError('Choose a video and nonnegative times.')
        tag=hashlib.sha256(f'v1:{start:g}:{seconds:g}'.encode())
        with self.video.open('rb') as f:
            for b in iter(lambda:f.read(2**20),b''):tag.update(b)
        self.name=re.sub('[^a-zA-Z0-9_-]+','_',self.video.stem)[:35] or 'Video'
        self.out=BASE/'out'/('EXCLIP-'+self.name+'-'+tag.hexdigest()[:12])
        self.cache=BASE/'temp'/'exclip'/tag.hexdigest()[:16]
        self.source=self.out/'source';self.data=self.out/'manual-data'
        if universal:
            self.out=BASE/'out'/('Ultra-'+self.out.name)
            self.data=self.out/'manual-data'
            if not self.source.exists():self.source=self.out/'source'
        for p in (self.source,self.data,self.cache):p.mkdir(parents=True,exist_ok=True)
        self.start=start;self.seconds=seconds

    def rgb(self,i):
        return c.imread(str(self.source/f'{i}.jpg'))
    def mask(self,i):
        track=self.cache/f'track{i}.png'
        return c.imread(str(track if track.exists() else self.cache/f'm{i}.png'),0)
    def extract(self):
        rec=self.cache/'info.json'
        if rec.exists():
            info=json.loads(rec.read_text())
            if all((self.source/f'{i}.jpg').exists() for i in range(info['n'])):
                vars(self).update(info);return
        cap=c.VideoCapture(str(self.video))
        fps=cap.get(c.CAP_PROP_FPS)
        if not cap.isOpened() or not 0<fps<10000:raise ValueError('Cannot decode this video')
        first=round(self.start*fps)
        if first and not cap.set(c.CAP_PROP_POS_FRAMES,first):raise ValueError('Cannot seek to that time')
        n=0;prev=None;cuts=[0]
        while not self.seconds or n<max(1,round(self.seconds*fps)):
            ok,f=cap.read()
            if not ok:break
            h,w=f.shape[:2]
            if not c.imwrite(str(self.source/f'{n}.jpg'),f,[1,99]):raise IOError('Could not save source frame')
            thumb=c.resize(f,(80,50),interpolation=c.INTER_AREA)
            if prev is not None and c.absdiff(prev,thumb).mean()>54:
                hist=lambda x:c.calcHist([x],[0,1,2],None,[8]*3,[0,256]*3)
                if c.compareHist(hist(prev),hist(thumb),c.HISTCMP_BHATTACHARYYA)>.68:cuts.append(n)
            prev=thumb;n+=1
        cap.release()
        if not n:raise ValueError('No frames in the selected interval')
        info=dict(n=n,w=w,h=h,fps=fps,offset=first/fps,cuts=cuts+[n])
        rec.write_text(json.dumps(info));vars(self).update(info)
    def windows(self,step=9):
        for lo,hi in zip(self.cuts,self.cuts[1:]):
            for i in range(lo,hi,step):
                yield lo,i,np.arange(max(lo,i-2),min(i+step+1,hi))

def release():
    import torch
    gc.collect();torch.cuda.empty_cache()

def detect(job,models=None):
    import torch,torchvision
    if all((job.cache/f'm{i}.png').exists() for i in range(job.n)):return
    weights=torchvision.models.detection.MaskRCNN_ResNet50_FPN_Weights.DEFAULT
    model=(models or {}).get('detector')
    if model is None:
        model=torchvision.models.detection.maskrcnn_resnet50_fpn(weights=weights,min_size=640,max_size=1024).eval().cuda()
        if models is not None:models['detector']=model
    # People, vehicles, animals and sports equipment. Keep multiple subjects.
    with torch.inference_mode():
        for i in range(job.n):
            dest=job.cache/f'm{i}.png'
            if dest.exists():continue
            f=job.rgb(i);s=min(1,1024/max(f.shape))
            a=c.resize(f,None,fx=s,fy=s,interpolation=c.INTER_AREA)
            o=model([torch.tensor(a[:,:,::-1].copy(),device='cuda').permute(2,0,1).float()/255])[0]
            ids=o['labels'];score=o['scores']
            keep=((ids<=9)|((ids>=15)&(ids<=25))|((ids>=34)&(ids<=43)))&(score>.52)
            m=np.zeros(a.shape[:2],np.uint8)
            for label,prob in zip(ids[keep].cpu().tolist(),o['masks'][keep,0].cpu().numpy()):
                m[(prob>.46)&(m==0)]=label
            tmp=dest.with_suffix('.tmp.png')
            if not c.imwrite(str(tmp),m):raise IOError(tmp)
            tmp.replace(dest)
            if i%50==0:print('Masks',i+1,job.n)
def track(j,models=None):
    """Seed SAM 2 automatically and keep newly entering detections."""
    import torch,tempfile
    if all((j.cache/f'track{i}.png').exists() for i in range(j.n)):return
    home=BASE.parent.parent/'MEMO-test'
    sys.path.extend([str(home/'.sam2-src'),str(home/'.sam2-deps')])
    from sam2.build_sam import build_sam2_video_predictor
    net=(models or {}).get('tracker')
    with torch.inference_mode(),torch.autocast('cuda',dtype=torch.bfloat16):
        for lo,hi in zip(j.cuts,j.cuts[1:]):
            for start in range(lo,hi,48):
                ids=range(start,min(hi,start+48))
                paths=[j.cache/f'track{i}.png' for i in ids]
                if all(p.exists() for p in paths):continue
                masks=[c.imread(str(j.cache/f'm{i}.png'),0) for i in ids]
                area=np.array([np.count_nonzero(m) for m in masks])
                seed=int(np.argmax(area))
                if area[seed]>30 and len(ids)>1:
                    if net is None:
                        net=build_sam2_video_predictor('configs/sam2.1/sam2.1_hiera_l.yaml',str(home/'.sam2-checkpoints/sam2.1_hiera_large.pt'),apply_postprocessing=False)
                        if models is not None:models['tracker']=net
                    with tempfile.TemporaryDirectory(dir=j.cache) as tmp:
                        for k,i in enumerate(ids):
                            img=c.resize(j.rgb(i),masks[k].shape[::-1],interpolation=c.INTER_AREA)
                            if not c.imwrite(str(Path(tmp)/f'{k}.jpg'),img):raise IOError('SAM 2 input')
                        state=net.init_state(tmp,offload_video_to_cpu=True,offload_state_to_cpu=True)
                        net.add_new_mask(state,frame_idx=seed,obj_id=1,mask=masks[seed]>0)
                        for reverse in (False,True):
                            for k,_,logits in net.propagate_in_video(state,start_frame_idx=seed,reverse=reverse):
                                tracked=(logits[0,0]>0).cpu().numpy()
                                m=masks[k]
                                if tracked.mean()>.95 or not tracked.any():continue
                                # Discard isolated false tracks when a confident detection disagrees.
                                if area[k] and np.count_nonzero(tracked & (m>0))<.15*area[k]:continue
                                m[tracked & (m==0)]=101
                        del state
                for p,m in zip(paths,masks):
                    if not c.imwrite(str(p),m):raise IOError(p)
                print('Tracked',ids[-1]+1,'/',j.n)

def dims(j):
    s=min(518/max(j.w,j.h),math.sqrt(518*294/(j.w*j.h)))
    return tuple(max(112,14*round(k*s/14)) for k in (j.w,j.h))
def batch(j,ids):
    return np.stack([c.resize(j.rgb(i),dims(j),interpolation=c.INTER_AREA)[:,:,::-1] for i in ids]).transpose(0,3,1,2).astype('f')/255
def poses(j,models=None):
    file=j.cache/'camera.npz'
    if file.exists():return
    import torch
    from vggt.models.vggt import VGGT
    from vggt.utils.pose_enc import pose_encoding_to_extri_intri
    from huggingface_hub import hf_hub_download
    from safetensors.torch import load_file
    net=(models or {}).get('poses')
    if net is None:
        net=VGGT(enable_depth=False,enable_point=False,enable_track=False)
        weights=load_file(hf_hub_download('facebook/VGGT-1B','model.safetensors',local_files_only=True))
        net.load_state_dict({k:weights[k] for k in net.state_dict()});del weights
        net.eval().cuda()
        if models is not None:models['poses']=net
    P=np.tile(np.eye(4),(j.n,1,1));fl=np.zeros(j.n)
    with torch.inference_mode():
        for lo,i,ids in j.windows():
            images=torch.from_numpy(batch(j,ids)).cuda()
            with torch.autocast('cuda',dtype=torch.bfloat16):
                enc=net(images[None])['pose_enc']
            e,k=pose_encoding_to_extri_intri(enc.float(),images.shape[-2:])
            w2c=np.tile(np.eye(4),(len(ids),1,1));w2c[:,:3]=e[0].cpu().numpy()
            mat=w2c[0]@np.linalg.inv(w2c)
            if not np.isfinite(mat).all():raise ValueError('Invalid camera estimate near frame '+str(i))
            if i>lo:mat=P[ids[0]]@mat
            P[ids[ids>=i]]=mat[ids>=i]
            fl[ids]=k[0,:,0,0].cpu().numpy()*j.w/images.shape[-1]
            if i%90==0:print('Camera',i+1,j.n)
    focal=float(np.clip(np.nanmedian(fl),max(j.w,j.h)*.38,max(j.w,j.h)*4.5))
    if not np.isfinite(focal):focal=float(j.h)
    np.savez(file,P=P,F=focal)
def detail_size(j):
    s=min(1.,math.sqrt(540000/(j.w*j.h)))
    return round(j.w*s),round(j.h*s)

def depth(j,models=None):
    if all((j.cache/f'hq{i}.npy').exists() for i in range(j.n)):return
    import torch
    from src.options import opt_dict
    from src.models import SplatRecon
    from safetensors.torch import load_file
    net=(models or {}).get('depth')
    if net is None:
        from copy import copy
        opt=copy(opt_dict['movies']);opt.vggt_init=False
        net=SplatRecon(opt,load_lpips=False)
        net.load_state_dict(load_file('resources/movies_ckpt.safetensors'))
        # The exporter uses only depth. Skip the unused novel-time renderer.
        opt.rendering=False;opt.output_motion=False
        net=net.backbone.eval().cuda()
        if models is not None:models['depth']=net
    p=np.load(j.cache/'camera.npz');P=p['P'];F=float(p['F'])
    gpu=lambda v:torch.as_tensor(v,device='cuda',dtype=torch.bfloat16)[None]
    with torch.inference_mode(),torch.autocast('cuda',dtype=torch.bfloat16):
        for lo,i,ids in j.windows():
            chosen=ids[(ids>=i)&(ids<i+9)]
            if all((j.cache/f'd{k}.npy').exists() for k in chosen):continue
            mat=np.linalg.inv(P[ids[0]])@P[ids]
            t=gpu(np.linspace(0,1,len(ids)))
            out=net(gpu(batch(j,ids)),gpu(mat),gpu(np.tile([F/j.w,F/j.h,.5,.5],(len(ids),1))),t,t,frames_chunk_size=1)
            ds=out[0]['depth'][0,:,0].float().cpu().numpy()
            del out
            for k in chosen:
                d=ds[k-ids[0]]
                if not np.isfinite(d).all() or d.min()<=0:raise ValueError(f'Invalid depth at frame {k}')
                tmp=j.cache/'depth.tmp.npy';np.save(tmp,(d/np.median(d)).astype('f'));tmp.replace(j.cache/f'd{k}.npy')
            if i%45==0:print('MoVieS depth',chosen[-1]+1,j.n)
        # A separate high-resolution pass restores geometry missing from
        # the multiview feature grid without keeping a full video batch in VRAM.
        w,h=detail_size(j)
        x,y=(-w)%14,(-h)%14
        print('Detail depth',w,'x',h)
        for i in range(j.n):
            dest=j.cache/f'hq{i}.npy'
            if dest.exists():continue
            mv=np.load(j.cache/f'd{i}.npy')
            if mv.shape==(h,w):
                z=mv
            else:
                f=c.resize(j.rgb(i),(w,h),interpolation=c.INTER_AREA)
                f=c.copyMakeBorder(f,y//2,y-y//2,x//2,x-x//2,c.BORDER_REPLICATE)
                img=gpu(f[:,:,::-1].copy().transpose(2,0,1)[None].astype('f')/255)
                t=gpu([0.])
                out=net(img,gpu(np.eye(4)[None]),gpu([[h/(w+x),h/(h+y),.5,.5]]),t,t,frames_chunk_size=1)
                z=out[0]['depth'][0,0,0,y//2:y//2+h,x//2:x//2+w].float().cpu().numpy()
                del out
                if not np.isfinite(z).all() or z.min()<=0:raise ValueError(f'Invalid detail depth at frame {i}')
                z=z/np.median(z)
                z=.72*z+.28*c.resize(mv,(w,h),interpolation=c.INTER_CUBIC)
            tmp=j.cache/'detail.tmp.npy';np.save(tmp,z.astype('f'));tmp.replace(dest)
            if i%50==0:print('Detail',i+1,j.n)
def infer(j):
    import torch
    if not torch.cuda.is_available():raise RuntimeError('This local renderer needs CUDA.')
    for fn in (detect,track,poses,depth):
        fn(j);release()
if __name__=='__main__':
    job=Job(sys.argv[1]);job.extract();print(job.out,job.n,job.fps)
    infer(job)
