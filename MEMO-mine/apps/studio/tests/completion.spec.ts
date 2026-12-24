import {test,expect} from '@playwright/test';
import {utils} from '@sparkjsdev/spark';
import {gzipSync,zipSync,strToU8} from 'fflate';

test('AI completion can be toggled and cannot overwrite the recorded frustum',async({page})=>{
 function packed(points:number[][]){const data=new Uint32Array(points.length*4);for(let i=0;i<points.length;i++){const p=points[i];utils.setPackedSplat(data,i,p[0],0,p[1],.1,.1,.1,0,0,0,1,.95,p[2],p[3],p[4]);}return gzipSync(new Uint8Array(data.buffer));}
 const scene={version:3,name:'Protected completion test',duration:1,provenance:'Low-confidence completion fixture',gaussians:[[0,0,-2,.1,.1,.1,1,0,0,.9,0,.5]],tracks:[],source_timing:{nominal_fps:29.97002997,average_fps:30.043966,time_base:'1/600'},native:{fov:55,frames:[{timestamp:0,file:'native/000000.packed.gz',count:1}],completion:{file:'completion/background.packed.gz',count:2,confidence:'low',tan_x:.35,tan_y:.63,poses:[{timestamp:0,transform:[0,0,0,0,0,0,1]}]}}};
 const zip=zipSync({'scene.json':strToU8(JSON.stringify(scene)),'native/000000.packed.gz':packed([[0,2,1,0,0]]),'completion/background.packed.gz':packed([[0,1.5,0,0,1],[1.4,2,0,1,0]])});
 await page.goto('/?diagnostic=alpha');await page.locator('input[accept*=".exclip"]').setInputFiles({name:'completed.exclip',mimeType:'application/zip',buffer:Buffer.from(zip)});
 await expect(page.locator('canvas')).toHaveAttribute('data-ai','true');
 const pixel=()=>page.locator('canvas').evaluate((el:HTMLCanvasElement)=>{const c=document.createElement('canvas');c.width=el.width;c.height=el.height;const ctx=c.getContext('2d')!;ctx.drawImage(el,0,0);return Array.from(ctx.getImageData(c.width/2,c.height/2,1,1).data);});
 const withAI=await pixel();expect(withAI[0]).toBeGreaterThan(200);expect(withAI[2]).toBeLessThan(5);
 const a=await page.locator('canvas').screenshot();await page.getByLabel('Show AI-generated completion').uncheck();
 await expect(page.locator('canvas')).toHaveAttribute('data-ai','false');
 const without=await pixel();expect(withAI).toEqual(without);
 const b=await page.locator('canvas').screenshot();expect(a.equals(b)).toBeFalsy();
 await expect(page.getByText(/29.97 FPS nominal/)).toBeVisible();
});
