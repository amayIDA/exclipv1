import {test,expect} from '@playwright/test';
import {zipSync,strToU8} from 'fflate';
test('independent Gaussian frames change with the audio timeline and survive local import',async({page})=>{
 const gaussian=(x:number,color:number[])=>[x,0,-2,.18,.18,.18,...color,.95,0,.5];
 const first=[gaussian(-.5,[1,0,0]),gaussian(0,[1,0,0])],second=[gaussian(.5,[0,1,0]),gaussian(1,[0,1,0])];
 const binary=(rows:number[][])=>new Uint8Array(new Float32Array(rows.flat()).buffer);
 const scene={version:2,name:'Sequence playback test',duration:2,provenance:'Two distinct reconstructed-frame fixtures',gaussians:first,tracks:[],camera:{position:[0,0,0],target:[0,0,-1]},frames:[{timestamp:0,file:'sequence/000000.f32',count:2},{timestamp:1,file:'sequence/000001.f32',count:2}]};
 const bytes=zipSync({'scene.json':strToU8(JSON.stringify(scene)),'sequence/000000.f32':binary(first),'sequence/000001.f32':binary(second)});
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/');await page.locator('input[accept*=".exclip"]').setInputFiles({name:'sequence.exclip',mimeType:'application/zip',buffer:Buffer.from(bytes)});
 await expect(page.locator('canvas')).toBeVisible();
 await expect(page.locator('canvas')).toHaveAttribute('data-frame','0');const a=await page.locator('canvas').screenshot();
 await page.getByLabel('Seek',{exact:true}).fill('1.5');await expect(page.locator('canvas')).toHaveAttribute('data-frame','1');
 const b=await page.locator('canvas').screenshot();expect(a.equals(b)).toBeFalsy();
 await page.getByLabel('Seek',{exact:true}).fill('0');await expect(page.locator('canvas')).toHaveAttribute('data-frame','0');
 await page.getByRole('button',{name:'▶',exact:true}).click();await expect(page.locator('canvas')).toHaveAttribute('data-frame','1',{timeout:5000});
 expect(errors).toEqual([]);
});
