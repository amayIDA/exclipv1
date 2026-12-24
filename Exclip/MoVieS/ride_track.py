from ride_extract import *
import sys,torch,gc
sys.path.extend(['../../MEMO-test/.sam2-src','../../MEMO-test/.sam2-deps'])
from sam2.build_sam import build_sam2_video_predictor
prompts={
0:[[(120,65),(145,179),(42,195),(194,163),(163,248)],[(207,94),(182,93)],[(222,187),(217,211)]],
300:[[(124,99),(143,191),(64,216),(183,188),(145,249)],[(184,113),(175,111)],[(214,200),(211,221)]],
600:[[(119,69),(163,142),(64,184),(201,172),(174,225)],[(179,82)],[(235,167),(250,150),(240,218),(41,246),(138,257)]],
870:[[(40,127),(105,176),(67,226),(173,188),(162,247)],[(116,106),(157,127)],[(224,147),(218,202),(235,220)]],
1080:[[(103,58),(129,182),(40,155),(189,167),(140,245)],[(174,105),(185,114)],[(206,251),(215,244)]],
1290:[[(139,106),(132,180),(53,160),(182,196),(128,240)],[(177,123)],[(46,237),(71,248)]]}
with torch.inference_mode(),torch.autocast('cuda',dtype=torch.bfloat16):
 model=build_sam2_video_predictor('configs/sam2.1/sam2.1_hiera_l.yaml','../../MEMO-test/.sam2-checkpoints/sam2.1_hiera_large.pt',apply_postprocessing=False)
 for start in cuts[:-1]:
    dest=root/f'mask{start}.npy'
    if dest.exists():continue
    st=model.init_state(str(root/str(start)),offload_video_to_cpu=True,offload_state_to_cpu=True)
    for k,pts in enumerate(prompts[start]):
        neg=[v[0] for j,v in enumerate(prompts[start]) if j!=k]
        model.add_new_points_or_box(st,frame_idx=0,obj_id=k+1,points=2*np.array(pts+neg),labels=np.array([1]*len(pts)+[0]*len(neg)))
    masks=[]
    for i,ids,logit in model.propagate_in_video(st):
        a=(logit[:,0]>0).cpu().numpy()
        masks.append(np.packbits(a,axis=-1))
        if i%50==0:print(start+i,a.sum((1,2)))
    np.save(dest,masks)
    del st,masks
    gc.collect();torch.cuda.empty_cache()

