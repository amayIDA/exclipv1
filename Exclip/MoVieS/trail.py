"""Camper II. Memofoam native world plus a tracked, articulated human and smoke."""
from camper_walk import *
import camper_walk as old
from scipy.ndimage import median_filter,distance_transform_edt
from scipy.optimize import least_squares
import json
oldmask=j.cache
j.cache=BASE/'temp/camp2';j.cache.mkdir(exist_ok=True)
j.name='Camper-Trail';j.out=BASE/'out'/j.name;j.out.mkdir(exist_ok=True)
def mask(i):return c.imread(str(oldmask/f'person{i}.png'),0)
def joints():
 a=np.load(j.cache/'pose.npy');t=np.arange(j.n)
 for k in range(17):
  ok=(a[:,k,2]>1)&(t>=19)
  for d in range(2):
   b=np.interp(t,t[ok],a[ok,k,d])
   a[:,k,d]=gaussian_filter1d(median_filter(b,5),1.05)
 # Use visible crown rather than facial keypoints when facing away.
 boxes=np.array([c.boundingRect(mask(i)) for i in t])
 top=gaussian_filter1d(boxes[:,1].astype(float),1)
 z=np.interp(t,[0,10,24,43,63,83,106,131,155,180,197,309],[1.5,1.81,2.49,3.35,4.64,5.59,6.41,7.01,7.19,7.31,7.41,7.41])
 mid=(a[:,5,:2]+a[:,6,:2])*.5
 for i in t:
  m=mask(i);Y=int(top[i]+.115*F/z[i]);yy,xx=np.where(m[max(0,Y-5):Y+5])
  if len(xx)>0:a[i,0,:2]=[np.median(xx),Y]
  if i<22:
   # The subject enters from left with legs below the image.
   x=boxes[i,0]+boxes[i,2]-.29*F/z[i];y=top[i]
   if i<8:y=20
   for k,(dx,dy) in enumerate([(-.18,.34),(.18,.34),(-.23,.62),(.23,.62),(-.29,.82),(.29,.82),(-.1,.84),(.1,.84),(-.1,1.25),(.1,1.25),(-.11,1.67),(.11,1.67)],5):
    blend=np.clip((22-i)/6,0,1);a[i,k,:2]=(1-blend)*a[i,k,:2]+blend*(v(x,y)+v(dx,dy)*F/z[i])
 p=ray(a[:,:,0],a[:,:,1],z[:,None])
 turn=smoothstep((t-110)/24)
 for k in range(5,17):
  p[:,k,2]+=turn*(.15 if k%2 else -.15)*(1 if k<11 else .73)
 # During the approach the ankles alternate in depth.
 for k in (13,14,15,16):
  p[:,k,2]+=(1-turn)*np.sin(t*.232)*(.14 if k%2 else -.14)*(1 if k>14 else .52)
 for k in (15,16):
  p[:,k,1]=np.minimum(p[:,k,1],floor(p[:,k,2])-.075)
  p[78:189,k,1]=np.minimum(p[78:189,k,1]+.05,floor(p[78:189,k,2])-.07)
 for k in (11,12):
  w=smoothstep((t-172)/21)
  p[:,k,1]=p[:,k,1]*(1-w)+w*(1.16 if k==11 else 1.20)
  p[:,k,0]=p[:,k,0]*(1-w)+w*(.18 if k==11 else .105)
 return gaussian_filter1d(p,.77,axis=0),z
