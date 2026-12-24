from ride_fuse import *
# Hold the camera-relative framing while anchoring the rider to the lane.
lane=np.load(root/'lane.npz')['mid']
zpath=sol['T'][:,2]
axis=smooth(np.interp((start-zpath)*G,np.arange(len(lane)),lane),5)
shift=axis+.032
T[:,0]+=shift
adjusted=root/'aligned'
adjusted.mkdir(exist_ok=True)
def bike():
    # Small tubular proxy beneath the visible saddle, sampled in road coordinates.
    parts=[]
    def line(a,b,r,col):
        t=np.linspace(a,b,max(2,int(np.linalg.norm(np.subtract(a,b))/(r*1.15))))
        parts.append(np.column_stack([t,np.full(len(t),r),np.tile(col,(len(t),1))]))
    dark=[42,38,40];ivory=[148,186,208];metal=[115,121,124]
    for z in (-.28,.34):
        p=np.linspace(0,2*np.pi,156)
        y=.785+.194*np.sin(p);v=z+.194*np.cos(p)
        for r,rad,col in [(.194,.010,dark),(.178,.004,metal)]:
            pts=np.stack([p*0,.785+r*np.sin(p),z+r*np.cos(p)],1)
            parts.append(np.column_stack([pts,np.full(len(p),rad),np.tile(col,(len(p),1))]))
        for a in p[::10]:line([0,.785,z],[0,.785+.179*np.sin(a),z+.179*np.cos(a)],.002,metal)
    h=[0,.785,.34];fork=[0,.545,-.19];seat=[0,.535,.104];pedal=[0,.78,.03]
    for a,b in [(h,seat),(h,pedal),(seat,pedal),(fork,pedal),(fork,[0,.785,-.28]),(seat,[0,.68,-.14])]:
        line(a,b,.012,ivory)
    line([0,.68,-.14],fork,.013,ivory)
    line([0,.53,-.185],[0,.464,-.185],.009,metal)
    line([-.145,.464,-.185],[.145,.464,-.185],.008,dark)
    for sign in (-1,1):
        line([.1*sign,.464,-.185],[.165*sign,.464,-.185],.011,dark)
        line([.03*sign,.785,.34],[.067*sign,.54,.34],.005,dark)
        line([.067*sign,.54,.17],[.067*sign,.54,.435],.007,dark)
        for j in range(5):
            line([.067*sign,.54,.2+.053*j],[.095*sign,.407,.2+.053*j],.003,dark)
        for y in (.54,.475,.407):
            line([.088*sign,y,.191],[.088*sign,y,.43],.004,dark)
    for y in (.54,.475,.407):line([-.09,y,.43],[.09,y,.43],.004,dark)
    line([0,.514,.05],[0,.514,.163],.028,dark)
    return np.concatenate(parts).astype('f')
geometry=bike()
def align(i):
    file=adjusted/f'{i:04}.gz'
    raw=bytearray(gzip.decompress((dst/file.name).read_bytes()))
    n=len(raw)//32
    a=np.frombuffer(raw,'<f4',n*4).reshape(-1,4)
    a[:,0]=np.rint((a[:,0]+shift[i])*4096)/4096
    p=geometry[:,:3]+np.array([axis[i],0,zpath[i]],'f')
    extra=gzip.decompress(encode(p,geometry[:,4:],geometry[:,3]))
    k=len(extra)//2
    d=raw[:n*16]+extra[:k]+raw[n*16:]+extra[k:]
    file.write_bytes(gzip.compress(d,compresslevel=2,mtime=0))
if __name__=='__main__':
 with ThreadPoolExecutor(7) as pool:
    for i,_ in enumerate(pool.map(align,range(N))):
        if i%250==0:print(i)

