import argparse, cv2, numpy as np, time, json
from pathlib import Path

def folder(video):
    import hashlib
    digest=hashlib.sha256()
    with video.open('rb') as stream:
        for block in iter(lambda: stream.read(1024*1024), b''):
            digest.update(block)
    return Path('out') / ('FullFPS-' + digest.hexdigest()[:12])

def depth_pass(video, dest, batch):
    import torch
    from src.models import SplatRecon
    from src.options import opt_dict
    from safetensors.torch import load_file
    cap=cv2.VideoCapture(str(video))
    w,h,fps,count=[cap.get(k) for k in (3,4,5,7)]
    w,h,count=int(w),int(h),int(count)
    if fps<=0 or count<=0:
        raise ValueError('Cannot read the video. Try an H.264 MP4.')
    if w*h>2_000_000:
        raise ValueError('This source exceeds the Studio limit of 2 million splats per frame.')
    dest.mkdir(exist_ok=True, parents=True)
    (dest/'timing.json').write_text(json.dumps(dict(width=w,height=h,fps=fps,count=count)))
    opt=opt_dict['movies']
    opt.vggt_init=False
    model=SplatRecon(opt,load_lpips=False)
    model.load_state_dict(load_file('resources/movies_ckpt.safetensors'),strict=True)
    opt.rendering=False
    opt.output_motion=False
    net=model.backbone.eval().cuda()
    # Use only the encoder and depth prediction heads for camera-local splats.
    padw,padh=(-w)%14,(-h)%14
    x,y=padw//2,padh//2
    t0=time.time()
    with torch.inference_mode(),torch.autocast('cuda',dtype=torch.bfloat16):
        for i in range(0,count,batch):
            files=[dest/f'{j:06}.npy' for j in range(i,min(count,i+batch))]
            frames=[]
            for path in files:
                ok,bgr=cap.read()
                if not ok: raise RuntimeError(f'Failed at {path}')
                frames.append(cv2.copyMakeBorder(bgr,y,padh-y,x,padw-x,cv2.BORDER_REPLICATE))
            if all(p.exists() for p in files): continue
            b=len(files)
            images=torch.from_numpy(np.stack(frames)[...,::-1].copy()).cuda().permute(0,3,1,2)[:,None].bfloat16()/255
            poses=torch.eye(4,device='cuda',dtype=torch.bfloat16).repeat(b,1,1,1)
            K=torch.tensor([h/(w+padw),h/(h+padh),.5,.5],device='cuda',dtype=torch.bfloat16).repeat(b,1,1)
            t=torch.zeros(b,1,device='cuda',dtype=torch.bfloat16)
            result=net(images,poses,K,t,t,frames_chunk_size=1)[0]
            depths=result['depth'][:,0,0,y:y+h,x:x+w].float().cpu().numpy()
            for path,d in zip(files,depths):
                if not np.isfinite(d).all() or d.min()<=0: raise ValueError(path)
                tmp=path.with_suffix('.tmp.npy')
                np.save(tmp,(d/np.median(d)).astype(np.float16))
                tmp.replace(path)
            if i%40==0 or i+b==count: print(f'{i+b}/{count} {time.time()-t0:.1f}s peak {torch.cuda.max_memory_allocated()/1e9:.2f}GB')
    cap.release()

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('video',type=Path)
    p.add_argument('--batch',type=int,default=4)
    a=p.parse_args()
    depth_pass(a.video,folder(a.video),a.batch)