def human(i,p,Z):
 frame=j.rgb(i);m=mask(i);Y,X=np.where(m>0)
 if not len(X):return
 # Per-bone capsule surfaces in camera coordinates. Radius is fitted to local silhouette.
 sh=(p[5]+p[6])*.5;hip=(p[11]+p[12])*.5
 body=[(sh+(hip-sh)*.15,hip,.162,.151,0),(p[0]-v(0,.014,0),p[0]+v(0,.065,0),.104,.094,1),
       (p[0]+v(0,.075,0),sh,.085,.10,1)]
 for l in [0,1]:
  a,b,w,h,k,f=p[[5+l,7+l,9+l,11+l,13+l,15+l]]
  toe=f+v(.125*smoothstep((i-107)/15),.025,.125*(1-smoothstep((i-107)/15)))
  body.extend([(a,b,.083,.074,2),(b,w,.077,.052,2),(w,w+v(.01,.049,0),.046,.036,3),
      (h,k,.103,.082,4),(k,f,.082,.052,4),(f,toe,.07,.064,5)])
 # Camera-facing skin gets the source pixel. Fit depth to closest projected segment.
 uv=np.stack([X,Y],1).astype('f');best=np.full(len(X),1e5);depth=np.full(len(X),Z)
 out=[]
 for a,b,r,R,part in body:
  A,B=pix(np.array([a,b]));line=B-A
  t=np.clip(np.sum((uv-A)*line,axis=1)/(line@line+1e-5),0,1)
  z=a[2]+t*(b[2]-a[2]);rad=r+(R-r)*t
  ds=np.sum((uv-A-t[:,None]*line)**2,axis=1)*(z/F)**2
  err=ds/(rad**2)+.65*(z-Z);sel=err<best;best[sel]=err[sel]
  depth[sel]=(z-np.sqrt(np.maximum(rad**2-ds,0)))[sel]
  if i<19:continue
  # Full circumference, tapered shafts and rounded ends. Material follows the limb.
  d=b-a;L=np.linalg.norm(d)
  if L<.01:continue
  axis=d/L;u=np.cross(axis,[0,0,1] if abs(axis[2])<.94 else [1,0,0]);u/=np.linalg.norm(u);v2=np.cross(axis,u)
  step=.014
  az,dist=np.meshgrid(np.linspace(0,6.283,int(6.28*r/step)+2),np.linspace(-r,L+R,int((L+r+R)/step)+3))
  az=az.ravel();dist=dist.ravel();t=np.clip(dist/L,0,1)
  rho=np.sqrt(np.maximum(0,(r+t*(R-r))**2-(dist-t*L)**2))
  if part==0:rho*=.99
  n=np.cos(az[:,None])*u+np.sin(az[:,None])*v2
  q=a+axis*dist[:,None]+rho[:,None]*n
  # Avoid reproducing a face on the back or moving a trouser texture onto the sweater.
  center=a+(b-a)*t[:,None]
  lookup=pix(center+.52*rho[:,None]*n);xx,yy=np.rint(lookup).astype(int).T
  valid=(xx>=0)&(yy>=0)&(xx<736)&(yy<414)
  xx=xx.clip(0,735);yy=yy.clip(0,413)
  valid&=m[yy,xx]>0
  palette=np.array([[66,76,79],[28,32,43],[65,72,73],[57,85,118],[65,54,17],[30,39,55]])
  col=frame[yy,xx].astype(float);base=palette[part].astype(float)
  if part in (0,2):
   col=col*.78+.22*base
   if part==0 and i>183:
    rows=np.clip((t*29+284).astype(int),0,413)
    stripes=frame[rows, np.clip((358+t*24).astype(int),0,735)]
    col=.64*col+.36*stripes
  elif part==1:col=col*.28+.72*base
  else:col=col*.42+.58*base
  col[~valid]=base
  col*=np.clip(.85-.22*n[:,1:2]-.12*n[:,0:1],.6,1.12)
  x,y=np.rint(pix(q)).astype(int).T
  keep=(x>=0)&(y>=0)&(x<736)&(y<414)
  keep&=c.dilate(m,np.ones((7,7),'uint8'))[y.clip(0,413),x.clip(0,735)]>0
  if part==1:
   # Hair behind the head, warm face looking toward the fire during the seated shot.
   w=smoothstep((i-177)/20)
   color=palette[1]*(.95-.24*n[:,1:2])
   face=np.clip((n[:,0:1]-.40)*3,0,1)*np.clip((dist[:,None]+.052)*25,0,1)
   col=col*(1-w)+w*((1-face)*color+face*v(64,87,118))
  out.append((q,col,keep))
 # Smooth only within the foreground. Retain foot, hand and hair boundaries.
 dep=np.zeros(m.shape,'f');dep[Y,X]=depth
 dep=c.GaussianBlur(dep,(0,0),1.45)/np.maximum(c.GaussianBlur(m.astype('f')/255,(0,0),1.45),.0001)
 for q,col,keep in out:
  x,y=np.rint(pix(q)).astype(int).T
  target=dep[y.clip(0,413),x.clip(0,735)]
  q[:,2]=q[:,2]+np.clip(target+.015-q[:,2],0,.036)
  add(q[keep],col[keep],.0125)
 d=dep[Y,X]-.032
 add(ray(X,Y,d),frame[Y,X],d/F*.63)
