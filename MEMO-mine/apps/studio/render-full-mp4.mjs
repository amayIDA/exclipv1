// Mac variant of render-preview.mjs: opens the job by id and renders at Maximum quality.
// Render actual reconstructed Gaussians through the browser, then encode with FFmpeg.
import {chromium} from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const id=process.argv[2];if(!/^[a-f0-9]{32}$/.test(id||''))throw Error('Pass job ID');
const root=path.resolve('../..'),job=path.join(root,'data',id),out=path.join(job,'full-render');
await fs.mkdir(out,{recursive:true});
const clip=JSON.parse(await fs.readFile(path.join(job,'scene.json'),'utf8'));
let j;
for(let attempt=0;attempt<120;attempt++){
 j=await(await fetch(`http://127.0.0.1:8000/api/jobs/${id}`)).json();
 if(j.status==='complete')break;
 if(j.status==='failed')throw Error(j.error);
 await new Promise(r=>setTimeout(r,1000));
}
if(j.status!=='complete')throw Error('Wait for the sequence job to complete');
if(clip.version!==2&&clip.version!==3)throw Error('Complete Gaussian sequence required');
const timeline=clip.native?.frames||clip.frames;
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
const page=await browser.newPage({viewport:{width:1800,height:1100},deviceScaleFactor:1});
await page.goto('http://127.0.0.1:8000/?job='+id+'&exact=1');
await page.addStyleTag({content:'.overlay,.canvas>button{display:none!important}'});
await page.locator('canvas').waitFor();
// Force the full 1.18M-Gaussian frames, not the lighter playback tier.
await page.locator('.viewerbar select').first().selectOption('Maximum');
await page.locator('canvas').waitFor();
const dimensions=clip.native?.completion?[1280,720]:[464,832];
await page.locator('.viewport').evaluate((el,size)=>{el.style.width=(size[0]+2)+'px';el.style.height=(size[1]+2)+'px';},dimensions);
let concat='';
for(let i=0;i<timeline.length;i++){
 await page.getByLabel('Seek',{exact:true}).fill(String(timeline[i].timestamp));
 await page.waitForFunction(i=>document.querySelector('canvas')?.dataset.frame===String(i),i);
 const file=`${String(i).padStart(6,'0')}.png`;
 await page.locator('canvas').screenshot({path:path.join(out,file)});
 const end=timeline[i+1]?.timestamp??clip.duration;
 concat+=`file '${file}'\noption framerate 1000\nduration ${(end-timeline[i].timestamp).toFixed(8)}\n`;
 if(i%30===0)console.log(`Rendered ${i+1}/${timeline.length}`);
}
concat+=`file '${String(timeline.length-1).padStart(6,'0')}.png'\noption framerate 1000\n`;
await fs.writeFile(path.join(out,'frames.txt'),concat);
const args=['-v','error','-y','-f','concat','-safe','0','-i',path.join(out,'frames.txt')];
if(clip.audio)args.push('-i',path.join(job,clip.audio));
const sourceTiming=clip.source_timing||j.manifest?.source_metadata?.streams.find(s=>s.codec_type==='video')||{};
const timeBase=sourceTiming.time_base||'1/600';const [tbNum,tbDen]=timeBase.split('/').map(Number);
const lastTicks=Math.max(1,Math.round((clip.duration-timeline[timeline.length-1].timestamp)*tbDen/tbNum));
args.push('-t',String(clip.duration),'-fps_mode','vfr','-enc_time_base:v',timeBase.replace('/',':'),'-bf','0','-c:v','libx264','-pix_fmt','yuv420p','-crf','18','-bsf:v','setts=duration='+lastTicks,'-video_track_timescale',String(tbDen));
if(clip.audio)args.push('-c:a','aac','-b:a','128k');
args.push('-movflags','+faststart',path.join(job,'gaussian-full-quality.mp4'));
const r=spawnSync('ffmpeg',args,{encoding:'utf8'});if(r.status)throw Error(r.stderr);
console.log('Created',path.join(job,'gaussian-full-quality.mp4'));
const state=JSON.parse(await fs.readFile(path.join(job,'job.json'),'utf8'));state.preview=true;
await fs.writeFile(path.join(job,'job.json'),JSON.stringify(state,null,2));
}finally{await browser.close();}
