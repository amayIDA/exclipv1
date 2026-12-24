from compact_exclip import *
for f in Path('out').glob('Ultra-EXCLIP-*/Part-001/*.exclip'):
 z=ZipFile(f); s=json.loads(z.read('scene.json')); row=s['native']['frames'][5]; g,c=records(z,row)
 def sz(a):return len(gzip.compress(a.copy().view('B').T.tobytes(),4))
 u=c.copy().view('<u2').astype('i')
 def diff(a):return np.diff(a,axis=0,prepend=np.zeros_like(a[:1]))
 def zz(a):return ((a<<1)^(a>>31)).astype('H')
 v=u.copy();v[:,[0,2]]-=v[:,1:2]
 print(f.stem,sz(c),sz(zz(v)),sz(zz(diff(v))),sz(zz(diff(u))))
 a=np.rint(g[:,:12].view('f')*16384).astype('i')
 d=diff(a)
 print('pos',sz(diff(g[:,:12].view('I'))),sz(zz(d)))
 for L in (32,128,512):
  blocks=d[:len(d)//L*L].reshape(-1,L,3).astype(float)
  x=blocks[:,:,2:];y=blocks[:,:,:2]
  slope=np.clip(np.rint(((x-x.mean(1,keepdims=True))*y).sum(1)/np.maximum(1,x.var(1)*L)*128),-127,127).astype('b')
  res=y-np.floor((x*slope[:,None,:]+64)/128)
  print(L,sz(slope)+sz(zz(res.reshape(-1,2).astype('i')))+sz(zz(d[:,2:])))