def effects(i):
 f=j.rgb(i)
 y,x=np.mgrid[0:324:2,465:736:2];b,g,r=f[y,x].astype(float).transpose(2,0,1)
 a=np.clip((b-r-6)/62,0,.72)*np.clip((g-24)/32,0,1)
 keep=(a>.035)&(x>493-(316-y)*.13)&(x<537+(316-y)*1.02)
 x=x[keep];y=y[keep];a=a[keep]
 for layer in [-1,0,1]:
  z=7.93+(layer*.19+.11*np.sin(x*.043+y*.042+i*.063))*(1.3-y/385)
  add(ray(x,y,z),[124,113,68],.019,a*.121)
 if i>132:
  y,x=np.mgrid[311:365,385:430];lit=(f[y,x,2]>164)&(f[y,x,1]>90)
  add(ray(x[lit],y[lit],6.71),f[y[lit],x[lit]],.009)
  if i>=161:
   lamp=ray(402,354,6.71)
   for z,r,col in [(.042,.046,(33,43,53)),(-.043,.039,(29,33,34)),(0,.031,(141,214,255))]:
    rod(lamp+v(0,z-.011,0),lamp+v(0,z+.011,0),r,col,.009)
   for t in np.arange(0,6.28,.12):
    add(lamp+v(.041*np.sin(t),.041*np.cos(t)-.046,0),(32,36,41),.005)
   add(lamp,[33,118,252],.069,.28)
def dynamics():
 poses,z=joints();np.save(j.cache/'joints.npy',poses)
 for i in range(j.n):
  human(i,poses[i],z[i]);effects(i)
  data,count=pack();(j.cache/f'frame{i}.gz').write_bytes(data)
  if i%50==0:print(i,count)
if __name__=='__main__' and 'motion' in sys.argv:dynamics()

def rig():
 # Calibrate against the rear corners, side, bumper and tread, with a level floor prior.
 refs=[(0,0,0,185,110),(1,0,0,324,127),(0,1.71,0,184,224),(1,1.71,0,320,228),
       (0,0,3.55,134,145),(0,1.71,3.55,137,233),(.03,2.4,-.14,178,278),(.97,2.4,-.14,309,277),
       (.44,3.14,-.955,269,332),(.71,3.14,-.955,304,329)]
 def axes(x):
  X,Y,Z,W,s,angle,slide,rise,trim,slope=x
  U=v(W*np.cos(angle),.03*W*np.sin(angle),W*np.sin(angle))
  V=v(-np.sin(angle),.03*np.cos(angle),np.cos(angle))
  def T(u,h,z):
   mount=np.clip((h-1.71)/.69,0,1)
   return v(X,Y,Z)+(u+slide*mount)*U+s*v(0,h,0)+z*V+v(0,rise*mount+trim*min(h,1.71)+slope*(u-.5),0)
  return T,U,V
 def residual(x):
  T,U,V=axes(x)
  return np.r_[np.concatenate([pix(T(u,h,z))-v(X,Y) for u,h,z,X,Y in refs]),
               (x[2]-9.55)*8,(x[3]-2.36)*8,(x[4]-1)*25,(T(.5,3.25,-1)[1]-floor(T(.5,3.25,-1)[2]))*40]
 x=least_squares(residual,[-2.75,-1.46,9.57,2.35,1,.555,0,0,0,0],bounds=([-4,-2,8,2,.87,.42,-.12,-.2,-.14,-.12],[-2,-1,11,2.8,1.14,.7,.01,.2,.12,.12]),loss='soft_l1',f_scale=3).x
 err=np.linalg.norm(residual(x)[:-4].reshape(-1,2),axis=1)
 print('Landmark reprojection',np.round(err,1),'median',np.median(err))
 T,U,V=axes(x)
 env['truck']=[T(.5,0,2.7)[[0,2]].tolist(),U[[0,2]].tolist(),V[[0,2]].tolist()]
 return T,U,V
