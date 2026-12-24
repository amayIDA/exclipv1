from ride_path import *
from concurrent.futures import ThreadPoolExecutor
c.setNumThreads(1)
def measure(i):
 a,b,d=labels(i)
 m=c.morphologyEx(a.astype('u1'),c.MORPH_CLOSE,np.ones((7,7),'u1'))
 dist=c.distanceTransform(m,c.DIST_L2,3)
 score=dist**3+1.e-9
 center=np.array([(score.sum(0)@np.arange(720)),(score.sum(1)@np.arange(540))])/score.sum()
 return [*center,dist.max(),*labels(i).sum((1,2))]
def main():
 with ThreadPoolExecutor(6) as pool:meas=np.array(list(pool.map(measure,range(N))))
 print(np.percentile(meas,[0,50,100],axis=0))
 print(meas[::100,:3].round(1))
 np.save(root/'measures.npy',meas)
if __name__=='__main__':main()
