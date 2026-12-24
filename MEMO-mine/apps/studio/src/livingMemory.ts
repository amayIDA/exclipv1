import * as T from 'three';
import type {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import type {Clip} from './codec';

export function livingMemory(host:HTMLElement,camera:T.PerspectiveCamera,controls:OrbitControls,clip:Clip){
 const app=window as any,native=clip.native!,poses=(native.capture_poses||app.bookmarks||[]) as any[];
 const distances=poses.map(p=>p.distance).filter(Number.isFinite).sort((a:number,b:number)=>a-b);
 const depth=distances[Math.floor(distances.length*.5)]||5;
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 const button=document.createElement('button');
 button.type='button';button.id='living';button.textContent='Living Memory';
 const bar=host.querySelector('[data-memo-detail]')?.parentElement;
 if(!bar)return;
 const web=document.getElementById('modes');
 (web||bar).prepend(button);
 const velocity=new T.Vector3(),last=camera.position.clone(),dir=new T.Vector3();
 let quiet=0,enabled=false,close=0,level=0,lastTime=performance.now(),focus=depth;
 const style=document.createElement('style');
 style.textContent=`
 #living{font:600 13px system-ui;cursor:pointer;padding:9px 13px;border-radius:24px;background:#181e1bee;color:#f8e9d4;border:1px solid #ffffff45}
 #living[aria-pressed=true]{color:#231a11!important;background:#f4d39d!important}
 .living-host>div:has([data-memo-detail]){transition:opacity .7s;max-width:96%;flex-wrap:wrap}
 .living-host.still>div:has([data-memo-detail]):not(:focus-within){opacity:0;pointer-events:none}
 body.living-web{background:#070908}
 body.living-web #views{position:absolute;inset:0;background:#070908}
 body.living-web header,body.living-web footer{position:fixed;left:0;right:0;z-index:6;background:linear-gradient(#070908dc,transparent);transition:opacity .65s;gap:9px;padding:16px 2.2vw}
 body.living-web header{top:0}body.living-web footer{bottom:0;background:linear-gradient(transparent,#070908ed)}
 body.living-web header small,body.living-web .pane b,body.living-web #status,body.living-web footer small:last-child{display:none}
 body.living-web .canvas>div:has([data-memo-detail]){top:var(--controls-top,75px)!important;transition:opacity .65s}
 body.living-web #stage{max-width:min(100%,var(--stage-width))!important}
 body.living-web nav{gap:8px}
 body.living-web button,body.living-web select{border-radius:24px;background:#101615bc;border:1px solid #ffffff38;color:#eee;font-size:13px;padding:9px 13px}
 body.living-web select{max-width:195px}body.living-web input{accent-color:#f2cf98}
 body.living-web #play{background:#f9dfb7;color:#21190a}
 body.living-web.idle header,body.living-web.idle footer,body.living-web.idle .canvas>div:has([data-memo-detail]){opacity:0;pointer-events:none}
 body.living-web.idle canvas{cursor:none}
 @media(max-width:890px){body.living-web #modes,body.living-web nav{flex-wrap:wrap}body.living-web header strong,body.living-web footer small{display:none}}
 @media(prefers-reduced-motion:reduce){body.living-web *{transition:none!important}}
 `;
 host.append(style);
 const abort=new AbortController(),opts={signal:abort.signal,passive:true};
 let timer=0;
 function wake(){
   if(!enabled)return;
   document.body.classList.remove('idle');host.classList.remove('still');
   clearTimeout(timer);
   timer=window.setTimeout(()=>{
     if(web&&document.querySelector('#play')?.textContent!=='Pause')return;
     if(document.activeElement?.matches(':focus-visible')&&document.activeElement!==document.body)return;
     host.classList.add('still');if(web)document.body.classList.add('idle')
   },2600)
 }
 const header=document.querySelector('header');
 function layout(){if(web&&header)host.style.setProperty('--controls-top',Math.max(10,header.getBoundingClientRect().bottom-host.getBoundingClientRect().top+4)+'px')}
 const observer=new ResizeObserver(layout);if(web&&header){observer.observe(header);observer.observe(host)}
 function toggle(value:boolean){
   enabled=value;app.livingMemory=value;
   button.setAttribute('aria-pressed',String(value));host.classList.toggle('living-host',value);
   if(web){document.body.classList.toggle('living-web',value);document.body.classList.remove('idle');host.style.setProperty('--stage-width',100*((native as any).aspect||16/9)+'cqh')}
   host.classList.remove('still');clearTimeout(timer);velocity.setScalar(0);
   controls.enableDamping=value&&!reduced.matches;controls.dampingFactor=.17;
   controls.rotateSpeed=value ? .56:1;controls.zoomSpeed=value ? .68:1;
   button.blur();wake();layout();
   window.dispatchEvent(new Event('living-change'));
 }
 button.onclick=()=>toggle(!enabled);
 for(const event of ['pointermove','keydown','pointerdown','wheel','focusin'])window.addEventListener(event,wake,opts);
 const cancel=()=>{velocity.setScalar(0);app.cancelReturn?.()};
 window.addEventListener('blur',cancel,opts);
 toggle(!!app.livingDefault);
 function move(step:T.Vector3,dt:number){
   if(!enabled||reduced.matches||app.originalCamera)return step;
   const speed=T.MathUtils.clamp(focus/depth,.4,1);
   velocity.lerp(step.clone().multiplyScalar(speed/Math.max(.001,dt)),1-Math.exp(-dt*(step.lengthSq()?9:13)));
   if(velocity.lengthSq()<.000001)velocity.setScalar(0);
   return step.copy(velocity).multiplyScalar(dt)
 }
 // Choose an orbit pivot directly from the visible splat data, excluding the backdrop.
 let surfaces:any[]=[];
 let pivot:T.Vector3|null=null,px=0,py=0,ax=0,ay=0;
 const canvas=host.querySelector('canvas')!;
 const capture={signal:abort.signal,capture:true};
 canvas.addEventListener('pointerdown',(e:PointerEvent)=>{
   if(!enabled||app.originalCamera||e.button!==0||e.pointerType==='touch'||document.querySelector('#walk[aria-pressed=true]'))return;
   const rect=canvas.getBoundingClientRect();
   const x=(e.clientX-rect.left)*2/rect.width-1,y=1-(e.clientY-rect.top)*2/rect.height;
   const ray=new T.Raycaster();ray.setFromCamera(new T.Vector2(x,y),camera);
   const v=new T.Vector3(),local=new T.Ray();
   let best=Infinity;
   for(const [node,n] of surfaces){
     const a=node?.extSplats?.extArrays[0];if(!a||!n)continue;
     const data=new Float32Array(a.buffer,a.byteOffset,a.length);
     local.copy(ray.ray).applyMatrix4(node.matrixWorld.clone().invert());
     const step=Math.max(1,Math.floor(n/95000));
     for(let j=0;j<n;j+=step){
       v.fromArray(data,j*4).sub(local.origin);
       const t=v.dot(local.direction);if(t<.08||t>depth*3)continue;
       const diff=Math.max(0,v.lengthSq()-t*t)/(t*t);
       const score=diff+.000025*t/depth;
       if(diff<.0007&&score<best){best=score;pivot=ray.ray.at(t,new T.Vector3())}
     }
   }
   if(!pivot)return;
   e.stopImmediatePropagation();px=e.clientX;py=e.clientY;ax=ay=0;
   canvas.setPointerCapture(e.pointerId);
 },capture);
 let held=false;
 canvas.addEventListener('gotpointercapture',()=>{held=!!pivot},capture);
 canvas.addEventListener('pointermove',(e:PointerEvent)=>{
   if(!pivot||!held)return;
   ax+=(px-e.clientX)*.003;ay+=(py-e.clientY)*.003;px=e.clientX;py=e.clientY;
   e.stopImmediatePropagation()
 },capture);
 canvas.addEventListener('lostpointercapture',()=>{held=false},capture);
 function tick(i:number,xr:boolean,mesh:any,world:any){
   const report=(clip as any).reconstruction;
   surfaces=[[mesh,(native.frames[i] as any)?.subjectCount],[world,report?.surfaceSamples-(report?.estimatedFillSamples||0)]];
   if(!enabled||xr||app.originalCamera||document.querySelector('#walk[aria-pressed=true]')){pivot=null;ax=ay=0}
   if(pivot){
     const k=reduced.matches?1:.36;
     const speed=1-.45*level;
     const yaw=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),ax*k*speed);
     const pitch=new T.Quaternion().setFromAxisAngle(new T.Vector3(1,0,0).applyQuaternion(camera.quaternion),ay*k*speed);
     if(Math.abs(camera.getWorldDirection(dir).applyQuaternion(pitch).y)<.985)yaw.multiply(pitch);
     camera.position.sub(pivot).applyQuaternion(yaw).add(pivot);
     controls.target.sub(pivot).applyQuaternion(yaw).add(pivot);
     camera.lookAt(controls.target);ax*=1-k;ay*=1-k;
     if(!held&&Math.abs(ax)+Math.abs(ay)<.0001)pivot=null;
   }

   const now=performance.now(),dt=Math.min(.1,(now-lastTime)*.001);lastTime=now;
   const pose=poses[i];
   if(!enabled||!pose||xr)return;
   const offset=camera.position.distanceTo(dir.fromArray(pose.position))/depth;
   const amount=T.MathUtils.smoothstep(offset,.008,.22);
   focus=T.MathUtils.lerp(focus,pose.distance||depth,1-Math.exp(-dt*5));
   close=T.MathUtils.smoothstep(1-focus/depth,.08,.6);
   const speed=last.distanceTo(camera.position)/Math.max(dt,.001)/depth;last.copy(camera.position);
   quiet=T.MathUtils.lerp(quiet,speed<.009?1:0,1-Math.exp(-dt*1.8));
   level=amount;
   app.memoryMood={level,close,quiet,depth,focus};
 }
 return {move,tick,dispose(){abort.abort();observer.disconnect();clearTimeout(timer);button.remove();style.remove();host.classList.remove('still','living-host');if(web)document.body.classList.remove('idle','living-web');delete app.livingMemory;delete app.memoryMood}}
}