env={'trees':[]}
def vehicle():
 T,U,V=rig()
 camper((T,U,V))
 # Cylindrical wheel hubs and tires with raised lug bolts, a dark skirt underneath the truck.
 for u in [.04,.96]:
  normal=U/np.linalg.norm(U)*(-1 if u<.5 else 1)
  for z in [1.01,4.48]:
   o=T(u,0,z);o[1]=floor(o[2])-.48
   for t in np.arange(0,6.28,.122):
    r=np.sin(t)*V+v(0,np.cos(t),0)
    rod(o+r*.474-.17*normal,o+r*.474+.12*normal,.013,(22,20,20),.029)
   for t in np.arange(0,6.28,.7854):
    r=np.sin(t)*V+v(0,np.cos(t),0)
    ball(o+r*.152+.184*normal,.021,v(71,74,78),32)
   for r,h in [(.32,.155),(.26,.162),(.106,.185)]:
    t=np.linspace(0,6.28,160);add(o+normal*h+r*(np.sin(t)[:,None]*V+np.cos(t)[:,None]*v(0,1,0)),(53,57,57),.009)
  rod(T(u,2.75,1.50),T(u,2.75,4.02),.048,(29,29,30))
  for z in [3.62,4.42]:rod(T(u,1.72,z),T(u,2.16,z),.025,(12,14,28))
 for z in [1.,4.48]:rod(T(.06,2.86,z),T(.94,2.86,z),.083,(14,13,13),.027)
 for u in [.45,.70]:
  rod(T(u,3.22,-1.02),T(u,3.33,-1.03),.026,(46,51,53))
 # Subtle horizontal corrugations in the aluminum siding, tire tones and cab reflections.
 for k,(p,b,s,a) in enumerate(pieces):
  noise=1+.028*np.sin(103*p[:,1])+.021*np.sin(p[:,2]*73)+rng.normal(0,.026,len(p))
  pieces[k]=p,b*noise[:,None],s,a
def clearing():
 # Chair rails, cloth sling and hinges. The chair sits just outside the ring.
 for j1,z in enumerate((7.66,7.06)):
  a=ray(335+11*j1,265,z);b=ray(365+10*j1,322,z);d=ray(396+10*j1,316,z)
  e=ray(349+7*j1,0,z);e[1]=floor(z);f=ray(393+6*j1,0,z);f[1]=floor(z)
  for h,k in [(a,b),(b,f),(a,e),(e,d),(d,f),(b,d)]:
   rod(h,k,.016,(21,19,26),.009)
  ball((b+f)*.5,.027,v(57,58,65),75)
  if not j1:back=[a,b,d]
  else:front=[a,b,d]
 for k in (0,1):
  a,b=back[k:k+2];d,e=front[k:k+2]
  for frac in np.arange(0,1,.014):
   q=(1-frac)*a+frac*d;r=(1-frac)*b+frac*e
   u=np.linspace(0,1,95)[:,None];p=q+(r-q)*u
   p[:,1]+=.045*np.sin(u[:,0]*np.pi)*np.sin(frac*np.pi)
   col=v(60,93,122) if k==0 else v(34,55,69)
   add(p,col*(.94+.08*np.cos(frac*58)+.07*np.sin(16*u)),.006)
  rod(a,d,.019,(53,76,94))
 # Irregular stones, split firewood, ash bed.
 o=ray(505,339,8.01);o[1]=floor(o[2])
 for t in np.arange(0,6.27,.39):
  r=rng.uniform(.13,.195);center=o+v(.76*np.sin(t),-.091,.69*np.cos(t))
  n=1200;norm=rng.normal(size=(n,3));norm/=np.linalg.norm(norm,axis=1)[:,None]
  p=center+norm*v(r*1.12,r*.79,r)*(.93+.095*np.sin(norm*5))
  col=v(49,54,61)*rng.uniform(.66,1.35)*(.79-.42*norm[:,1:2])*rng.uniform(.66,1.2,(n,1))
  add(p,col,.014)
 for k in range(12):
  t=k*2.4;A=o+v(.66*np.sin(t),-.08,.60*np.cos(t));B=o+v(.12*np.cos(t),-.34,.14*np.sin(t))
  rod(A,B,.061,v(22,27,32)*rng.uniform(.6,1.6))
  for q in range(3):
   shift=rng.normal(0,.039,3);rod(A+shift,B+shift,.017,(14,18,23),.015)
 n=4100;t=rng.uniform(0,6.28,n);r=.64*np.sqrt(rng.random(n))
 add(o+np.stack([np.sin(t)*r,rng.normal(-.045,.022,n),np.cos(t)*r],1),v(17,24,39)*rng.uniform(.5,1.2,(n,1)),.017)
