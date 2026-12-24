from ride_fuse import *
rng=np.random.default_rng(431)
layers=[]
def add(points,color,sizes,name):
 print(name,len(points))
 layers.append((points.astype('f'),np.clip(color,0,255).astype('u1'),np.broadcast_to(sizes,points.shape).astype('f')))
def noise(h,w,r):
 return c.resize(rng.normal(size=(max(2,h//r),max(2,w//r))).astype('f'),(w,h),interpolation=c.INTER_CUBIC)
def land():
 a=np.load(root/'track.npz')
 rgb=a['color'].astype('f');h=a['height'];w=a['support']
 # Estimate the road center and width in cross-sections, only from observed ground.
 X=(np.arange(W,dtype='f')-W//2)/G
 score=np.clip((rgb[:,:,2]-rgb[:,:,1]-8)/17,0,1)*np.clip((rgb[:,:,0]-37)/45,0,1)
 score=np.maximum(score,np.clip((rgb[:,:,0]-88)/34,0,1))
 score*=np.exp(-.5*(X/.69)**2)*np.clip(w*18,0,1)
 support=c.blur(score,(1,31))
 mass=support.sum(1)
 mid=smooth((support@X)/np.maximum(1,mass),15)
 width=smooth(np.clip((support>0.25).sum(1)/G*.52,.31,.88),32)
 # When the camera looks up, extend local road patches instead of projecting the sky onto the ground.
 reliable=(np.arange(H)>1230)&(np.arange(H)<7680)&(mass>9)
 width[~reliable]=.48
 mid[~reliable]=0
 mid=smooth(mid,21);width=smooth(width,18)
 np.savez(root/'lane.npz',mid=mid,width=width)
 offset=np.abs(X[None,:]-mid[:,None])-width[:,None]
 green=np.clip(.5+offset*7,0,1)
 yy=np.arange(H)
 alt=(2450+np.abs((yy+750)%3200-1600)).astype(int)
 pick=np.clip((yy-7590)/150,0,1)+np.clip((1300-yy)/145,0,1)
 xmap=(np.arange(W,dtype='f')[None,:]+(mid[alt]-mid)[:,None]*G).astype('f')
 ymap=np.broadcast_to(alt[:,None],(H,W)).astype('f')
 fallback=c.remap(rgb,xmap,ymap,c.INTER_LINEAR,borderMode=c.BORDER_REFLECT)
 fallback+=np.clip((yy[:,None,None]-7500)/900,0,1)*np.array([10,-3,9])
 blend=np.maximum(pick[:,None],np.clip((np.abs(X)-1.5)*.7,0,1)[None,:]*np.clip((yy[:,None]-5450)/260,0,1)).astype('f')
 rgb=rgb*(1-blend[...,None])+fallback*blend[...,None]
 h=h*(1-blend)+c.remap(h,xmap,ymap,c.INTER_LINEAR,borderMode=c.BORDER_REFLECT)*blend
 # Elevation contains measured depth residuals plus inferred bank height and small-scale roughness.
 h=c.GaussianBlur(h,(0,0),2.2)
 irregular=noise(H,W,18);small=noise(H,W,4)
 veg=np.clip(green*.5+np.clip((rgb[:,:,1]-rgb[:,:,0]-18)/34,0,1)*.5,0,1)
 veg*=np.clip((np.abs(X[None,:]-mid[:,None])-.23)*8,0,1)
 bank=veg*(.07+.046*np.tanh(8*offset)+.020*irregular+.009*small)
 terrain=1-h*.56-bank-.014*noise(H,W,100)-.003*small
 rgb+=((irregular*3+small*3)*veg)[...,None]
 # Dense ground close to the path, then larger ellipsoids at the field margins.
 rows,cols=np.indices((H,W),dtype=np.int32)
 core=(abs(X)[None,:]<1.45)
 sel=(core&(cols%2==0)&(rows%2==0))|(~core&(cols%5==0)&(rows%5==0))
 a,b=np.nonzero(sel)
 sz=np.where(core[0,b],1.52,3.94)/G
 add(np.column_stack([X[b],terrain[a,b],start-a/G]),rgb[a,b],sz[:,None]*[1,.39,1],'track')
 # Seed anisotropic stems where the multiview color and depth indicate raised vegetation.
 ys,xs=np.nonzero((veg>.52)&(np.abs(X)[None,:]<4.3))
 chosen=rng.choice(len(ys),156000,replace=False)
 a,b=ys[chosen],xs[chosen]
 length=rng.uniform(.035,.146,len(a))*veg[a,b]
 color=rgb[a,b]*rng.uniform(.69,1.09,(len(a),1))
 point=np.column_stack([X[b],terrain[a,b]-.28*length,start-a/G])
 add(point,color,np.column_stack([.008+length*.04,length*.43,.009+length*.05]),'stems')
 add(point+np.column_stack([.11*length,-.53*length,.08*length]),color*[.92,1.21,1.19],np.column_stack([.006+length*.03,length*.21,.006+length*.04]),'tips')
 # Wider rolling field around the observed strip.
 z,x=np.mgrid[-84:119:.24,-56:56:.24]
 sel=(abs(x)>6.85)|(z<start-H/G+.1)|(z>start-.1)
 height=.94-.12*noise(*z.shape,15)-.18*np.cos(z*.49)*np.sin(x*.48)
 col=rgb[np.clip(((start-z)*G).astype(int),0,H-1),np.where(x<0,92,W-93)]
 col=c.GaussianBlur(col,(0,0),4)
 add(np.column_stack([x[sel],height[sel],z[sel]]),col[sel],np.array([.196,.091,.196]),'far fields')
def hills():
    # Trace the observed ridge profile at a clear frame. Discard the portion masked by the rider.
    im=frame(480);f=c.GaussianBlur(im,(7,7),2)
    skyline=np.argmax((f[:125,:,0]<163)&(f[:125,:,1]<175),axis=0)
    skyline[202:375]=np.linspace(skyline[201],skyline[375],173)
    elev=smooth((130-skyline)/F,4)
    np.save(root/'skyline.npy',elev)
    # Finite slopes with varying crest distance. Continue the visible profile beyond the observed azimuth.
    for j in range(2):
        phi=np.linspace(-np.pi,np.pi,1520,endpoint=False)
        along=np.linspace(0,1,68)
        p,q=np.meshgrid(phi,along)
        u=np.arccos(np.cos((p+.70+j*.5)*2.47))/np.pi
        u=(u*719).astype(int)
        crest=elev[u]*(.81+.18*j)+.028*np.sin(7*p+1.2*j)+.024*j
        radius=(62+j*36)+(32+14*j)*q+5*np.cos(p*6)+6*np.sin(p*4+j)
        radius*=1+.24*np.abs(np.cos(p))
        slope=1-(crest*radius+1)*q**1.28+noise(*p.shape,9)*.36
        x=radius*np.sin(p);z=radius*np.cos(p)+15
        # Sample mountain colors below skyline, excluding the foreground.
        colidx=np.where((u>=197)&(u<386),u+203,u)
        col=im[np.clip((skyline[colidx]+8+(1-q)*58).astype(int),0,125),colidx].astype('f')
        col=c.GaussianBlur(col,(5,5),1)
        col=col*.55+np.array([87,112,126])*.45+noise(*p.shape,6)[...,None]*4
        col+=(j*16-12*(1-q))[...,None]
        add(np.column_stack([x.ravel(),slope.ravel(),z.ravel()]),col.reshape(-1,3),np.array([.65,.40,.65])*(1+j*.3),'ridge')
    # Only the sky is at infinity. Use smooth sky colors sampled above the hillside.
    sky=np.load(root/'ridge.npz')['color'].astype('f')
    sky=c.GaussianBlur(sky,(0,0),20)
    p,q=np.meshgrid(np.linspace(-np.pi,np.pi,1240,endpoint=False),np.linspace(-1.59,.17,255))
    a=np.clip((p*540+1270).astype(int),575,1460);b=np.clip((q*540+438).astype(int),68,320)
    colors=sky[b,a]
    colors=c.GaussianBlur(colors,(0,0),6)
    add(430*np.column_stack([(np.sin(p)*np.cos(q)).ravel(),np.sin(q).ravel(),(np.cos(p)*np.cos(q)).ravel()]),colors.reshape(-1,3),np.array([2.68]*3),'sky')
if __name__=='__main__':
 land();hills()
 v=tuple(np.concatenate(t) for t in zip(*layers))
 print('total',len(v[0]))
 (root/'world.gz').write_bytes(encode(*v))


