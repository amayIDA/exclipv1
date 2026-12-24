import sys,cv2,numpy as np,torch
sys.path.extend(['../../MEMO-test/.sam2-src','../../MEMO-test/.sam2-deps'])
from sam2.build_sam import build_sam2_video_predictor
with torch.inference_mode(), torch.autocast('cuda',dtype=torch.bfloat16):
 m=build_sam2_video_predictor('configs/sam2.1/sam2.1_hiera_l.yaml','../../MEMO-test/.sam2-checkpoints/sam2.1_hiera_large.pt',apply_postprocessing=False)
 st=m.init_state('temp/shot',offload_video_to_cpu=True)
 for id,pts in [(1,[[281,212],[297,375],[383,350],[112,418],[300,519]]),(2,[[367,252],[386,274]])]:
    m.add_new_points_or_box(st,frame_idx=0,obj_id=id,points=np.array(pts),labels=np.ones(len(pts),np.int32))
 masks=[]
 for i,ids,logit in m.propagate_in_video(st):
    a=(logit[:,0]>0).cpu().numpy()
    masks.append(a)
    if i%30==0:print(i,a.sum((1,2)))
 np.save('temp/masks.npy',masks)
