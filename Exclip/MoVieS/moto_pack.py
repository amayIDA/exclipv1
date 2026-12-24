from moto_scene import *
radius=np.load(root/'radius.npy')
def generate(i):
    im=frame(i);m=mask(i)
    d=c.resize(dep[i],(W,H),interpolation=c.INTER_CUBIC)
    base=D[i];parts=[];n=0
    def add(x,y,z,color,r):
        nonlocal n
        z=np.broadcast_to(z,x.shape).astype('f')
        parts.append(((ray(x,y)*z[:,None])@R[i].T+T[i],color,z*r/F))
        n+=len(x)
    for j in (1,2):
        hit=(m==j).astype('u1')
        dist=c.distanceTransform(hit,c.DIST_L2,5)
        y,x=np.nonzero(hit)
        # Confidence-limited MoVieS relief with separate scales for leathers and metal.
        dz=np.clip(d[y,x]-np.median(d[y,x]),-.16,.16)
        depth=base+np.tanh(dz*9)*(.24 if j==1 else .4)
        width=.19 if j==1 else .13
        thick=width*np.sqrt(np.clip(dist[y,x]*base/(F*width),0,1))
        z=(depth-thick*.53).astype('f')
        rgb=im[y,x]
        add(x,y,z,rgb,.66+.095*np.minimum(dist[y,x]/5,1))
        back=(x%2==0)&(y%2==0)&(dist[y,x]>3)
        add(x[back],y[back],z[back]+thick[back]*1.3,rgb[back],1.29)
        side=(dist[y,x]>2)&(dist[y,x]<=3.12)
        for fraction in np.linspace(.09,1.23,9):
            add(x[side],y[side],z[side]+fraction*thick[side],rgb[side],.85)
    fg=(m>0).astype('u1')
    subject=n
    y,x=np.nonzero(c.dilate(fg,np.ones((13,13),'u1'))-fg)
    add(x,y,base+.72,im[y,x],.8)
    edgeEnd=n
    # Background samples are behind the observed silhouette even on jump frames.
    y,x=np.mgrid[1:H:3,1:W:3];ok=c.dilate(fg,np.ones((3,3),'u1'))[y,x]==0
    y=y[ok];x=x[ok]
    rgb=c.resize(im,(640,360),interpolation=c.INTER_AREA).astype('f')
    rgb+=.53*(rgb-c.GaussianBlur(rgb,(0,0),.9))
    # Project local detail onto the shared relief. Keep it just in front so
    # off-axis motion doesn't slide a flat rectangle across the trees.
    q=ray(x,y)@R[i].T
    u=(np.arctan2(q[:,0],q[:,2])+.29)*1130
    v=(np.arctan2(q[:,1],np.hypot(q[:,0],q[:,2]))+.205)*1130
    from scipy.ndimage import map_coordinates
    z=map_coordinates(radius,[v,u],order=1,mode='nearest')*.976/np.linalg.norm(q,axis=1)
    z=np.maximum(z,base+.65)
    add(x,y,z,rgb[ok],2.31)
    p,col,s=tuple(np.concatenate(a) for a in zip(*parts))
    blob=encode(p,col,s)
    (root/f'{i}.gz').write_bytes(blob)
    shutil.copyfile(root/f'{i:05}.jpg',out/'source'/f'{i}.jpg')
    return dict(timestamp=i/30,file=f'native/{i:06d}.packed.gz',count=n,subjectCount=subject,edgeEnd=edgeEnd)
def pack(frames):
    world=(root/'world.gz').read_bytes()
    flip=np.diag([1,-1,-1]);poses=[]
    for i in range(N):
        x,y,w,h=boxes[i]
        target=R[i]@np.array([(x+w*.5-W*.5)/F,(y+h*.65-H*.5)/F,1])*D[i]+T[i]
        poses.append(dict(timestamp=i/30,position=(flip@T[i]).tolist(),quaternion=Rot.from_matrix(flip@R[i]@flip).as_quat().tolist(),distance=float(D[i]),target=(flip@target).tolist()))
    scene=dict(version=3,name='Motocross bumps • DAVIS • 1080p',duration=N/30,tracks=[],
      source_timing=dict(nominal_fps=30,average_fps=30,time_base='1/30'),
      provenance='DAVIS 2017 motocross-bumps. MoVieS depth and reference poses with estimated camera extension, depth shells and view-dependent color detail. 30 fps playback.',
      native=dict(frames=frames,fov=float(np.degrees(2*np.arctan(H*.5/F))),aspect=W/H,splat_format='extended',layers=dict(kind='world',environment='environment/static.packed.gz',count=int.from_bytes(world[-4:],'little')//32)))
    a=gzip.decompress((root/'12.gz').read_bytes())
    n=len(a)//32
    pos=np.frombuffer(a,'<f4',4*n).reshape(n,4)[::410,:3]
    co=np.frombuffer(a,'<f2',8*n,16*n).reshape(n,8)[::410,:3].astype(float)
    scene['gaussians']=[[*map(float,flip@p),.02,.02,.02,*c.tolist(),1,0,1] for p,c in zip(pos,co)]
    (data/'scene.js').write_text('window.manualScene='+json.dumps(scene)+';window.bookmarks='+json.dumps(poses)+';',encoding='utf8')
    scene['native']['capture_poses']=poses
    with ZipFile(out/'Motocross.exclip','w') as archive:
        def chunk(name,key,b):
            archive.writestr(key,b)
            (data/f'{name}.js').write_bytes(b'window.manualChunk("'+str(name).encode()+b'","'+base64.b64encode(b)+b'");')
        chunk('world',scene['native']['layers']['environment'],world)
        for i,row in enumerate(frames):chunk(i,row['file'],(root/f'{i}.gz').read_bytes())
        archive.writestr('scene.json',json.dumps(scene,allow_nan=False))
    print(scene['native']['layers'],max(f['count'] for f in frames))
if __name__=='__main__':
    with ThreadPoolExecutor(4) as pool:frames=list(pool.map(generate,range(N)))
    (root/'frames.json').write_text(json.dumps(frames));pack(frames)
