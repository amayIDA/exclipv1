import React from "react";
import {createRoot} from "react-dom/client";
import MemoryViewer from "./src/MemoryViewer";
import {frameCache,readNativeFrame} from "./src/codec";
const el=id=>document.getElementById(id);
const clip=window.manualScene, pending=new Map(), time={current:0};
const frames=clip.native.frames;
const play=el("play"), scrub=el("scrub"), audio=el("audio");
let playing=false;
function fail(e){el('status').textContent=e.message||String(e)}
window.addEventListener('error',e=>fail(e.error||e.message));
window.manualChunk=(id,str)=>{
  const b=Uint8Array.fromBase64?Uint8Array.fromBase64(str):Uint8Array.from(atob(str),c=>c.charCodeAt(0));
  pending.get(id)?.resolve(b);
};
function chunk(id,count){
  const key=String(id);if(pending.has(key))return pending.get(key).promise;
  const promise=new Promise((resolve,reject)=>{
    const tag=document.createElement("script");
    pending.set(key,{resolve});
    tag.src="manual-data/"+key+".js";
    tag.onload=()=>{tag.remove();pending.delete(key)};
    tag.onerror=()=>{tag.remove();pending.delete(key);reject(Error("Missing scene file "+key))};
    document.head.append(tag);
  }).then(b=>readNativeFrame(b,count,8));pending.get(key).promise=promise;return promise;
}
clip.loadEnvironment=()=>chunk("world",clip.native.layers.count);
const read=frameCache(i=>chunk(i,frames[i].count),17);
clip.loadNativeFrame=read;
function modeLabel(){return window.originalCamera?"Original camera":window.rideKey?"Alongside":"Manual camera"}
function refreshLabel(){
  const status=el("status");
  status.textContent=status.textContent.replace(/^(Manual camera|Alongside|Original camera)/,modeLabel());
}
function release(){window.rideKey=false;refreshLabel()}
function cameraMode(original){
  window.originalCamera=original;
  release();
  el("manual").setAttribute("aria-pressed",String(!original));
  el("original").setAttribute("aria-pressed",String(original));
}
el("manual").onclick=()=>cameraMode(false);
el("original").onclick=()=>cameraMode(true);
el('wide').onclick=()=>{cameraMode(false);window.wideAt?.(+scrub.value)};
window.addEventListener("keyup",e=>{if(e.code==="KeyF")release()});
window.addEventListener("blur",release);
window.addEventListener("keydown",e=>{
  if(e.code==="KeyF"&&!e.repeat&&!e.ctrlKey&&!e.altKey&&!e.metaKey){
    if(window.originalCamera)return;
    window.rideKey=true;refreshLabel();window.focusAt?.(+scrub.value);
  }
});

const photos=new Map();
function sourceImage(i){
  if(!photos.has(i)){
    const img=new Image();
    img.src="source/"+i+".jpg";
    photos.set(i,img.decode().then(()=>img).catch(()=>null));
    if(photos.size>12)photos.delete(photos.keys().next().value);
  }
  return photos.get(i);
}
const ctx=el('photo').getContext('2d');
window.photoFor=sourceImage;
window.presentSource=(i,img)=>{
  ctx.clearRect(0,0,720,540);
  if(img)ctx.drawImage(img,0,0);
  else {ctx.fillStyle="white";ctx.fillText("Source frame unavailable",20,60)}
  el('status').textContent=modeLabel()+"  ·  frame "+(i+1)+"/"+frames.length;
};
el('compare').onclick=()=>{
  const single=el('views').classList.toggle('single');
  el('compare').setAttribute('aria-pressed',String(!single));
};
cameraMode(true);
function seek(i){
  if(i>=0&&i<frames.length)sourceImage(i);

  i=Math.max(0,Math.min(frames.length-1,i));
  time.current=frames[i].timestamp;
  scrub.value=i;
  el("count").textContent=(i/30).toFixed(2)+" / 48.67 s";
  el("count").title="Frame "+(i+1)+" of "+frames.length;
}
function pause(){release();playing=false;audio.pause();play.textContent="Play"}
function tick(){
  if(!playing)return;
  seek(Math.floor(audio.currentTime*30));
  requestAnimationFrame(tick);
}
async function toggle(){
  if(playing)return pause();
  if(+scrub.value===frames.length-1)seek(0);
  audio.currentTime=time.current;
  try{await audio.play();playing=true;play.textContent="Pause";tick()}catch(e){fail(e)}
}
play.onclick=toggle;
audio.onended=()=>{pause();seek(frames.length-1)};
scrub.oninput=()=>{pause();seek(+scrub.value)};
el('focus').onclick=()=>{cameraMode(false);window.focusAt?.(+scrub.value)};
el('reset').onclick=()=>{pause();seek(0);window.focusAt?.(0)};
window.addEventListener('keydown',e=>{
  if(e.target.tagName==='BUTTON'||e.target.tagName==='INPUT')return;
  if(e.code==='Space'&&!e.repeat){e.preventDefault();toggle()}
  if(e.key==='ArrowRight'||e.key==='ArrowLeft'){pause();seek(+scrub.value+(e.key==='ArrowLeft'?-1:1))}
});
window.addEventListener("blur",pause);
seek((Number(new URLSearchParams(location.hash.slice(1)).get("frame"))||1)-1);
createRoot(el("stage")).render(<MemoryViewer clip={clip} time={time} quality="Maximum" reset={0} view="normal" onStats={msg=>{if(msg.includes('Could not'))el('status').textContent=msg}}/>);