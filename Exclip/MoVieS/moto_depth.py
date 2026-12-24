from moto import *
import torch
from src.options import opt_dict
from src.models import SplatRecon
from safetensors.torch import load_file
opt=opt_dict['movies'];opt.vggt_init=False
model=SplatRecon(opt,load_lpips=False)
model.load_state_dict(load_file('resources/movies_ckpt.safetensors'),strict=True)
net=model.backbone.eval().cuda()
p=np.load(root/'pose.npz')
for low in [0,8,16,24,32,40,48]:
    ids=np.arange(low,low+12)
    m=np.tile(np.eye(4),(12,1,1));m[:,:3,:3]=p['R'][ids];m[:,:3,3]=p['T'][ids]
    m=np.linalg.inv(m[0])@m
    def gpu(a):return torch.tensor(a,device='cuda',dtype=torch.bfloat16)[None]
    im=gpu(np.stack([c.resize(frame(i),(560,308),interpolation=c.INTER_AREA)[:,:,::-1] for i in ids]).transpose(0,3,1,2)/255.)
    k=gpu(np.tile([F/W,F/H,.5,.5],(12,1)));t=gpu(np.linspace(0,1,12))
    with torch.inference_mode(),torch.autocast('cuda',dtype=torch.bfloat16):
        outputs=net(im,gpu(m),k,t,t,frames_chunk_size=2)
        d=outputs[0]['depth'][0,:,0].float().cpu().numpy()
        print(low,d.shape,np.percentile(d,[0,25,50,90,100]),torch.cuda.max_memory_allocated()/1e9)
        np.save(root/f'd{low}.npy',d)
        del outputs