def residual_fit(start,allowed):
 # Project only the closest splats onto the reference and minimize remaining color error.
 p,b,s,a=[np.concatenate(x) for x in zip(*pieces[start:])]
 b=b.astype(float);s=s.astype(float)
 xy=np.rint(pix(p)).astype(int);x,y=xy.T
 ids=np.where((x>=0)&(x<736)&(y>=0)&(y<414)&(p[:,2]>0))[0]
 ids=ids[allowed[y[ids],x[ids]]]
 z=np.full((414,736),100.);np.minimum.at(z,(y[ids],x[ids]),p[ids,2])
 ids=ids[p[ids,2]<z[y[ids],x[ids]]+s[ids]*2.5]
 ix=x[ids];iy=y[ids];ref=im.clip(0,255)
 s[ids]=np.clip(s[ids],.47*p[ids,2]/F,.89*p[ids,2]/F)
 b[ids]=.19*b[ids]+.81*sample(ref,pix(p[ids]))
 n=np.zeros((414,736));np.add.at(n,(iy,ix),1)
 den=c.GaussianBlur(n,(5,5),.68)
 for k in range(4):
  acc=np.zeros_like(ref);np.add.at(acc,(iy,ix),b[ids])
  residual=ref-c.GaussianBlur(acc,(5,5),.68)/np.maximum(den[:,:,None],1e-6)
  b[ids]=np.clip(b[ids]+.62*residual[iy,ix],0,255)
 del pieces[start:]
 add(p,b,s,a)
def terrain():
 # World-space texture synthesis from clean ground patches, shaded by objects above.
 for lo,hi,step in [(0,5,.053),(5,16,.048),(16,39,.145)]:
  a=np.arange(lo+.01,hi,step)
  lens=np.ceil(2*np.pi*a/step).astype(int)
  t=np.concatenate([np.arange(n)*6.283/n+rng.random() for n in lens])
  r=np.repeat(a,lens);x,z=r*np.sin(t),r*np.cos(t)
  dense=(x>-10)&(x<6)&(z>2)&(z<17)
  keep=dense|(rng.random(len(z))<.44)
  x,z,r,dense=x[keep],z[keep],r[keep],dense[keep]
  p=np.stack([x,floor(z)+.023+np.sin(x*2+z)*.009,z],1)
  tx=(x*69+9*np.sin(z*2)+7*np.sin(x*4+z))%675+32
  ty=387+20*np.sin(z*2.47+np.sin(x*3)+np.sin(z*7)*.23)
  b=sample(im,np.stack([tx,ty],1))
  bright=np.clip(1.18-.032*r,.45,1.)*(.93+.09*np.sin(x*1.2+z))
  for X,Z,w,h,s in [(-3.47,12,2.5,3.28,.9),(-.02,7.4,.62,.50,.68),(1.7,8.,.97,.88,.65)]:
   bright*=1-s*np.exp(-(((x-X)/w)**2+((z-Z)/h)**2)**2)
  # Put coarse base below the detailed ground in the foreground. Avoid near splats occluding fine ones.
  mix=smoothstep((z-3.4)/1.3)*smoothstep((7.65-z)/.93)*smoothstep((.64*z-abs(x))/.63)
  p[:,1]+=.15*mix
  add(p,b*bright[:,None],step*np.where(dense,.72,1.17))
 # A pixel-aligned sampling of the visible terrain. Avoid baking objects or smoke into the floor.
 y,x=np.mgrid[275:414,0:736]
 ok=(y>364)|((x>578)&(y>337))|((x<90)&(y>284))|((x>312)&(x<337)&(y>310))|((x>411)&(x<449)&(y>316)&(y<340))|((x>166)&(x<257)&(y>336))
 x=x[ok];y=y[ok];z=1.45*F/(y-207-.03*F)
 p=ray(x,y,z);p[:,1]-=.009
 b=im[y,x];b=b+.52*(b-c.GaussianBlur(im,(5,5),.8)[y,x])
 env['leafStart']=sum(len(row[0]) for row in pieces)
 env['leafEnd']=env['leafStart']+len(z)
 dist=c.distanceTransform(c.copyMakeBorder(ok.astype('uint8'),1,1,1,1,c.BORDER_CONSTANT),c.DIST_L2,5)[1:-1,1:-1]
 add(p,b,z/F*.64,.18+.82*smoothstep((dist[y-275,x]-1)/10))
 # Clusters of leaves with individual highlights.
 n=10800;x=rng.uniform(-10,8,n);z=rng.uniform(1,17,n)
 p=np.stack([x,floor(z)-.012,z],1)
 t=rng.random(n)*6.28
 b=im[rng.integers(367,404,n),rng.integers(24,712,n)]
 b*=np.where(((x+3.55)**2/5+(z-12)**2/10)<1,.23,1)[:,None]
 for f in [-1,0,1]:add(p+f*np.stack([np.sin(t),np.cos(3*t)*.23,np.cos(t)],1)*.021,b*(.97+.08*f),.012,np.where((abs(x)<z*.6)&(z<7),.17,.94))
