from moto_scene import *
def gather():
    # Cache the actual multiview observations before extrapolation.
    import inspect
    import moto_scene
    s=inspect.getsource(moto_scene.world).split('    d,idx=')[0]
    exec(s+'    np.savez(root/"coverage.npz",sums=sums,floor=floor)\nworld()',dict(vars(moto_scene)))
def sat(x):
    v=np.clip(x,0,1);return v*v*(3-2*v)
def reflect(a,lo,hi):
    return lo+(hi-lo)-np.abs((a-lo)%(2*(hi-lo))-(hi-lo))
def build():
    if not (root/'coverage.npz').exists():gather()
    cov=np.load(root/'coverage.npz')
    sums=cov['sums'];floor=cov['floor']
    valid=sums[:,:,0]>.0005
    v=sums[:,:,1:]/np.maximum(sums[:,:,:1],1.e-8)
    dist,idx=distance_transform_edt(~valid,return_indices=True)
    v=v[tuple(idx)]
    # Remove isolated boundary streaks from sparse correspondences.
    weight=c.GaussianBlur(valid.astype('f'),(0,0),2.4)
    rgb=v[:,:,:3]
    xyz=np.indices(weight.shape,dtype='f')
    x=(xyz[1]+.5)/1130-.29;y=(xyz[0]+.5)/1130-.205
    rad=v[:,:,3]
    tree=rgb[120:201,315:785].copy()
    dirt=c.resize(frame(0)[839:1079,520:1340],(260,80),interpolation=c.INTER_AREA).astype('f')
    grass=rgb[301:366,1370:1680].copy()
    def tex(tile,xx,yy):
        return c.remap(tile,xx.astype('f'),yy.astype('f'),c.INTER_LINEAR,borderMode=c.BORDER_REFLECT_101)
    def extend(u,t):
        xx=1130*t;yy=1130*u
        dx=16*np.sin(xx/89+yy/82)+8*np.cos(yy/47)
        dy=5*np.sin(xx/33)+12*np.sin(xx/110)+5*np.sin(yy/38)
        leaves=tex(tree,xx+dx,yy+dy)
        gravel=tex(dirt,xx+dx,yy*.8+dy)
        bank=tex(grass,xx*.87+dx,yy+dy)
        # Continue the hillside along the observed pan and behind the track.
        line=-.018+.02*np.sin(3*t)-.013*np.cos(6*t)-.045*sat((t-.67)/.34)
        path=.043+.112*sat((t-.19)/.49)+.024*np.sin(t*5)
        near=sat((u-path+.012*np.sin(xx/73)+.02)/.045)[...,None]
        forest=sat((line-u+.018+.003*np.sin(xx/17))/.031)[...,None]
        return leaves*forest+(1-forest)*(bank*(1-near)+gravel*near)
    ext=extend(y,x)
    # Local propagation covers thin gaps. Larger unobserved areas use texture patches.
    support=c.GaussianBlur((weight>.65).astype('f'),(0,0),9)
    mix=sat((support-.03)/.84)
    mix*=sat(np.minimum.reduce([x+.289,2.15-x,y+.204,.29-y])/.038)
    rgb=rgb*mix[...,None]+ext*(1-mix[...,None])
    # The two distant moving racers still appear in the per-frame layer.
    # Avoid baking a second copy of either into the stationary environment.
    holes=np.zeros(valid.shape,'u1')
    for cx,cy,rx,ry in [(44,85,10,8),(352,96,9,11),(884,88,19,11)]:
        c.ellipse(holes,(round(cx*2.5),round(cy*2.5)),(round(rx*2.5),round(ry*2.5)),0,0,360,1,-1)
    rgb=c.inpaint(rgb.clip(0,255).astype('u1'),holes,5,c.INPAINT_TELEA).astype('f')
    # Curved background with broad estimated depth trends and modest relief.
    cap=np.max(floor,axis=0)
    good=cap>0
    cap=np.interp(np.arange(len(cap)),np.flatnonzero(good),cap[good])
    cap=smooth(cap,62)[None,:].astype('f')
    base=cap+2+cap*.52*sat((.115-y)/.18)
    near=c.GaussianBlur(rad,(0,0),19)
    relief=c.GaussianBlur(rad,(0,0),6)-near
    z=base+mix*(np.clip(near-base,-2.,4.)*.39+np.clip(relief,-1,1)*.14)
    z=c.GaussianBlur(np.maximum(z,floor+1.15),(0,0),22)
    z=c.GaussianBlur(np.maximum(z,floor+.52),(0,0),9)
    # A camera orbit about the distant take-off must stay inside the track
    # even when it passes the azimuth of the close-up landing.
    clearance=27.8-12*sat((x-1.22)/.98)+8*sat((.095-y)/.155)
    z=clearance+np.logaddexp(0,(z-clearance)*.52)/.52+.18*mix*np.clip(relief,-1,1)
    z=c.GaussianBlur(z,(0,0),5)
    np.save(root/'radius.npy',z)
    c.imwrite(str(root/'extended.jpg'),c.resize(rgb,(1108,224)).clip(0,255).astype('u1'))
    layers=[]
    def layer(u,t,r,col,size):
        p=np.stack([np.sin(t)*np.cos(u),np.sin(u),np.cos(t)*np.cos(u)],-1)
        layers.append(((p*r[...,None]).reshape(-1,3),col.reshape(-1,3),size.ravel()))
    # Add a continuous coarse layer behind the detailed surface, including both poles.
    u,t=np.mgrid[-1.574:1.575:.012,-np.pi:np.pi:.012].astype('f')
    ext=extend(u,t)
    def sample(a,u,t):
        return c.remap(a,(t+.29)*1130,(u+.205)*1130,c.INTER_LINEAR,borderMode=c.BORDER_REPLICATE)
    coarse=sample(c.GaussianBlur(rgb,(0,0),4),u,t)
    s=sat(np.minimum.reduce([t+.29,2.15-t,u+.205,.29-u])/.026)[...,None]
    layer(u,t,np.full_like(t,96.),s*coarse+(1-s)*ext,np.full_like(t,1.14))
    # Spread out samples in the margins and use the same depth surface through the join.
    u,t=np.mgrid[-.49:.59:.0045,-1.08:3.08:.0045].astype('f')
    ok=(u<-.197)|(u>.278)|(t<-.281)|(t>2.143)
    
    z0=sample(z,u,t)
    edge=sat(np.maximum.reduce([-.29-t,t-2.155,-.205-u,u-.29])/.44)
    r=z0*(1-edge)+edge*31
    layer(u[ok],t[ok],r[ok],extend(u,t)[ok],r[ok]*.0049)
    gy,gx=np.gradient(z)
    # Bound the projected distance between neighbours when viewed obliquely.
    size=z*.85/1130+np.minimum(z*.002,np.hypot(gx,gy)*.24)
    layer(y,x,z,rgb,size)
    vals=tuple(np.concatenate(a) for a in zip(*layers))
    print(len(vals[0]),z.min(),z.max())
    (root/'world.gz').write_bytes(encode(*vals))
if __name__=='__main__':build()

