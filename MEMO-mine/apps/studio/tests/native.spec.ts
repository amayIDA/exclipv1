import {test,expect} from '@playwright/test';
import {utils} from '@sparkjsdev/spark';
import {zipSync,gzipSync,strToU8} from 'fflate';

test('anisotropic packed sequence preserves rotations and seeks correctly',async({page})=>{
 function binary(x:number,r:number,g:number){
  const packed=new Uint32Array(8);
  for(let i=0;i<2;i++)utils.setPackedSplat(packed,i,x+i*.2,0,2,.05,.25,.05,0,0,Math.sin(Math.PI/8),Math.cos(Math.PI/8),.95,r,g,0);
  const decoded=utils.unpackSplat(packed,0);
  expect(decoded.scales.y/decoded.scales.x).toBeGreaterThan(4);
  expect(Math.abs(decoded.quaternion.z)).toBeGreaterThan(.3);
  return gzipSync(new Uint8Array(packed.buffer));
 }
 const frames=[{timestamp:0,file:'native/000000.packed.gz',count:2},{timestamp:1,file:'native/000001.packed.gz',count:2}];
 const scene={version:3,name:'Anisotropic sequence test',duration:2,provenance:'Native encoding fixture',gaussians:[[0,0,-2,.1,.1,.1,1,0,0,.9,0,.5]],tracks:[],native:{frames,fov:55}};
 const archive=zipSync({'scene.json':strToU8(JSON.stringify(scene)),[frames[0].file]:binary(-.5,1,0),[frames[1].file]:binary(.5,0,1)});
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/');await page.locator('input[accept*=".exclip"]').setInputFiles({name:'native.exclip',mimeType:'application/zip',buffer:Buffer.from(archive)});
 await expect(page.locator('canvas')).toHaveAttribute('data-frame','0',{timeout:15000});
 const a=await page.locator('canvas').screenshot({path:'../../benchmarks/native-test-first.png'});
 await page.getByLabel('Seek',{exact:true}).fill('1.5');
 await expect(page.locator('canvas')).toHaveAttribute('data-frame','1');
 const b=await page.locator('canvas').screenshot({path:'../../benchmarks/native-test-second.png'});expect(a.equals(b)).toBeFalsy();
 await page.getByLabel('Seek',{exact:true}).fill('0');await expect(page.locator('canvas')).toHaveAttribute('data-frame','0');
 expect(errors).toEqual([]);
});
