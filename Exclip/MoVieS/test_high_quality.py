import unittest
import numpy as np
from high_quality import pack_rotation, surface_axes, behind_surface, separate_foreground, nearest_layer

class SurfaceQualityTests(unittest.TestCase):
    def test_motion_stops_at_static_gap(self):
        labels=np.zeros((200,200),'uint8')
        labels[15:185,10:95]=1
        labels[15:185,95:180]=8
        z=np.ones_like(labels,'f')
        z[labels==1]=.35
        near=labels>0
        near[:,100:104]=False
        d,groups=separate_foreground(z,labels,near,np.ones_like(z),near.astype('uint8')*20)
        self.assertEqual(groups[75,99],1)
        self.assertLess(d[75,99],.42)
        self.assertEqual(groups[75,105],8)

    def test_completion_preserves_observations(self):
        from high_quality import complete_colors
        image=np.random.default_rng(17).integers(0,256,(32,32,3),dtype='uint8')
        missing=np.zeros((32,32),bool)
        missing[10:20,10:20]=True
        result=complete_colors(image,missing,{})
        np.testing.assert_array_equal(result[~missing],image[~missing])

    def test_axis_packing(self):
        directions=np.array([[1.,0.,0.],[-1.,0.,0.],[0.,1.,0.],[0.,0.,1.],[0.,-1.,0.]])
        r=pack_rotation(directions)
        self.assertEqual(r[0],r[1])
        self.assertEqual(int(r[0]>>20),0)
        np.testing.assert_allclose((r[2:]>>20).astype(int),2048,atol=1)
        self.assertEqual(int(r[3]&1023),512)
        self.assertEqual(int((r[3]>>10)&1023),0)

    def test_flat_and_sloped_surfaces(self):
        y,x=np.mgrid[0:40,0:60].astype('f')
        xyz=np.stack((x*.01,y*.01,np.ones_like(x)*4),2)
        sigma=np.full_like(x,.01)
        scale,_=surface_axes(xyz,sigma)
        np.testing.assert_allclose(scale,1)
        xyz[:,:,2]+=x*.024
        scale,_=surface_axes(xyz,sigma)
        self.assertGreater(np.median(scale),1.5)
        self.assertLessEqual(scale.max(),5.2)

    def test_estimated_layer_budget(self):
        d=np.full((100,120),4.,'f');d[22:80,30:58]=2
        rgb=np.full((100,120,3),64,'uint8')
        def rays(x,y):return np.stack([x/100,y/100,np.ones_like(y)],1)
        p,col,s=behind_surface(rgb,d,rays,100,900)
        self.assertLessEqual(len(s),900)
        self.assertTrue(np.isfinite(p).all() and np.isfinite(col).all())
        self.assertTrue((s>0).all())

    def test_person_and_vehicle_touching(self):
        z=np.full((100,100),1.,'f');z[12:94,12:48]=.37
        labels=np.zeros_like(z,'uint8');labels[10:96,10:50]=1;labels[10:96,50:95]=8
        d,_=separate_foreground(z,labels,labels>0,None,None)
        self.assertLess(d[42,49],.43)
        self.assertGreater(d[42,50],.95)
        depth=nearest_layer(np.array([[0.,0,3],[0,0,2],[0,0,-1]]),np.eye(3),np.zeros(3),100,100,80)
        self.assertAlmostEqual(depth[50,50],2.0)

if __name__=='__main__':unittest.main()
