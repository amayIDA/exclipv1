// Measure actual rendered alpha from the six orbit cameras, at three times.
import {chromium} from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
const id=process.argv[2];if(!/^[a-f0-9]{32}$/.test(id||''))throw Error('Pass a shared-scene job ID');
const job=path.resolve('../../data',id),scene=JSON.parse(await fs.readFile(path.join(job,'scene.json'),'utf8'));
if(!scene.shared_scene||!scene.camera_views)throw Error('Shared scene with camera rig required');
const out=path.join(job,'shared','diagnostics');await fs.mkdir(out,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true});const results=[];
try{
 const page=await browser.newPage({viewport:{width:1600,height:1100},deviceScaleFactor:1});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(`http://127.0.0.1:8000/?job=${id}&diagnostic=alpha`);
 await page.addStyleTag({content:'.overlay,.canvas>button{display:none!important}'});
 await page.getByLabel('Camera view',{exact:true}).waitFor();
 await page.locator('.viewport').evaluate(el=>{el.style.width='466px';el.style.height='834px';});
 const timeline=scene.native.frames;
 for(const index of [0,Math.floor(timeline.length/2),timeline.length-1]){
  await page.getByLabel('Seek',{exact:true}).fill(String(timeline[index].timestamp));
  for(const view of scene.camera_views){
   await page.getByLabel('Camera view',{exact:true}).selectOption(view.id);
   await page.waitForFunction(({index,id})=>{const c=document.querySelector('canvas');return c?.dataset.frame===String(index)&&c.dataset.view===id;},{index,id:view.id});
   // Read accumulated alpha, never count black RGB as a hole.
   const measurement=await page.locator('canvas').evaluate((el)=>{
    const c=document.createElement('canvas');c.width=el.width;c.height=el.height;
    const ctx=c.getContext('2d');ctx.drawImage(el,0,0);const data=ctx.getImageData(0,0,c.width,c.height).data;
    let covered=0,mean=0;for(let i=3;i<data.length;i+=4){covered+=Number(data[i]>=128);mean+=data[i]/255;}
    return {alpha_coverage:covered/(data.length/4),mean_alpha:mean/(data.length/4),width:c.width,height:c.height,camera:JSON.parse(el.dataset.camera)};
   });
   const file=`${String(index).padStart(3,'0')}-${view.id}.png`;
   await page.locator('canvas').screenshot({path:path.join(out,file)});
   results.push({frame:index,timestamp:timeline[index].timestamp,view:view.id,file,...measurement});
   console.log(index,view.id,(measurement.alpha_coverage*100).toFixed(1)+'%');
  }
 }
 if(errors.length)throw Error(errors.join('\n'));
 const reportPath=path.join(job,'shared','report.json'),report=JSON.parse(await fs.readFile(reportPath,'utf8'));
 report.gpu_diagnostics=results;
 // Alpha only establishes rendered occupancy. A reverse view of front surfaces
 // is not evidence of reconstructed backs, even if all pixels are opaque.
 report.quality_gate='FAILED: unseen side/reverse surfaces absent; not suitable for full 360 experience';
 report.verified_360=false;
 await fs.writeFile(reportPath,JSON.stringify(report,null,2));
 await fs.writeFile(path.join(out,'coverage.json'),JSON.stringify(results,null,2));
 console.log('Wrote',reportPath);
}finally{await browser.close();}
