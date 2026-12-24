from ride_compare import *
world=unpack(folder/'world.gz')
for i in [835,834,836,0,485,1240,910]:
    a=render(world,folder,i);b=render(world,root/'feather',i);f=frame(i)
    mask=np.logical_or.reduce(masks(i)).astype('u1')
    ring=c.morphologyEx(mask,c.MORPH_GRADIENT,np.ones((9,9),'u1'))>0
    print(i,*[round(c.absdiff(f,v)[ring].mean(),2) for v in [a,b]])
    c.imwrite('temp/edge%d.jpg'%i,b,[1,97])
