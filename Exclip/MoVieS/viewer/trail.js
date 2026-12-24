(() => {
const el=id=>document.getElementById(id),stage=el('stage'),world=window.trailWorld;
let walk=true,prev=null,drag=null,dx=0,dy=0;
const btn=el('manual'),fly=el('fly'),original=el('original');
function mode(w){
 walk=w;prev=null;drag=null;dx=dy=0;
 btn.setAttribute('aria-pressed',String(w&&!window.originalCamera));
 fly.setAttribute('aria-pressed',String(!w&&!window.originalCamera));
 el('guide').textContent=window.originalCamera?'Camera aligned to the source. Choose Walk or Fly to explore.':
 w?'Drag on the right to look around · WASD to walk · Shift to move faster · R to return':'Drag to orbit · Right-drag to pan · Scroll to zoom · WASD to move · Q / E down or up';
}
btn.addEventListener('click',()=>mode(true));original.addEventListener('click',()=>mode(false));
fly.onclick=()=>{btn.click();mode(false)};
const places={
 reset:[[0,0,0],[0,0,-8]],
 truck:[[-8.65,-.16,-6.6],[-3.32,-.27,-11.73]],
 front:[[-4.8,-.53,-18.65],[-4.37,-.55,-13.25]],
 fire:[[2.92,-.12,-4.14],[-1.55,-.54,-8.86]],
 chair:[[2.46,-.14,-6.05],[.01,-1,-7.42]],
 wide:[[1.3,3.9,-1],[-1,-.4,-9]],
 focus:[[-1.34,-.15,-5.5],[-2.1,-.15,-10.12]]
};
function go(id){
 if(!window.__memoDebug)return;
 (id==='wide'?fly:btn).click();
 window.__memoDebug.setCamera(...places[id]);
 prev=null;
}
Object.keys(places).forEach(k=>el(k).onclick=()=>go(k));
window.addEventListener('keydown',e=>{if(e.code==='KeyR'&&!e.ctrlKey&&!e.metaKey)go('reset')});
stage.addEventListener('pointerdown',e=>{
 if(!walk||window.originalCamera)return;
 e.stopPropagation();e.preventDefault();drag=[e.clientX,e.clientY];stage.setPointerCapture(e.pointerId);
},true);
stage.addEventListener('pointermove',e=>{
 if(!drag)return;
 dx+=e.clientX-drag[0];dy+=e.clientY-drag[1];drag=[e.clientX,e.clientY];
},true);
for(const type of ['pointerup','pointercancel','lostpointercapture'])stage.addEventListener(type,()=>drag=null,true);
const [origin,U,V]=world.truck,L=Math.hypot(...U);
function clear(x,z){
 const a=x-origin[0],b=z-origin[1],u=(a*U[0]+b*U[1])/L,t=a*V[0]+b*V[1];
 if(Math.abs(u)<1.51&&t> -3.16&&t<3.3)return false;
 if(Math.abs(u)<.72&&t> -4.1&&t< -2.5)return false;
 if(Math.hypot(x-1.73,z-8)<1.15||Math.hypot(x-.07,z-7.38)<.76)return false;
 if(world.trees.some(([X,Z,r])=>Math.hypot(x-X,z-Z)<r+.32))return false;
 return z>=-9&&z<=21.35&&x>=-14&&x<=13;
}
function resolve(x,z){
 if(clear(x,z))return [x,z];
 for(let r=.1;r<5;r+=.1)for(let t=0;t<6.28;t+=.28){
  const a=x+Math.cos(t)*r,b=z+Math.sin(t)*r;
  if(clear(a,b))return [a,b];
 }
 return [0,0];
}
window.walkUpdate=(camera,controls,dt,xr)=>{
 if(xr||window.originalCamera||!walk||window.rideKey){prev=null;return}
 controls.enabled=false;
 const p=camera.position,dir=controls.target.clone().sub(p).normalize();
 let yaw=Math.atan2(dir.x,-dir.z)+dx*.004,pitch=Math.asin(Math.max(-1,Math.min(1,dir.y)))-dy*.004;
 pitch=Math.max(-1.42,Math.min(1.42,pitch));dx=dy=0;
 let x=p.x,z=-p.z;
 if(prev){
  const [ax,az]=prev;
  if(!clear(x,z)){
   if(clear(x,az))z=az;
   else if(clear(ax,z))x=ax;
   else [x,z]=prev;
  }
 }else [x,z]=resolve(x,z);
 prev=[x,z];p.set(x,-.03*z,-z);
 dir.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),-Math.cos(yaw)*Math.cos(pitch));
 controls.target.copy(p).addScaledVector(dir,6);
 camera.lookAt(controls.target);
};
btn.click();
if(location.hash!=='#paused'){
 const timer=setInterval(()=>{if(el('status').textContent.includes('frame')){clearInterval(timer);if(el('play').textContent==='Play')el('play').click()}},160);
}
})();