def woodland():
 woods=np.concatenate([late[:255,0:88],im[:255,330:467],im[:255,673:735]],1).clip(0,255)
 # Continuous far canopy around the clearing. Sample only clean patches, no duplicated chair or truck.
 a,h=np.meshgrid(np.linspace(-np.pi,np.pi,967),np.linspace(-1.58,.125,217))
 q=dirs(a.ravel(),h.ravel());p=q*36
 tx=((a.ravel()+.005*np.cos(h.ravel()*27))*490)%woods.shape[1]
 ty=235+np.maximum(h.ravel(),-.4)*505
 ty=np.where(h.ravel()<-.4,51+44*np.sin(h.ravel()*15+a.ravel()*3),ty)
 col=woods[np.clip(ty.astype(int),0,254),tx.astype(int)]
 add(p,col*.85,.239)
 # Preserve actual leaves and branch positions in the recorded field. Behind the walking route.
 y,x=np.mgrid[0:275,0:736]
 z=24+.17*np.sin(x*.048)+.16*np.cos(y*.028)
 keep=y<226+940/z+4*np.cos(x*.08)
 observed=keep&((x<91)|(x>326)|(y<104))
 smoke=(x>485)&(x<685)&(im[y,x,0]>im[y,x,2]+7)
 observed&=~smoke
 b=woods[np.minimum(y,254),x%woods.shape[1]]
 b[observed]=im[y[observed],x[observed]]
 b=b+.43*(b-c.GaussianBlur(b,(5,5),.85))
 feather=smoothstep(np.minimum(np.minimum(x,735-x),np.minimum(y,275-y))/14.)
 add(ray(x[keep],y[keep],z[keep]),b[keep],z[keep]/F*.62,feather[keep])
 # Each nearby trunk has a swept bark surface, root flare, boughs and individual leaf sprays.
 for k in range(75):
  ang=rng.uniform(-np.pi,np.pi)
  dist=rng.uniform(11,29)
  x,z=dist*np.sin(ang),dist*np.cos(ang)
  if k<6:
   px,z=[(34,16),(352,17.8),(371,15.6),(490,14.1),(683,18.3),(725,17.2)][k]
   x=(px-368)*z/F
  elif -10<x<7 and -3<z<20:continue
  rad=rng.uniform(.115,.29)
  if k<6:rad=.116
  env['trees'].append([x,z,rad])
  o=v(x,floor(z),z);D=v(rng.uniform(-.045,.045),-1,rng.uniform(-.027,.027))
  h=rng.uniform(10,18)
  t,s=np.meshgrid(np.arange(0,6.28,.265),np.arange(0,h,.104))
  t=t.ravel();s=s.ravel()
  N=np.stack([np.sin(t),np.zeros(len(t)),np.cos(t)],1)
  p=o+s[:,None]*D+N*(rad*(1-.6*s/h)+.085*np.exp(-s/.36)+.012*np.cos(7*t))[:,None]
  b=im[((s*37)%100).astype(int),345+(t*2).astype(int)].clip(5,66)
  add(p,b*(.76+.18*N[:,0:1]),.061)
  for k1 in range(8):
   height=rng.uniform(2.8,h);az=rng.random()*6.28
   if k<6:height=max(height,8.4)
   start=o+D*height;vec=v(np.cos(az),-.29,np.sin(az))*rng.uniform(1.1,2.7)
   rod(start,start+vec,.041,(17,21,24),.09)
   n=192
   p=start+vec*rng.uniform(.38,1.26,(n,1))+rng.normal(size=(n,3))*[.46,.17,.46]
   color=woods[rng.integers(130,244,n),rng.integers(0,woods.shape[1],n)]
   visibility=np.where((p[:,2]>1)&(np.abs(p[:,0])<p[:,2]*.6)&(p[:,2]<23),.035,1.)
   add(p,color*.85,rng.uniform(.044,.104,n),visibility)
  for k1 in range(3):
   ang=rng.uniform(0,6.28)
   rod(o+D*.38,o+v(np.sin(ang)*.58,0,np.cos(ang)*.58),.061,(15,19,22),.063)
  n=620
  p=o+rng.normal(size=(n,3))*[.88,.29,.84];p[:,1]-=.16
  add(p,woods[rng.integers(141,252,n),rng.integers(0,woods.shape[1],n)]*.82,rng.uniform(.037,.092,n),.74)
