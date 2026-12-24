import sys,cv2,numpy as np,torch
sys.path.extend(['../../MEMO-test/.sam2-src','../../MEMO-test/.sam2-deps'])
from sam2.build_sam import build_sam2_video_predictor
with torch.inference_mode(), torch.autocast('cuda',dtype=torch.bfloat16):
 m=build_sam2_video_predictor('configs/sam2.1/sam2.1_hiera_l.yaml','../../MEMO-test/.sam2-checkpoints/sam2.1_hiera_large.pt',apply_postprocessing=False)
 st=m.init_state('temp/shot',offload_video_to_cpu=True)
 m.add_new_points_or_box(st,frame_idx=120,obj_id=3,points=np.array([[418,315],[423,365],[414,389],[469,319],[380,344]]),labels=np.array([1,1,1,0,0],np.int32))
 basket=np.zeros((150,540,720),bool)
 for reverse in [True,False]:
    for i,ids,logit in m.propagate_in_video(st,start_frame_idx=120,reverse=reverse):
        basket[i]=(logit[0,0]>0).cpu().numpy()
 np.save('temp/basket.npy',basket)
 print(basket.sum((1,2))[::10])
