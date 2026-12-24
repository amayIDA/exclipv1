from video_infer import *
import torch
j=Job(next((Path.home()/'Downloads/Videos').glob('458*-01-*.mp4')));j.extract()
dest=BASE/'temp/camper';dest.mkdir(exist_ok=True)
home=BASE.parent.parent/'MEMO-test'
sys.path.extend([str(home/'.sam2-src'),str(home/'.sam2-deps')])
from sam2.build_sam import build_sam2_video_predictor
with torch.inference_mode(),torch.autocast('cuda',dtype=torch.bfloat16):
 net=build_sam2_video_predictor('configs/sam2.1/sam2.1_hiera_l.yaml',str(home/'.sam2-checkpoints/sam2.1_hiera_large.pt'),apply_postprocessing=False)
 state=net.init_state(str(j.source),offload_video_to_cpu=True,offload_state_to_cpu=True)
 for seed in [26,75,120,200,270]:
  net.add_new_mask(state,frame_idx=seed,obj_id=1,mask=c.imread(str(j.cache/f'm{seed}.png'),0)==1)
 for rev in [True,False]:
  for i,_,logits in net.propagate_in_video(state,start_frame_idx=26,reverse=rev):
   m=(logits[0,0]>0).cpu().numpy()
   c.imwrite(str(dest/f'person{i}.png'),m.astype('uint8')*255)
