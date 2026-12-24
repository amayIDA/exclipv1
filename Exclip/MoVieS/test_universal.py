"""CPU-only regression tests with synthetic observations and no GPU checkpoints."""
import gzip
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path
from types import SimpleNamespace
import numpy as np
from universal_scene import AdaptiveShot,component_depth,camera_motion
from universal_pose import tracks

class UniversalTests(unittest.TestCase):
    def setUp(self):
        def fill(image,holes,report):
            return image.copy()
        for module in ('high_quality','universal_scene'):
            mock=patch(module+'.complete_colors',fill)
            mock.start()
            self.addCleanup(mock.stop)
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.rgb=np.random.default_rng(42).integers(0,255,(144,88,3),dtype='uint8')
        self.job=SimpleNamespace(w=88,h=144,cache=self.root,rgb=lambda _:self.rgb,
                                 mask=lambda _:np.zeros((144,88),'uint8'))
        np.savez(self.root/'camera.npz',P=np.tile(np.eye(4),(5,1,1)),F=110.)
        for i in range(5):
            np.save(self.root/f'hq{i}.npy',np.ones((144,88),'f'))
    def check_frame(self,s,i):
        blob,row,pose=s.render(i)
        self.assertEqual(len(gzip.decompress(blob)),32*row['count'])
        self.assertTrue(0<row['count']<=2000000)
        self.assertTrue(np.all(np.isfinite(pose['position'])))
        self.assertEqual(len(gzip.decompress(s.world)),32*s.report['worldSamples'])
    def test_static_portrait_and_single_frame(self):
        for lo,hi in [(0,4),(4,5)]:
            s=AdaptiveShot(self.job,lo,hi)
            self.assertTrue(s.fixed)
            self.assertEqual(s.report['poseFrames'],0)
            self.check_frame(s,lo)
    def test_fully_masked_moving_view(self):
        self.job.mask=lambda _:np.full((144,88),8,'uint8')
        mats=np.tile(np.eye(4),(5,1,1));mats[:,0,3]=np.arange(5)*.15
        np.savez(self.root/'camera.npz',P=mats,F=110.)
        s=AdaptiveShot(self.job,0,5)
        self.assertFalse(s.fixed)
        self.assertTrue(s.report['noBackground'])
        self.check_frame(s,3)
    def test_depth_outliers_stay_local(self):
        m=np.zeros((60,80),'uint8');z=np.full(m.shape,3.,'f')
        m[8:40,4:24]=1;m[8:40,40:60]=1
        z[9:39,5:23]=.5;z[9:39,41:59]=1.75
        d=component_depth(z,m)
        self.assertLess(d[8,4],.55)
        self.assertGreater(d[8,40],1.7)
        self.assertEqual(d[0,0],3)
    def test_two_people_and_cut_boundaries(self):
        for i in range(5):
            p=np.zeros((2,17,3),'f')
            p[:,:,2]=5;p[:,:,1]=np.arange(17)*4+15
            p[0,:,0]=14+i;p[1,:,0]=65-i
            p[:,9,0]+=i%2*5
            np.save(self.root/f'keypoints1-{i}.npy',p[::-1] if i%2 else p)
        s=SimpleNamespace(j=self.job,lo=0,hi=5,w=88,h=144,unit=5,F=110)
        s.rays=lambda x,y:AdaptiveShot.rays(s,x,y)
        fitted=tracks(s)
        self.assertTrue(all(len(fitted[i])==2 for i in range(5)))
        self.assertTrue(all(fitted[i][0][0][7,0]<0 for i in range(5)))
        s.lo=3
        self.assertFalse(tracks(s))
if __name__=='__main__':unittest.main()
