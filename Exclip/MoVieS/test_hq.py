from video_scene import *
j=Job('temp/Motocross-1080p.mov');j.extract()
c.setNumThreads(1)
s=Shot(j,0,j.n)
print('render start')
for i in [0,12,48,59]:
 b,n,p=s.render(i)
 print(i,n)
