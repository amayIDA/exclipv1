from ride_observed import *
def build():
    layers=[]
    def add(p,color,scale):
        print(len(p))
        layers.append((p.astype('f'),color.clip(0,255).astype('u1'),np.broadcast_to(scale,p.shape).astype('f')))
    v=np.load(folder/'surface.npy')
    # Fill ground outside the filmed corridor using other observations along the road.
    a,b=np.indices((H,W),dtype=np.int32)
    x=(b-W//2)/G
    alt=2450+abs((a+750)%3200-1600)
    blend=np.maximum(np.clip((a-6290)/420,0,1),np.clip((1300-a)/170,0,1))
    blend=np.maximum(blend,np.clip((abs(x)-.85)*1.25,0,1)*np.clip((a-5000)/160,0,1))
    v+=(v[alt,b]-v)*blend[:,:,None].astype('f')
    col=v[:,:,:3]
    y=1.032-c.GaussianBlur(v[:,:,3],(0,0),1.7)
    core=abs(x)<1.4
    ok= (core&(a%2==0)&(b%2==0))|(~core&(a%6==0)&(b%6==0))
    add(np.column_stack([x[ok],y[ok],start-a[ok]/G]),col[ok],np.where(core[ok],1.57,4.5)[:,None]/G*[1,.46,1])
    z,x=np.mgrid[-100:133:.32,-75:75:.32]
    sel=(abs(x)>6.8)|(z<start-H/G+.18)|(z>start-.18)
    field=col[np.clip(((start-z)*G).astype(int),0,H-1),np.where(x<0,115,W-115)]
    add(np.column_stack([x[sel],np.ones(sel.sum()),z[sel]]),c.GaussianBlur(field,(0,0),3)[sel],[.27,.13,.27])
    far=np.load(folder/'distant.npy')
    # Extend the angular coverage behind the route with mirrored observations.
    th,el=np.meshgrid(np.arange(-np.pi,np.pi,.0032),np.arange(-1.57,.105,.0032))
    u=th*590+1390;u=450+np.abs((u-450+1090)%2180-1090)
    v=np.minimum(el*590+548,588)
    atlas=c.remap(far,u.astype('f'),v.astype('f'),c.INTER_LINEAR)
    color=atlas[:,:,:3]
    # Correct seams above the skyline while keeping the village in focus.
    weight=np.clip((-el-.155)*12,0,1)
    color+=(c.GaussianBlur(color,(0,0),6)-color)*weight[...,None]
    rad=290+np.clip(c.GaussianBlur(atlas[:,:,3],(0,0),10)-1,-.6,1.4)*34+weight*75
    p=np.stack([np.cos(el)*np.sin(th),np.sin(el),np.cos(el)*np.cos(th)],2)*rad[:,:,None]
    sel=(el>-.23)|((np.indices(el.shape)[0]%3==0)&(np.indices(el.shape)[1]%3==0))
    add(p[sel],color[sel],(rad[sel]*np.where(el[sel]>-.23,.00265,.008))[:,None])
    allpts=tuple(np.concatenate(t) for t in zip(*layers))
    print('shared',len(allpts[0]))
    (folder/'world.gz').write_bytes(encode(*allpts))
if __name__=='__main__':build()
