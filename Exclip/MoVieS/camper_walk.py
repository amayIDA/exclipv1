"""Camper-specific Memofoam prototype. World coordinates are right, down, forward."""
from make_exclip import *
from types import SimpleNamespace
from scipy.ndimage import gaussian_filter1d
j=Job(next((Path.home()/'Downloads/Videos').glob('458*-01-*.mp4')));j.extract()
src=j.cache
j.cache=BASE/'temp/camper'; j.name='Camper-Walk'; j.out=BASE/'out'/j.name;j.out.mkdir(exist_ok=True)
F=636.
rng=np.random.default_rng(42)
def v(*x):return np.array(x,float)
def ray(x,y,z):return np.stack(np.broadcast_arrays((x-368)*z/F,(y-207)*z/F,z),-1)
def pix(p):return p[...,:2]*F/p[...,2:3]+v(368,207)
def floor(z):return 1.45+.03*z
def sample(im,uv):
 return np.concatenate([c.remap(im,k.reshape(-1,1,2).astype("f"),None,c.INTER_LINEAR,borderMode=c.BORDER_REPLICATE).reshape(-1,3) for k in np.array_split(uv,len(uv)//30000+1)])
# Robust temporal fusion of the unobstructed frames.
im=np.median(np.stack([j.rgb(i) for i in (0,1,2,3,4,5,6)]),0)
late=np.median(np.stack([j.rgb(i) for i in range(210,305,10)]),0)
im[:,:80]=late[:,:80]
im=im+.34*(im-c.GaussianBlur(im,(0,0),.95))
pieces=[]
def add(p,col,s,alpha=1):
 p=np.asarray(p).reshape(-1,3);n=len(p)
 pieces.append((p,np.broadcast_to(col,(n,3)),np.broadcast_to(s,(n,)),np.broadcast_to(alpha,(n,))))
def pack():
 p,b,s,a=map(np.concatenate,zip(*pieces));pieces.clear()
 blob=encode(p,b,s)
 if np.min(a)<1:
  raw=bytearray(gzip.decompress(blob));np.frombuffer(raw,'<f2',len(p)*8)[6::8]=np.clip(a,0,1)
  blob=gzip.compress(raw,compresslevel=2,mtime=0)
 return blob,len(s)
def quad(P,col=None,uv=None,step=.012,shade=1):
 a,b,d,e=P
 nx,ny=[max(2,int(np.linalg.norm(t-a)/step)+1) for t in (b,e)]
 u,w=np.meshgrid(np.linspace(0,1,nx),np.linspace(0,1,ny))
 u=u.reshape(-1,1);w=w.reshape(-1,1)
 def mix(a,b,d,e):return (a+(b-a)*u)*(1-w)+(e+(d-e)*u)*w
 p=mix(*P)
 if col is None:col=sample(im,pix(p) if uv is None else mix(*np.array(uv)))
 add(p,np.array(col)*shade,step*.71)
def rod(a,b,r,col,step=.013):
 a,b=np.array(a),np.array(b);D=b-a;L=np.linalg.norm(D);D/=L
 X=np.cross(D,[0,1,0] if abs(D[1])<.95 else [1,0,0]);X/=np.linalg.norm(X);Y=np.cross(D,X)
 ang,t=np.meshgrid(np.arange(0,np.pi*2,min(1.,step/r)),np.linspace(0,L,max(2,int(L/step)+1)))
 n=np.cos(ang.ravel()[:,None])*X+np.sin(ang.ravel()[:,None])*Y
 add(a+t.ravel()[:,None]*D+r*n,np.asarray(col)*(.78+.28*(n@v(-.5,-.8,-.3)))[:,None],step*.71)
def ball(center,r,col,n=650):
 d=rng.normal(size=(n,3));d/=np.linalg.norm(d,axis=1)[:,None]
 add(center+d*r,np.array(col)*(.83-.29*d[:,1:2])*rng.uniform(.85,1.12,(n,1)),np.max(r)*3.3/np.sqrt(n))
def camper(transform=None):
 # Back face, left wall and roof defined by measured image corners.
 A=ray(185,110,9.57); B=ray(324,127,10.79);B[1]=A[1]+.0366
 U=B-A; V=v(-.528,.026,.849); D=v(0,1,0)
 def T(u,h,z):return A+U*u+D*h+V*z
 if transform is not None:
  T,U,V=transform
 def box(l,r,t,b,z,Z,front=None,side=None,end=(90,96,94),roof=(105,112,113)):
  a,b1,d,e=[T(i,k,z) for i,k in [(l,t),(r,t),(r,b),(l,b)]]
  m=V*(Z-z)
  uv=[[186,111],[323,127],[319,228],[184,223]] if t==0 else ([[222,226],[287,228],[287,271],[222,271]] if t==1.70 else None)
  quad([a,b1,d,e],front,uv)
  left=[a,a+m,e+m,e]
  luv=[[181,114],[135,145],[137,232],[181,222]] if t==0 else pix(np.array(left))
  if t==1.91:
   side=None
   luv=[[171,249],[120,248],[119,265],[172,263]]
  quad(left,side,luv)
  quad([b1,b1+m,d+m,d],side,luv,shade=.88)
  quad([a+m,b1+m,d+m,e+m],end,step=.019)
  quad([a,b1,b1+m,a+m],roof,step=.019)
  quad([e,d,d+m,e+m],(13,16,18),step=.022)
 box(0,1,0,1.71,0,3.55)
 box(.19,.78,1.70,2.2,.03,3.5)
 box(.015,.985,-.045,.015,-.025,3.59,(103,110,124),(76,82,85))
 # Glazing and trim on the inferred front wall
 for l,r in [(.11,.45),(.52,.89)]:
  quad([T(l,.42,3.57),T(r,.42,3.57),T(r,1.14,3.57),T(l,1.14,3.57)],uv=[[194,140],[226,143],[225,184],[194,182]])
 for h in [1.28,1.34]:
  rod(T(0,h,3.57),T(1,h,3.57),.02,(80,76,29))
 box(.055,.94,1.91,2.77,.32,4.53,None,(13,13,82),(16,14,89),(20,18,90))
 box(.085,.92,1.40,2.32,3.56,4.57,(15,17,42),(18,22,21),(22,24,27),(23,19,94))
 box(.075,.93,2.20,2.81,4.55,5.47,(18,15,89),(18,14,92),(20,19,84),(23,20,101))
 box(.045,.96,2.72,2.88,5.46,5.59,*[(47,49,48)]*4)
 for l in [.12,.7]:
  quad([T(l,2.31,5.49),T(l+.18,2.31,5.49),T(l+.18,2.51,5.49),T(l,2.51,5.49)],(125,148,167))
 for h in np.arange(2.32,2.66,.06):rod(T(.33,h,5.49),T(.66,h,5.49),.023,(19,19,19))
 # Raised casings, roof channels, marker lights and door hardware.
 for u in [-.006,1.006]:
  for z1,z2 in [(.43,1.84),(2.85,3.39)]:
   top=.37 if z1<1 else .62
   for h in [top,1.07]:
    rod(T(u,h,z1),T(u,h,z2),.021,(22,25,24))
   for z in [z1,z2,(z1+z2)/2]:
    rod(T(u,top,z),T(u,1.07,z),.018,(21,23,23))
   quad([T(u,top,z1),T(u,top,z2),T(u,1.07,z2),T(u,1.07,z1)],uv=[[163,150],[176,146],[176,181],[164,184]])
  for h in [1.32,1.375]:
   rod(T(u,h,.1),T(u,h,3.5),.018,(68,64,20))
  for z in [.02,3.53]:rod(T(u,0,z),T(u,1.71,z),.017,(69,77,78))
 for u in [.08,.29,.5,.71,.92]:
  rod(T(u,-.055,.06),T(u,-.055,3.5),.023,(110,115,118),.02)
  ball(T(u,.015,-.042),v(.052,.027,.021),(22,24,89),100)
 for u in [.048,.95]:
  for z in [2.35,3.45,4.42]:
   rod(T(u,1.95,z),T(u,2.68,z),.011,(8,8,40))
  rod(T(u,2.07,.39),T(u,2.07,4.6),.018,(23,20,116))
  for z1,z2 in ([(.39,4.7)] if transform is None else [(1.56,3.91)]):
   rod(T(u,2.67,z1),T(u,2.67,z2),.023,(11,11,47))
  for z in [2.52,3.65]:rod(T(u,2.18,z),T(u,2.18,z+.18),.02,(69,64,59))
 for u in [.04,.96]:
  outward=U/np.linalg.norm(U)*(-1 if u<.5 else 1)
  for z in [1.01,4.48]:
   o=T(u,0,z);o[1]=floor(o[2])-.48
   rod(o-.21*outward,o+.13*outward,.48,(14,13,14),.015)
   for r,h,col in [(.455,.13,(12,11,12)),(.285,.15,(46,47,47)),(.21,.16,(22,22,22)),(.115,.18,(67,67,66))]:
    count=5000 if transform is None else max(480,int(17400*r*r))
    ang=rng.uniform(0,np.pi*2,count);rr=np.sqrt(rng.random(count))*r
    add(o+outward*h+rr[:,None]*(np.sin(ang)[:,None]*V+np.cos(ang)[:,None]*D),col,.013)
 box(.03,.97,2.40,2.58,-.14,.36,(44,47,48),(27,29,29))
 for u in [.075,.92]:
  quad([T(u-.033,1.99,.29),T(u+.033,1.99,.29),T(u+.033,2.38,.29),T(u-.033,2.38,.29)],uv=[[175,248],[181,248],[181,271],[175,271]],step=.009)
 for u in [.1,.9]:
  rod(T(u,2.76,.42),T(u,2.76,5.18),.09,(19,17,16),.034)
 for u in [.45,.7]:
  rod(T(u,2.49,-.14),T(u,3.25,-1.03),.021,(99,95,88))
 for k in range(4):
  h=2.54+.20*k;z=-.22-.245*k
  quad([T(.44,h,z),T(.71,h,z),T(.71,h,z-.19),T(.44,h,z-.19)],(85,87,93))
  rod(T(.44,h,z),T(.71,h,z),.022,(114,113,121))
def site():
 # Sling chair with crossed supports on both sides.
 dark=(18,15,21)
 rails=[]
 for i,z in enumerate([7.65,7.11]):
  a=ray(335+12*i,266,z);b=ray(366+10*i,322,z);d=ray(397+8*i,316,z)
  e=ray(349+7*i,0,z);e[1]=floor(z);f=ray(392+6*i,0,z);f[1]=floor(z)
  for l,r in [(a,b),(a,e),(b,f),(d,f),(e,d),(b,d)]:rod(l,r,.023,dark,.009)
  rails.append([a,b,d,e,f])
 a,b=rails
 for i in [0,1,2]:
  rod(a[i],b[i],.023,dark,.01)
 for i in [0,1]:
  quad([a[i],b[i],b[i+1],a[i+1]],uv=[[336,267],[346,269],[377,319],[366,320]] if i==0 else None,step=.007)
 for i in range(3):
  rod(a[0]+v(.04*i,0,0),a[1]+v(.04*i,0,0),.02,(61,94,133))
 o=ray(505,339,8.0);o[1]=floor(8)
 for ang in np.arange(0,6.28,.39):
  r=rng.uniform(.115,.205)
  ball(o+v(.79*np.sin(ang),-.075,.70*np.cos(ang)),v(r,r*.82,r),v(47,52,58)*rng.uniform(.5,1.6))
 for k in range(14):
  a=rng.uniform(0,6.28)
  rod(o+v(.64*np.sin(a),-.06,.56*np.cos(a)),o+v(.14*np.cos(a),-.32,.13*np.sin(a)),rng.uniform(.04,.09),v(19,22,28)*rng.uniform(.55,1.8))
 for i in range(600):
  add(o+v(rng.normal(0,.22),-.16,rng.normal(0,.22)),(14,30,rng.uniform(60,175)),.022)
def forest():
 # Vary spacing with distance. World-space shadows persist under camera changes.
 ground=im[365:401,35:730].clip(0,255).astype('uint8')
 def shade(p,b):
  x,y,z=p.T
  for X,Z,w,h,d in [(-3.45,11,2.05,3.0,.85),(-.02,7.4,.58,.48,.72),(1.7,8,.97,.88,.69)]:
   b*=1-d*np.exp(-(((x-X)/w)**2+((z-Z)/h)**2)**2)[:,None]
  return b
 for r1,r2,step in [(0,5,.046),(5,14,.034),(14,30,.099)]:
  # radial ground samples
  a=np.arange(r1+.001,r2,step)
  lens=np.ceil(2*np.pi*a/step).astype(int)
  a=np.repeat(a,lens)
  u=np.concatenate([np.arange(n)*(2*np.pi/n)+rng.random() for n in lens])
  x,z=a*np.sin(u),a*np.cos(u)
  keep=(z>2)&(abs(x)<8) if r1==5 else np.ones(len(x),bool)
  if r1==5:keep|=rng.random(len(x))<.30
  x=x[keep];z=z[keep]
  p=np.stack([x,floor(z)+rng.normal(0,.009,len(z)),z],1)
  b=ground[((z*73+3*np.sin(x*3))%35).astype(int),((x*75+5*np.cos(z*3))%694).astype(int)].astype(float)
  uv=pix(p);X,Y=uv.T
  real=(z>0)&(X>=0)&(X<736)&(Y<414)&((Y>363)|((X>575)&(Y>338))|((X<92)&(Y>282)))
  b[real]=sample(im,uv[real])
  b*=np.clip(1.18-.032*np.hypot(x,z),.42,1)[:,None]
  add(p,shade(p,b),step*np.where((z>2)&(abs(x)<8),.85,1.29))
 # Close ground detail and small clumps of leaf litter.
 y,x=np.mgrid[278:414,0:736]
 z=1.45*F/(y-207-.03*F)
 mask=(z<19)
 x=x[mask];y=y[mask];z=z[mask]
 b=ground[((z*73+3*np.sin(x*.03))%35).astype(int),((x*2+5*np.cos(z*3))%694).astype(int)].astype(float)
 ok=(y>362)|((x<92)&(y>282))|((x>575)&(y>330))|((x>322)&(x<460)&(y>304)&(y<319)&((x<334)|(x>405)))
 b[ok]=im[y[ok],x[ok]]
 p=ray(x,y,z);p[:,1]-=.018
 add(p,shade(p,b),z/F*.94)
 for l in range(6):
  x=rng.uniform(-9,9,1900);z=rng.uniform(2,18,1900)
  q=np.stack([x,floor(z)-.03,z],1)
  b=ground[rng.integers(0,35,len(x)),rng.integers(0,682,len(x))].astype(float)
  b=shade(q,b)
  for offset in [0,.018,.034]:
   add(q+v(offset,-.004,offset*.4),b,.014)
 print('ground' ,sum(len(a[0]) for a in pieces))
 # Forest backdrop sampled from the visible woods only, without people or equipment.
 woods=np.concatenate([late[:272,0:93],im[:272,326:471],im[:272,617:735]],1)
 t,h=np.meshgrid(np.linspace(-np.pi,np.pi,860),np.linspace(-1.23,.16,185))
 q=dirs(t.ravel(),h.ravel());p=q*30;uv=pix(p)
 x,y=uv.T
 b=woods[np.clip(((h.ravel()+.3)*645).astype(int),0,271),((t.ravel()*565)%woods.shape[1]).astype(int)]
 ok=(p[:,2]>0)&(x>=0)&(x<736)&(y>=0)&(y<275)&((y<98)|(x<89)|(x>325))&((x<470)|(x>620))
 b[ok]=sample(im,uv[ok])
 add(p,b,.186)
 # Depth-varying samples of observed vegetation, grouped into separate stands.
 y,x=np.mgrid[0:323,0:736]
 z=19+2*np.sin(x*.026)+.92*np.cos(x*.012+y*.032)
 for X,R,width in [(349,16,12),(369,18,9),(491,13,15),(633,14,10),(698,16,8),(25,14,11),(82,19,10)]:
  z=np.where(abs(x-X)<width,R-.22+.001*(x-X)**2,z)
 keep=(y<226+920/z)&((x<92)|(x>325)|(y<105))
 # Replace occluded forest with nearby forest samples along separate depth layers.
 b=im[y,x].copy()
 occluded=(~keep)&(y<226+920/z)
 b[occluded]=woods[y[occluded]%272,x[occluded]%woods.shape[1]]
 smoke=(x>489)&(x<675)&(y<275)&(b[:,:,0]>b[:,:,2]+7)
 b[smoke]=woods[y[smoke]%272,(x[smoke]-435)%woods.shape[1]]
 mask=keep|occluded
 add(ray(x[mask],y[mask],z[mask]),b[mask],z[mask]/F*.8)
 # Extra canopy overhead
 a=rng.uniform(-np.pi,np.pi,5500);q=dirs(a,rng.uniform(-1.58,-1.2,len(a)))
 add(q*29,woods[rng.integers(0,80,len(a)),rng.integers(0,woods.shape[1],len(a))],.47)
 print('distant trees',sum(len(a[0]) for a in pieces))
 for k in range(78):
  a=rng.uniform(-np.pi,np.pi);r=rng.uniform(19,27) if abs(a)<.64 else rng.uniform(13,25)
  if k<7:
   x,r=[(25,14),(82,19),(349,16),(369,18),(491,13),(633,14),(698,16)][k]
   o=ray(x,0,r)
  else:o=v(np.sin(a)*r,0,np.cos(a)*r)
  o[1]=floor(o[2]);rad=rng.uniform(.12,.36);ht=rng.uniform(9,18)
  lean=v(rng.normal(0,.045),-1,rng.normal(0,.035))
  # bark sampled down several vertical trunks
  n=1200;h=rng.random(n)*ht;t=rng.random(n)*6.283
  norm=np.stack([np.sin(t),np.zeros(n),np.cos(t)],1)
  p=o+h[:,None]*lean+norm*rad*(1-.62*h[:,None]/ht)
  b=im[((h*41)%97).astype(int),345+((t*5)%13).astype(int)]
  add(p,np.minimum(b,57)*(.69+.25*norm[:,0:1]),.069)
  for l in range(9):
   height=rng.uniform(1.1 if r>13 else 2.7,ht)
   az=rng.uniform(0,6.283);tip=o+height*lean
   vec=v(np.sin(az),-.22,np.cos(az))*rng.uniform(.7,2.7)
   rod(tip,tip+vec,.042,(15,24,23),.098)
   n=90;leaf=tip+vec*rng.uniform(.38,1.35,(n,1))+rng.normal(size=(n,3))*[.5,.21,.45]
   b=woods[rng.integers(135,244,n),rng.integers(0,woods.shape[1],n)]
   add(leaf,np.minimum(b,90)*rng.uniform(.6,1.07),rng.uniform(.042,.092,n))
def environment():
 camper();site();forest()
 print('total',sum(len(a[0]) for a in pieces))
 blob,k=pack();(j.cache/'site.gz').write_bytes(blob)

def motion(i):
 f=j.rgb(i);mask=c.imread(str(j.cache/f'person{i}.png'),0)
 mask=c.morphologyEx(mask,c.MORPH_CLOSE,np.ones((4,4),'uint8'))
 # Track the walking trajectory and transition onto the sling.
 Z=np.interp(i,[0,10,24,43,63,83,106,131,155,180,197,309],[1.58,1.82,2.45,3.25,4.66,5.59,6.41,6.99,7.10,7.19,7.34,7.34])
 dt=c.distanceTransform(mask,c.DIST_L2,5)
 y,x=np.where(mask>0)
 if len(x):
  d=np.load(src/f'hq{i}.npy')
  d=c.GaussianBlur(d,(0,0),2)[y,x]
  thick=np.minimum(.22,np.sqrt(dt[y,x]*Z/F*.23))
  z=Z+np.clip((d-np.median(d))*1.35,-.19,.19)
  if i>=184:z+=np.maximum(0,x-402)*.0035
  color=f[y,x].astype(float)
  step=2 if len(x)>28000 else 1
  for frac in [-1.,-.6,-.17,.25,.65,1.]:
   idx=np.arange(len(x))
   if frac not in [-1.,1.]:idx=idx[(dt[y,x]<5)|(idx%6==0)]
   if frac==1.:idx=idx[::step]
   add(ray(x[idx],y[idx],(z+frac*thick)[idx]),color[idx]*(1-.12*(frac+1)),Z/F*(.64 if frac==-1 else 1.05))
 # Blue smoke from the actual video. Distribute opacity over a shallow plume.
 y,x=np.mgrid[0:318:2,465:733:2];b,g,r=f[y,x].astype(float).transpose(2,0,1)
 alpha=np.clip((b-r-5)/63,0,.62)*np.clip((g-27)/32,0,1)
 sel=(alpha>.04)&(x>497-(316-y)*.13)&(x<537+(316-y)*1.02)
 a=alpha[sel];X=x[sel];Y=y[sel]
 z=8.04+np.sin(X*2.1+Y*.85)*.17*(1-Y/380)
 add(ray(X,Y,z),[129,119,69],.022,a*.34)
 if i>130:
  y,x=np.mgrid[303:366,389:432];lit=f[y,x,2]>170
  add(ray(x[lit],y[lit],7.12),f[y[lit],x[lit]],.012)
 blob,count=pack();(j.cache/f'frame{i}.gz').write_bytes(blob)
 return dict(count=count),dict(position=[0,0,0],quaternion=[0,0,0,1],target=[-1,0,-8],distance=8.)
def build():
 subprocess.run(['node','viewer/build.cjs',str(j.cache)],check=True)
 if not (j.cache/'site.gz').exists():environment()
 shot=SimpleNamespace(F=F,world=(j.cache/'site.gz').read_bytes())
 entries=[]
 for i in range(j.n):
  cached=j.cache/f'frame{i}.gz'
  if cached.exists():
   entries.append((dict(count=int.from_bytes(cached.read_bytes()[-4:],'little')//32),dict(position=[0,0,0],quaternion=[0,0,0,1],target=[-1,0,-8],distance=8.)))
  else:entries.append(motion(i))
  if i%50==0:print('Frame',i)
 path,n=write_part(j,shot,1,0,entries)
 # Record the provenance in both the clip and the local viewer.
 prov='Camper study. Video-textured estimated geometry, synthesized hidden surfaces and forest, SAM 2 tracking, MoVieS depth. Static viewpoint.'
 file=path/(j.name+'.exclip')
 with ZipFile(file) as zin,ZipFile(file.with_suffix('.tmp'),'w') as zout:
  for name in zin.namelist():
   data=zin.read(name)
   if name=='scene.json':
    meta=json.loads(data);old=meta['provenance'];meta['provenance']=prov;data=json.dumps(meta)
   zout.writestr(name,data)
 file.with_suffix('.tmp').replace(file)
 scene=path/'manual-data/scene.js'; scene.write_text(scene.read_text(encoding='utf8').replace(old,prov),encoding='utf8')
 subprocess.run(['node','viewer/check.mjs',str(j.cache/'codec.mjs'),str(file)],check=True)
 page()
def page():
 path=j.out/'Part-001'
 text=(BASE/'viewer/index.html').read_text(encoding='utf8')
 for k,val in dict(NAME='Camper Walk',W=736,H=414,ASPECT=177.778,FPS=24,LAST=309,PARTS='').items():text=text.replace('@'+k+'@',str(val))
 text=text.replace('id="views"','id="views" class="single"').replace('id="compare" aria-pressed="true"','id="compare" aria-pressed="false"')
 text=text.replace('<b>3D RECONSTRUCTION</b>','').replace('Hold F to follow','Shift to move faster').replace('Focus subject','Trailhead').replace('Wide view','Overlook')
 text=text.replace('<button id="reset">Reset</button>','<button id="truck">Truck side</button><button id="fire">By the fire</button><button id="reset">Reset</button>')
 text=text.replace('<button id="truck">','<button id="look" title="Change the drag pivot to your current position">Look around</button><button id="truck">').replace('Camper Walk · 3D comparison','Memofoam · Camper Walk')
 text=text.replace('</body>' ,"""<script>
 const btn=id=>document.getElementById(id);
 btn('manual').click();
 if(location.hash==='#play'){
   const wait=setInterval(()=>{if(btn('status').textContent.includes('frame')){clearInterval(wait);btn('play').click()}},150);
 }
 const place=(p,t)=>{btn('manual').click();window.__memoDebug?.setCamera(p,t)};
 btn('look').onclick=()=>{
   btn('manual').click();
   const cam=window.__memoDebug;if(!cam)return;
   const {position:p,target:t}=cam.getCamera(),d=t.map((x,i)=>x-p[i]);
   const r=Math.hypot(...d);
   cam.setCamera(p,p.map((x,i)=>x+d[i]*(r<.1?8:.045)/r));
   btn('look').textContent=r<.1?'Look around':'Orbit';
 };
 for(const id of ['manual','reset','wide','fire','truck','focus','original'])if(id!=='manual')btn(id).addEventListener('click',()=>btn('look').textContent='Look around');
 btn('truck').onclick=()=>place([-9.55,.75,-5.4],[-3.5,-.33,-11.4]);
 btn('fire').onclick=()=>place([2.85,.56,-3.9],[-1.35,-.29,-8.9]);
 btn('reset').onclick=()=>{btn('manual').click();window.focusAt(0)};
 btn('wide').onclick=()=>place([1.3,2.9,-1],[-1,-.4,-9]);
 </script></body>""")
 (path/'Explore.html').write_text(text,encoding='utf8')
if __name__=='__main__':build()


