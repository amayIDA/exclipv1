import {test,expect} from '@playwright/test';
import {utils} from '@sparkjsdev/spark';
import {zipSync,gzipSync,strToU8} from 'fflate';

test('six camera presets orbit a shared target and recorded camera follows its poses',async({page})=>{
 const packed=new Uint32Array(4);utils.setPackedSplat(packed,0,0,0,2,.1,.2,.1,0,0,0,1,.9,1,.4,0);
 const ids=['original','reverse','left','right','elevated','reverse-diagonal'];
 const positions=[[0,0,0],[0,0,-4],[-2,0,-2],[2,0,-2],[-1,2,-1],[1,1,-3]];
 const frames=[0,1].map(i=>({timestamp:i,file:`native/${String(i).padStart(6,'0')}.packed.gz`,count:1}));
 const scene={version:3,name:'Shared camera rig test',duration:2,provenance:'Synthetic rig fixture',gaussians:[[0,0,-2,.1,.1,.1,1,.4,0,.9,0,.5]],tracks:[],
  camera_views:ids.map((id,i)=>({id,label:id,position:positions[i],target:[0,0,-2],observed:i===0})),
  native:{frames,fov:55,capture_poses:[{timestamp:0,position:[0,0,0],quaternion:[0,0,0,1]},{timestamp:1,position:[.1,0,0],quaternion:[0,0,0,1]}]}};
 const archive=zipSync({'scene.json':strToU8(JSON.stringify(scene)),...Object.fromEntries(frames.map(f=>[f.file,gzipSync(new Uint8Array(packed.buffer))]))});
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/');await page.locator('input[accept*=".exclip"]').setInputFiles({name:'rig.exclip',mimeType:'application/zip',buffer:Buffer.from(archive)});
 await expect(page.locator('canvas')).toHaveAttribute('data-frame','0');
 for(let i=0;i<ids.length;i++){
  await page.getByLabel('Camera view',{exact:true}).selectOption(ids[i]);
  await expect(page.locator('canvas')).toHaveAttribute('data-view',ids[i]);
  const position=JSON.parse((await page.locator('canvas').getAttribute('data-camera'))!);
  expect(position.every((v:number,j:number)=>Math.abs(v-positions[i][j])<1e-6)).toBeTruthy();
 }
 await page.getByLabel('Camera view',{exact:true}).selectOption('original');
 await page.getByLabel('Seek',{exact:true}).fill('1');
 await expect(page.locator('canvas')).toHaveAttribute('data-frame','1');
 expect(JSON.parse((await page.locator('canvas').getAttribute('data-camera'))!)[0]).toBeCloseTo(.1);
 await page.evaluate(()=>(document.activeElement as HTMLElement).blur());
 await page.keyboard.press('w');await expect(page.locator('canvas')).toHaveAttribute('data-view','free');
 expect(errors).toEqual([]);
});
