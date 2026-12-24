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
  const key=String(id);
  return new Promise((resolve,reject)=>{
    const tag=document.createElement("script");
    pending.set(key,{resolve});
    tag.src="manual-data/"+key+".js";
    tag.onload=()=>{tag.remove();pending.delete(key)};
    tag.onerror=()=>{tag.remove();pending.delete(key);reject(Error("Missing scene file "+key))};
    document.head.append(tag);
  }).then(b=>readNativeFrame(b,count,8));
}
clip.loadEnvironment=()=>chunk("world",clip.native.layers.count);
clip.loadNativeFrame=frameCache(i=>chunk(i,frames[i].count),16);
function seek(i){
  i=Math.max(0,Math.min(frames.length-1,i));
  time.current=frames[i].timestamp;
  scrub.value=i;
  el("count").textContent=(i+1)+" / "+frames.length;
}
function pause(){playing=false;audio.pause();play.textContent="Play"}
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
el('focus').onclick=()=>window.focusAt?.(+scrub.value);
el('reset').onclick=()=>{pause();seek(0);window.focusAt?.(0)};
window.addEventListener('keydown',e=>{
  if(e.target.tagName==='BUTTON'||e.target.tagName==='INPUT')return;
  if(e.code==='Space'&&!e.repeat){e.preventDefault();toggle()}
  if(e.key==='ArrowRight'||e.key==='ArrowLeft'){pause();seek(+scrub.value+(e.key==='ArrowLeft'?-1:1))}
});
window.addEventListener("blur",pause);
seek(0);
createRoot(el("stage")).render(<MemoryViewer clip={clip} time={time} quality="Maximum" reset={0} view="normal" onStats={msg=>{el('status').textContent=msg.includes('Could not')?msg:"Manual camera"}}/>);