def world():
 y,x=np.mgrid[0:414,0:736]
 vehicle()
 allowed=((x>190)&(x<315)&(y>129)&(y<217))|((x>225)&(x<282)&(y>=222)&(y<261))
 residual_fit(0,allowed)
 k=len(pieces);clearing()
 allowed=(((x-504)/73)**2+((y-340)/22)**2<1)|((x>336)&(x<401)&(y>264)&(y<322))
 residual_fit(k,allowed)
 terrain();woodland()
 print('total',sum(len(a[0]) for a in pieces))
 data,count=pack()
 # Longitudinal footprints follow the grazing viewing angle along the ground.
 raw=bytearray(gzip.decompress(data))
 attrs=np.frombuffer(raw,'<f2',count*8,offset=count*16).reshape(-1,8)
 pos=np.frombuffer(raw,'<f4',count*4).reshape(-1,4)
 band=slice(env['leafStart'],env['leafEnd'])
 attrs[band,4]=np.log(.0022)
 attrs[band,5]=np.log(.64*pos[band,2]**2/(1.45*F))
 (j.cache/'world.gz').write_bytes(gzip.compress(raw,compresslevel=2,mtime=0))
 (j.cache/'obstacles.json').write_text(json.dumps(env))
def export():
 subprocess.run(['node','viewer/build.cjs',str(j.cache)],check=True)
 shot=SimpleNamespace(F=F,world=(j.cache/'world.gz').read_bytes(),provenance='Camper Trail / calibrated single-view reconstruction. Procedural hidden surfaces and forest, tracked SAM 2 silhouettes with articulated Keypoint R-CNN body estimates, source-derived smoke. Unseen surfaces are approximate.')
 entries=[]
 for i in range(j.n):
  file=j.cache/f'frame{i}.gz'
  entries.append((dict(count=int.from_bytes(file.read_bytes()[-4:],'little')//32),dict(position=[0,0,0],quaternion=[0,0,0,1],target=[0,0,-8],distance=8.)))
 write_part(j,shot,1,0,entries)
if __name__=='__main__' and 'world' in sys.argv:world()
if __name__=='__main__' and 'export' in sys.argv:export()
def page():
 path=j.out/'Part-001'
 text=(BASE/'viewer/index.html').read_text(encoding='utf8')
 for k,val in dict(NAME='Camper Trail',W=736,H=414,ASPECT=177.778,FPS=24,LAST=309,PARTS='').items():text=text.replace('@'+k+'@',str(val))
 text=text.replace('Camper Trail · 3D comparison','Memofoam | Camper Trail')
 text=text.replace('>Manual</button>','>Walk</button><button id="fly">Fly</button>').replace('Original camera','Match source').replace('Compare source','Compare')
 a=text.index('<button id="wide"');b=text.index('<script src="manual-data/scene.js"')
 text=text[:a]+"""</nav><nav class="spots"><small>Viewpoints</small><button id="reset">Start</button><button id="truck">Truck side</button><button id="front">Cab</button><button id="focus">Steps</button><button id="fire">Campfire</button><button id="chair">Chair</button><button id="wide">Overlook</button></nav>
 <small id="guide"></small></footer>
 <style>header,footer{padding:10px 2vw}header strong{color:#d6ffe6}button{padding:8px 13px}footer{gap:9px}.spots{gap:7px}.spots button{font-size:13px;padding:6px 11px}#stage{touch-action:none;cursor:grab}#stage:active{cursor:grabbing}#guide{font-size:13px}#modes{flex-wrap:wrap}#modes button{border-radius:7px}#views{background:#152520}.pane b{font-size:10px;top:6px;left:9px;opacity:.8}</style>
 """+text[b:]
 text=text.replace('</body>','<script>window.trailWorld='+(j.cache/'obstacles.json').read_text()+';</script><script>'+(BASE/'viewer/trail.js').read_text(encoding='utf8')+'</script></body>')
 (path/'Explore.html').write_text(text,encoding='utf8')
if __name__=='__main__' and 'page' in sys.argv:page()
