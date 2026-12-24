from camper_walk import *
import torch,torchvision
out=BASE/'temp/camp2';out.mkdir(exist_ok=True)
model=torchvision.models.detection.keypointrcnn_resnet50_fpn(weights="DEFAULT",min_size=640,max_size=1024).eval().cuda()
poses=[]
with torch.inference_mode():
 for i in range(j.n):
  im=j.rgb(i);mask=c.imread(str(j.cache/f'person{i}.png'),0)
  x,y,w,h=c.boundingRect(mask);pad=max(w,h)//3+15
  l=max(x-pad,0);t=max(y-pad,0)
  crop=im[t:y+h+pad,l:x+w+pad]
  pred=model([torch.from_numpy(crop[:,:,::-1].copy()).cuda().permute(2,0,1).float()/255])[0]
  pose=np.zeros((17,3))
  if len(pred['scores']) and pred['scores'][0]>.38:
   pose=pred['keypoints'][0].cpu().numpy()
   pose[:,:2]+=[l,t];pose[:,2]=pred['keypoints_scores'][0].cpu().numpy()
  poses.append(pose)
  if i%50==0:print(i,pose[5])
np.save(out/'pose.npy',poses)
