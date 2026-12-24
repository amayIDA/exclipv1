import {livingMemory} from './livingMemory';
import {dissolveLayer} from './dissolveLayer';
import {detailLayer} from './detailLayer';
import {useEffect,useRef} from 'react';
import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {XRControllerModelFactory} from 'three/addons/webxr/XRControllerModelFactory.js';
import {ExtSplats,PackedSplats,SplatMesh,SparkRenderer} from '@sparkjsdev/spark';
import {Clip,frameIndex,Analysis,AnalysisObject} from './codec';
import {patchPixelated,makePixelOverlay,PIXEL_DEFAULTS} from './pixelated';
import {updateCaptureProjection} from './captureProjection';
import {createDepthMesh,type MeshMeta,type MeshFrame} from './depthMesh';

/* A memory = one SHARP splat per video frame, played back as recorded (no filters).
   Two views share the same splats:
     normal    the splats as they are
     analysis  splats dimmed; every understood object gets a labelled, tracked 3D box, movers leave a trail.
   Boxes live in SHARP/OpenCV camera space (x right, y down, z forward), exactly like each frame's splat, so both
   sit under the same flip (rotation pi about X) into three.js space. */
export type View='normal'|'analysis';
export type SeenObject={id:number;name:string;category:string;color:string;distance:number;speed:number;moving:boolean};
const MOVERS=new Set(['people','vehicles','animals']);
const TRAIL=45;

type Track={o:AnalysisObject;name:string;at:Int32Array;group:T.Group;edges:T.LineSegments;fill:T.Mesh;label:T.Sprite;canvas:HTMLCanvasElement;tex:T.CanvasTexture;text:string;trail?:T.Line;trailPos?:Float32Array};

function nativeSplatMesh(data:Uint32Array,extended:boolean){
 if(extended){
  const count=data.length/8,ext=new ExtSplats({maxSplats:count}),arrays=ext.ensureSplats(count);
  arrays[0].set(data.subarray(0,count*4));arrays[1].set(data.subarray(count*4));
  ext.initialize({extArrays:arrays,numSplats:count});
  return new SplatMesh({extSplats:ext});
 }
 const count=data.length/4,packed=new PackedSplats({maxSplats:count});
 packed.ensureSplats(count).set(data);packed.numSplats=count;packed.needsUpdate=true;
 return new SplatMesh({packedSplats:packed});
}

function makeLabel(){const canvas=document.createElement('canvas');canvas.width=512;canvas.height=112;const tex=new T.CanvasTexture(canvas);tex.colorSpace=T.SRGBColorSpace;tex.minFilter=T.LinearFilter;
 const label=new T.Sprite(new T.SpriteMaterial({map:tex,transparent:true,depthTest:false,depthWrite:false,sizeAttenuation:false}));label.center.set(.5,0);label.renderOrder=31;return{canvas,tex,label};}
function drawLabel(t:Track,title:string,sub:string){
 const c=t.canvas.getContext('2d')!;c.clearRect(0,0,512,112);c.font='600 40px -apple-system,Segoe UI,Helvetica,Arial,sans-serif';const w1=c.measureText(title).width;c.font='500 30px -apple-system,Segoe UI,Helvetica,Arial,sans-serif';const w2=sub?c.measureText(sub).width:0;
 const w=Math.min(504,Math.max(w1,w2)+34),x=(512-w)/2,h=sub?104:62,y=112-h;
 c.fillStyle='rgba(8,10,14,.78)';c.beginPath();c.roundRect(x,y,w,h,14);c.fill();c.fillStyle=t.o.color;c.fillRect(x,y+10,6,h-20);
 c.fillStyle='#fff';c.font='600 40px -apple-system,Segoe UI,Helvetica,Arial,sans-serif';c.fillText(title,x+20,y+44);
 if(sub){c.fillStyle='rgba(255,255,255,.72)';c.font='500 30px -apple-system,Segoe UI,Helvetica,Arial,sans-serif';c.fillText(sub,x+20,y+88);}
 t.tex.needsUpdate=true;
}

export default function MemoryViewer({clip,time,quality,onStats,reset,view}:{clip:Clip;time:React.RefObject<number>;quality:string;onStats:(v:string)=>void;reset:number;view:View}){
 const host=useRef<HTMLDivElement>(null),viewRef=useRef<View>(view);viewRef.current=view;
 useEffect(()=>{
  if(!host.current||!clip.native)return;
  const params=new URLSearchParams(location.search),el=host.current,native=clip.native,analysis=(clip as any).analysis as Analysis|undefined;
  const extended=native.splat_format==='extended';
  const renderer=new T.WebGLRenderer({antialias:false,stencil:true,preserveDrawingBuffer:params.has('capture')});renderer.setPixelRatio(Math.min(devicePixelRatio,quality==='Compact'?1:2));renderer.setClearColor('#000',1);renderer.xr.enabled=true;el.appendChild(renderer.domElement);
  const renderPixels=new T.Vector2();
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(native.fov||55,1,.01,2000),aspect=Number((native as any).aspect)||0,frameEl=el.parentElement as HTMLElement|null;
  if(aspect>0&&!params.has('exact'))camera.zoom=1.08;
  const controls=new OrbitControls(camera,renderer.domElement);controls.target.set(0,0,-1);controls.enableDamping=true;controls.dampingFactor=.08;
  if(!params.has('free')){controls.minAzimuthAngle=-.62;controls.maxAzimuthAngle=.62;controls.minPolarAngle=Math.PI/2-.5;controls.maxPolarAngle=Math.PI/2+.5;}
  if(params.has('compare')&&reset===0){
   const vector=(key:string)=>{const values=(params.get(key)||'').split(',').map(Number);return values.length===3&&values.every(Number.isFinite)?values:undefined;};
   const eye=vector('eye'),target=vector('target');
   if(eye&&target){camera.position.fromArray(eye);controls.target.fromArray(target);camera.lookAt(controls.target);controls.update();}
  }
  const keys=new Set<string>();const down=(e:KeyboardEvent)=>{if(['INPUT','SELECT','TEXTAREA'].includes((e.target as HTMLElement).tagName))return;const k=e.key.toLowerCase();keys.add(k);if('wasdqe'.includes(k)&&k.length===1)e.preventDefault();};const up=(e:KeyboardEvent)=>keys.delete(e.key.toLowerCase());
  window.addEventListener('keydown',down);window.addEventListener('keyup',up);
  // Radial sort (Spark default): splat order depends only on distance, so looking around never reshuffles it.
  // The old z-depth sort re-ordered overlapping splats on every rotation, which read as flicker.
  const spark=new SparkRenderer({renderer,accumExtSplats:extended,preBlurAmount:0,blurAmount:.3,sortRadial:true});scene.add(spark);
  // "Pixelated" look (src/pixelated.ts): square splats on a pixel grid, edges breaking into drifting flecks, teal grade.
  const pxMat=(spark as any).material as T.ShaderMaterial;const pxOk=patchPixelated(pxMat);const pxOverlay=makePixelOverlay(el);
  (window as any).__memoPixelAvailable=pxOk;window.dispatchEvent(new Event('memo-pixel-ready'));let pxWas=false;
  const rig=new T.Group();scene.add(rig);rig.add(camera);
  // everything in SHARP/OpenCV space hangs under this flip
  const world=new T.Group();world.quaternion.set(1,0,0,0);scene.add(world);
  // Fill layer and boxes were made in each SHARP frame's own depth scale. Over the depth mesh this group takes the
  // measured per-frame factor (scene native.mesh.frame_scale), so they sit on the mesh instead of jumping with SHARP.
  const sharpSpace=new T.Group();world.add(sharpSpace);
  const captureMatrix=new T.Matrix4(),captureFlip=new T.Matrix4().makeRotationX(Math.PI);
  const capturePosition=new T.Vector3(),captureRotation=new T.Quaternion(),captureScale=new T.Vector3(1,1,1);
  if(native.capture_poses)world.matrixAutoUpdate=false;

  // ---------------------------------------------------------------- depth mesh (scripts/depth_mesh.py): one connected surface per frame,
  // the video frame itself as its texture. Default surface when the memory has it; Settings / ?geom=splats switches back.
  const meshMeta=(clip as any).mesh as MeshMeta|undefined,loadMesh=(clip as any).loadMeshFrame as ((i:number)=>Promise<MeshFrame>)|undefined;
  const dm=meshMeta&&loadMesh?createDepthMesh(meshMeta):undefined;if(dm)world.add(dm.mesh);
  // Inpainted background (scripts/background_plate.py): a second mesh, drawn only where the first one tore open.
  const pm=dm&&meshMeta!.plate?createDepthMesh(meshMeta!,'plate'):undefined;if(pm)world.add(pm.mesh);
  const plateOn=()=>!!pm&&(window as any).__memoPlate!==false;
  const hasSplats=!!clip.loadNativeFrame;
  const meshOn=()=>!!dm&&(!hasSplats||((window as any).__memoSurface??(params.get('geom')==='splats'?'splats':'mesh'))==='mesh');
  let meshShown=-1,meshPending=-1,meshFailed=-1;const camLocal=new T.Vector3();let plateLinked=false;let memoryStrength=0;

  // ---------------------------------------------------------------- splats (one per frame, unchanged)
  const load=(quality!=='Maximum'&&(clip as any).loadPlaybackFrame as typeof clip.loadNativeFrame)||clip.loadNativeFrame||((()=>Promise.reject(Error('no splats in this memory'))) as any);const playback=load!==clip.loadNativeFrame;
  let alive=true,mesh:SplatMesh|undefined,displayed=-1,pending=-1,failed=-1,buffered=0,dimmed=-1;
  const loadEnvironment=(native as any).layers?.kind==='world'
    ?(clip as any).loadEnvironment as (()=>Promise<Uint32Array>)|undefined:undefined;
  let environment:SplatMesh|undefined;
  if(loadEnvironment)void (async()=>{
   const data=await loadEnvironment();if(!alive)return;
   const next=nativeSplatMesh(data,extended);await next.initialized;
   if(!alive){next.dispose();return;}environment=next;sharpSpace.add(next);dimmed=-1;
  })().catch(e=>{if(alive)onStats('Could not load shared background: '+e);});
  const loadImagined=(native as any).imagined?.model==='propainter'
   ?(clip as any).loadImagined as (()=>Promise<Uint32Array>)|undefined:undefined;
  let imagined:SplatMesh|undefined;const fillCamera=new T.Vector3();
  if(loadImagined)void(async()=>{
   const data=await loadImagined();if(!alive)return;
   const next=nativeSplatMesh(data,extended);await next.initialized;
   if(!alive){next.dispose();return;}
   next.visible=false;imagined=next;sharpSpace.add(next);dimmed=-1;
  })().catch(e=>{if(alive)onStats('Could not load ProPainter background: '+e);});
  // Hidden-area fill (scripts/fill_gaps.py): background grown behind near edges and people, plus a soft rim past the
  // frame edge. It sits behind what was filmed, so it only shows where moving would otherwise reveal black.
  const loadFill=(clip as any).loadFill as ((i:number)=>Promise<Uint32Array>)|undefined;let fillMesh:SplatMesh|undefined,fillShown=-1,fillPending=-1;
  const fillInMesh=(native as any).fill?.meshFallback!==false;
  const fillOn=()=>!params.has('nofill')&&(window as any).__memoFill!==false&&(!meshOn()||(fillInMesh&&meshMeta?.edge_extension!==false));
  const applyFill=async(index:number)=>{if(!loadFill)return;const data=await loadFill(index);if(!alive)return;const ps=fillMesh?.packedSplats;
   if(fillMesh&&ps?.packedArray&&ps.packedArray.length===data.length){ps.packedArray.set(data);ps.needsUpdate=true;ps.prepareFetchSplat();fillMesh.updateVersion();fillShown=index;return;}
   const count=data.length/4,packed=new PackedSplats({maxSplats:count});packed.ensureSplats(count).set(data);packed.numSplats=count;packed.needsUpdate=true;await packed.initialized;
   const next=new SplatMesh({packedSplats:packed});await next.initialized;if(!alive){next.dispose();return;}if(fillMesh){sharpSpace.remove(fillMesh);fillMesh.dispose();}fillMesh=next;sharpSpace.add(fillMesh);fillShown=index;dimmed=-1;};
  const idle=()=>new Promise(r=>setTimeout(r,400));   // splat frames are not fetched while the depth mesh is shown
  if(playback&&hasSplats)void (async()=>{let next=0;const worker=async()=>{while(alive&&next<native.frames.length){if(meshOn()){await idle();continue;}const i=next++;try{await load(i);}catch{}buffered++;}};await Promise.all([worker(),worker(),worker()]);})();
  const apply=async(index:number)=>{
   const data=await load(index);if(!alive)return;
   const ext=mesh?.extSplats;
   if(extended&&mesh&&ext&&ext.numSplats===data.length/8){
    const split=data.length/2;ext.extArrays[0].set(data.subarray(0,split));ext.extArrays[1].set(data.subarray(split));
    for(const texture of ext.textures)texture.needsUpdate=true;
    mesh.updateVersion();displayed=index;return;
   }
   const ps=mesh?.packedSplats;if(!extended&&mesh&&ps?.packedArray&&ps.packedArray.length===data.length){ps.packedArray.set(data);ps.needsUpdate=true;ps.prepareFetchSplat();mesh.updateVersion();displayed=index;return;}
   const next=nativeSplatMesh(data,extended);await next.initialized;if(!alive){next.dispose();return;}
   if(mesh){sharpSpace.remove(mesh);mesh.dispose();}mesh=next;sharpSpace.add(mesh);displayed=index;dimmed=-1;
  };

  // ---------------------------------------------------------------- spatial layer (3D boxes)
  const tracks:Track[]=[];const boxGeo=new T.BoxGeometry(1,1,1),edgeGeo=new T.EdgesGeometry(boxGeo);let grid:T.GridHelper|undefined;
  if(analysis){
   const counters:Record<string,number>={};
   for(const o of [...analysis.objects].sort((a,b)=>a.first-b.first||a.id-b.id)){
    const at=new Int32Array(o.last-o.first+1).fill(-1);o.boxes.forEach((b,k)=>{at[b[0]-o.first]=k;});
    counters[o.label]=(counters[o.label]||0)+1;const name=o.label.charAt(0).toUpperCase()+o.label.slice(1)+' '+counters[o.label];
    const col=new T.Color(o.color),group=new T.Group();group.visible=false;
    const edges=new T.LineSegments(edgeGeo,new T.LineBasicMaterial({color:col,transparent:true,opacity:.95,depthTest:false,depthWrite:false}));edges.renderOrder=30;
    const fill=new T.Mesh(boxGeo,new T.MeshBasicMaterial({color:col,transparent:true,opacity:.07,depthTest:false,depthWrite:false,side:T.DoubleSide}));fill.renderOrder=29;
    group.add(fill,edges);const {canvas,tex,label}=makeLabel();label.visible=false;sharpSpace.add(group,label);
    const t:Track={o,name,at,group,edges,fill,label,canvas,tex,text:''};
    if(MOVERS.has(o.category)){t.trailPos=new Float32Array(TRAIL*3);const g=new T.BufferGeometry();g.setAttribute('position',new T.BufferAttribute(t.trailPos,3));t.trail=new T.Line(g,new T.LineBasicMaterial({color:col,transparent:true,opacity:.75,depthTest:false,depthWrite:false}));t.trail.renderOrder=30;t.trail.frustumCulled=false;t.trail.visible=false;sharpSpace.add(t.trail);}
    tracks.push(t);
   }
   // faint ground grid at the feet of people / vehicles / animals, if any were seen
   const feet:number[]=[];for(const o of analysis.objects)if(MOVERS.has(o.category))for(const b of o.boxes)if(b[8]<25)feet.push(b[2]+b[5]/2);
   if(feet.length>20){feet.sort((a,b)=>a-b);grid=new T.GridHelper(60,60,0x6f8cff,0x6f8cff);const gm=grid.material as T.Material;gm.transparent=true;gm.opacity=.14;gm.depthTest=false;gm.depthWrite=false;grid.renderOrder=28;grid.position.y=feet[feet.length>>1];grid.visible=false;sharpSpace.add(grid);}
  }
  const tan=()=>2*Math.tan(T.MathUtils.degToRad(camera.fov/2))/camera.zoom;
  const lerpBox=(a:number[],b:number[]|undefined,f:number)=>b?a.map((v,i)=>i===0?v:v+(b[i]-v)*f):a;
  let lastEmit=0,lastPlace=0;
  const updateAnalysis=(on:boolean,fi:number,frac:number,now:number)=>{
   if(grid)grid.visible=on;
   const hidden:Set<string>=(window as any).__memoHidden||new Set();const seen:SeenObject[]=[];const pxH=renderer.domElement.clientHeight||1,pxW=renderer.domElement.clientWidth||1;const shown:{t:Track;d:number}[]=[];
   for(const t of tracks){
    const o=t.o,k=fi>=o.first&&fi<=o.last?t.at[fi-o.first]:-1,show=on&&k>=0&&!hidden.has(o.category);
    t.group.visible=show;t.label.visible=show;if(t.trail)t.trail.visible=false;if(!show)continue;
    const k2=fi+1<=o.last?t.at[fi+1-o.first]:-1,b=lerpBox(o.boxes[k],k2>=0?o.boxes[k2]:undefined,frac);
    const [,cx,cy,cz,sx,sy,sz,yaw,dist,spd]=b;
    t.group.position.set(cx,cy,cz);t.group.rotation.set(0,-yaw,0);t.group.scale.set(sx,sy,sz);
    t.label.position.set(cx,cy-sy/2,cz);   // top of the box (y points down here); sprite anchored at its bottom edge
    const s=26/pxH*tan()*(1.6)/sharpSpace.scale.x;t.label.scale.set(s*512/112,s,1);   // ~constant on-screen size
    const moving=MOVERS.has(o.category)&&spd>.45;
    const text=`${t.name}|${dist<10?dist.toFixed(1):Math.round(dist)} m away${moving?` · ${spd.toFixed(1)} m/s`:''}`;
    if(text!==t.text&&(now-(t as any).drawn>180||!t.text)){(t as any).drawn=now;t.text=text;const[a,c]=text.split('|');drawLabel(t,a,c);}
    if(t.trail&&t.trailPos){let n=0;for(let f=Math.max(o.first,fi-TRAIL+1);f<=fi;f++){const q=t.at[f-o.first];if(q<0)continue;const bb=o.boxes[q];t.trailPos[n*3]=bb[1];t.trailPos[n*3+1]=bb[2]+bb[5]/2;t.trailPos[n*3+2]=bb[3];n++;}
     t.trail.geometry.setDrawRange(0,n);(t.trail.geometry.attributes.position as T.BufferAttribute).needsUpdate=true;t.trail.visible=n>1&&o.max_speed>.45;}
    seen.push({id:o.id,name:t.name,category:o.category,color:o.color,distance:dist,speed:spd,moving});shown.push({t,d:dist});
   }
   // declutter: nearest labels first; a label that would cover one already placed is hidden (its box stays)
   if(now-lastPlace<250){for(const {t} of shown)t.label.visible=!!(t as any).placed;}else{lastPlace=now;
   shown.sort((a,b)=>a.d-b.d);const placed:number[][]=[];const v=new T.Vector3();camera.updateMatrixWorld();
   for(const {t} of shown){(t as any).placed=false;t.label.getWorldPosition(v);v.project(camera);if(v.z>1){t.label.visible=false;continue;}
    const x=(v.x+1)/2*pxW,y=(1-v.y)/2*pxH,h=26*1.6,w=h*512/112*.8,r=[x-w/2,y-h,x+w/2,y];
    if(placed.some(q=>r[0]<q[2]&&r[2]>q[0]&&r[1]<q[3]&&r[3]>q[1]))t.label.visible=false;else{placed.push(r);(t as any).placed=true;}}}
   if(now-lastEmit>300){lastEmit=now;window.dispatchEvent(new CustomEvent('memo-analysis',{detail:{on,seen:on?seen.sort((a,b)=>a.distance-b.distance):[],total:tracks.length}}));}
  };

  // ---------------------------------------------------------------- layout
  const detail=detailLayer(renderer,el,native.rasterization?.reference_size??[1920,1080],
    params.has('detail4k')||(native as any).container?.layout==='ultra-v4');
  const living=livingMemory(el,camera,controls,clip);
  const dissolve=dissolveLayer(pxMat,el,clip,spark);
  const resize=()=>{if(aspect>0&&frameEl&&frameEl.parentElement&&!document.fullscreenElement&&!params.has('exact')){frameEl.style.width=Math.min(frameEl.parentElement.clientWidth,Math.round(frameEl.clientHeight*aspect))+'px';frameEl.style.margin='0 auto';}else if(frameEl&&document.fullscreenElement)frameEl.style.width='';
   detail.resize();camera.aspect=el.clientWidth/el.clientHeight;camera.updateProjectionMatrix();};
  const observer=new ResizeObserver(resize);observer.observe(el);resize();document.addEventListener('fullscreenchange',resize);

  // ---------------------------------------------------------------- VR (WebXR, e.g. Meta Quest browser over https)
  renderer.xr.setReferenceSpaceType('local');try{renderer.xr.setFoveation(1);}catch{}
  const xrApi:any={supported:false,presenting:false,enter:async()=>{const xr=(navigator as any).xr;if(!xr||renderer.xr.isPresenting)return;renderer.xr.setFramebufferScaleFactor(Math.min(1,Math.max(.4,parseFloat(params.get('vrscale')||'0.7')||.7)));
   const s=await xr.requestSession('immersive-vr',{optionalFeatures:['local-floor','hand-tracking']});await renderer.xr.setSession(s);},exit:()=>{renderer.xr.getSession()?.end();}};
  const xrEmit=()=>window.dispatchEvent(new CustomEvent('memo-xr',{detail:{supported:xrApi.supported,presenting:xrApi.presenting}}));(window as any).__memoXR=xrApi;
  {const xr=(navigator as any).xr;if(xr)xr.isSessionSupported('immersive-vr').then((ok:boolean)=>{xrApi.supported=!!ok;xrEmit();}).catch(()=>{});}
  // The Quest throttles the hidden 2D page's timers during VR; Spark sorts on short timers, so run them from the XR frame loop.
  const xrTimers=new Map<number,{fn:(...a:any[])=>void,at:number,args:any[]}>();let xrTid=1e9;const origST=window.setTimeout,origCT=window.clearTimeout;
  const xrTimersOn=(on:boolean)=>{if(on){(window as any).setTimeout=(fn:any,ms=0,...a:any[])=>{if(typeof fn!=='function'||ms>50)return origST(fn,ms,...a);const id=++xrTid;xrTimers.set(id,{fn,at:performance.now()+(ms||0),args:a});return id;};(window as any).clearTimeout=(id:any)=>{if(!xrTimers.delete(id))origCT(id);};}
   else{window.setTimeout=origST;window.clearTimeout=origCT;for(const [id,t] of [...xrTimers]){xrTimers.delete(id);origST(()=>t.fn(...t.args),0);}}};
  const xrFlush=()=>{const now=performance.now();for(const [id,t] of [...xrTimers])if(t.at<=now){xrTimers.delete(id);try{t.fn(...t.args);}catch(e){console.error(e);}}};
  let xrStart=0,saved:{p:T.Vector3,q:T.Quaternion}|null=null;
  const onXRStart=()=>{saved={p:camera.position.clone(),q:camera.quaternion.clone()};const e=new T.Euler().setFromQuaternion(camera.quaternion,'YXZ');rig.position.copy(camera.position);rig.rotation.set(0,e.y,0);camera.position.set(0,0,0);camera.quaternion.identity();
   (spark as any).autoUpdate=false;xrTimersOn(true);xrStart=performance.now();xrApi.presenting=true;xrEmit();setTimeout(()=>{if((window as any).__memoPlaying===false)window.dispatchEvent(new Event('clip-toggle'));},400);};
  const onXREnd=()=>{(spark as any).autoUpdate=true;xrTimersOn(false);rig.position.set(0,0,0);rig.rotation.set(0,0,0);if(saved){camera.position.copy(saved.p);camera.quaternion.copy(saved.q);}saved=null;xrApi.presenting=false;xrEmit();setTimeout(resize,0);};
  renderer.xr.addEventListener('sessionstart',onXRStart);renderer.xr.addEventListener('sessionend',onXREnd);
  const factory=new XRControllerModelFactory();
  for(const i of [0,1]){const c=renderer.xr.getController(i);c.addEventListener('selectstart',()=>{if(performance.now()-xrStart>1500)window.dispatchEvent(new Event('clip-toggle'));});
   c.addEventListener('squeezestart',()=>window.dispatchEvent(new Event('memo-view-toggle')));rig.add(c);const g=renderer.xr.getControllerGrip(i);try{g.add(factory.createControllerModel(g));}catch{}rig.add(g);}
  const UP=new T.Vector3(0,1,0);let turnLatch=false;
  const xrMove=(dt:number)=>{const s=renderer.xr.getSession();if(!s)return;let mx=0,my=0,tx=0,ty=0;
   for(const src of s.inputSources as any){const gp=src.gamepad;if(!gp||gp.axes.length<2)continue;const ax=gp.axes.length>=4?gp.axes[2]:gp.axes[0],ay=gp.axes.length>=4?gp.axes[3]:gp.axes[1];if(src.handedness==='right'){tx=ax;ty=ay;}else{mx=ax;my=ay;}}
   const dz=(v:number)=>Math.abs(v)<.15?0:(v-Math.sign(v)*.15)/.85;mx=dz(mx);my=dz(my);ty=dz(ty);const head=new T.Vector3();camera.getWorldPosition(head);
   if(Math.abs(tx)>.7&&!turnLatch){turnLatch=true;const ang=-Math.sign(tx)*Math.PI/6;rig.position.copy(head).add(rig.position.clone().sub(head).applyAxisAngle(UP,ang));rig.rotation.y+=ang;}else if(Math.abs(tx)<.3)turnLatch=false;
   if(mx||my||ty){const fwd=new T.Vector3();camera.getWorldDirection(fwd);fwd.y=0;if(fwd.lengthSq()<1e-6)fwd.set(0,0,-1);fwd.normalize();const right=new T.Vector3().crossVectors(fwd,UP);rig.position.addScaledVector(fwd,-my*1.1*dt).addScaledVector(right,mx*1.1*dt).addScaledVector(UP,-ty*.66*dt);}};

  // ---------------------------------------------------------------- replay hooks: drive the camera exactly and measure the picture
  const probe=document.createElement('canvas');probe.width=320;probe.height=180;
  (window as any).__memoDebug={
   getCamera:()=>({position:camera.position.toArray(),target:controls.target.toArray()}),
   setCamera:(pos:number[],target:number[])=>{camera.position.fromArray(pos);controls.target.fromArray(target);camera.lookAt(controls.target);controls.update();},
   state:()=>({wanted:frameIndex(native.frames,time.current),shown:meshOn()?meshShown:displayed,surface:meshOn()?'mesh':'splats',environment:environment?.numSplats||0,completion:imagined?.numSplats||0,completionOn:!!imagined?.visible,plate:meshOn()&&plateOn(),memoryStrength,volume:!!pm?.volumeVisible,fill:fillShown,fillOn:!!loadFill&&fillOn(),sorting:!!(spark as any).sorting,sortDirty:!!(spark as any).sortDirty,splats:(meshOn()?0:(mesh?.numSplats||0)+(environment?.numSplats||0)+(imagined?.visible?imagined.numSplats:0))+(fillMesh&&fillMesh.visible?fillMesh.numSplats:0),triangles:meshOn()?dm!.triangles:0}),
   // share of the view that is empty (near-black background showing through), measured on the rendered canvas
   empty:()=>{const c=probe.getContext('2d',{willReadFrequently:true})!;c.drawImage(renderer.domElement,0,0,probe.width,probe.height);const d=c.getImageData(0,0,probe.width,probe.height).data;let k=0;for(let i=0;i<d.length;i+=4)if(d[i]+d[i+1]+d[i+2]<24)k++;return k/(d.length/4);},
  };
  // ---------------------------------------------------------------- loop
  let frames=0,last=performance.now(),lastW=0;
  renderer.setAnimationLoop(()=>{
   const now=performance.now(),dt=Math.min(.1,(now-(lastW||now))/1000);lastW=now;const xrOn=renderer.xr.isPresenting;
   if(xrOn){xrFlush();(window as any).__memoStep?.(now);xrMove(dt);(spark as any).updateInternal({scene,camera:renderer.xr.getCamera(),autoUpdate:true}).catch(()=>{});}
   if(!xrOn&&!params.has('replay')){const dir=new T.Vector3();camera.getWorldDirection(dir);dir.y=0;if(dir.lengthSq()<1e-6)dir.set(0,0,-1);dir.normalize();const right=new T.Vector3().crossVectors(dir,camera.up),spd=(keys.has('shift')?2.6:1.3)*dt;
    const d=dir.multiplyScalar((+keys.has('w')-+keys.has('s'))*spd).addScaledVector(right,(+keys.has('d')-+keys.has('a'))*spd).addScaledVector(camera.up,(+keys.has('e')-+keys.has('q'))*spd*.6);living?.move(d,dt);if(d.lengthSq()>0){camera.position.add(d);controls.target.add(d);}controls.update();}
   const t=time.current,wanted=frameIndex(native.frames,t);
   const mOn=meshOn();
   if(dm&&mOn){if(wanted!==meshShown&&meshPending<0&&meshFailed!==wanted){meshPending=wanted;void loadMesh!(wanted).then(f=>{if(alive){dm.setFrame(f);if(pm&&f.plateDepth&&f.plateRgb){pm.setFrame({depth:f.plateDepth,rgb:f.plateRgb});pm.setPaintMask(f.paintMask);if(plateLinked)dm.usePlate(pm.textures);}meshShown=wanted;}}).catch(e=>{meshFailed=wanted;onStats('Could not load depth mesh frame '+(wanted+1)+': '+e);}).finally(()=>{meshPending=-1;});}
    for(let k=1;k<=6;k++)void loadMesh!(Math.min(native.frames.length-1,wanted+k)).catch(()=>{});}
   if(dm)dm.mesh.visible=mOn&&meshShown>=0;if(mesh)mesh.visible=!mOn;
   // order: mesh, then plate where the mesh tore open, then backdrop and fill only where neither drew (stencil)
   const pOn=mOn&&plateOn();if(pm){pm.mesh.visible=pOn&&meshShown>=0;const tintFromPlate=pOn&&!meshMeta?.plate?.disocclusion_only&&!meshMeta?.plate?.paint_masks;if(tintFromPlate!==plateLinked){plateLinked=tintFromPlate;dm!.usePlate(tintFromPlate?pm.textures:null);}}
   const memoryOn=pOn&&(window as any).__memoPaintEffect!==false&&(window as any).__memoMarkLayers!==true;
   if(!mOn&&wanted!==displayed&&pending<0&&failed!==wanted){pending=wanted;void apply(wanted).catch(e=>{failed=wanted;onStats('Could not load frame '+(wanted+1)+': '+e);}).finally(()=>{pending=-1;});}
   if(loadFill&&fillOn()&&wanted!==fillShown&&fillPending<0){fillPending=wanted;void applyFill(wanted).catch(()=>{}).finally(()=>{fillPending=-1;});}
   if(loadFill&&fillOn())for(let k=1;k<=4;k++)void loadFill(Math.min(native.frames.length-1,wanted+k)).catch(()=>{});
   if(fillMesh)fillMesh.visible=fillOn();
   if(imagined){
    (xrOn?renderer.xr.getCamera():camera).getWorldPosition(fillCamera);
    const strength=(window as any).__memoFill===false?0:T.MathUtils.smoothstep(fillCamera.length(),.025,.12);
    imagined.opacity=strength;imagined.visible=!mOn&&strength>0;
   }
   if(!playback&&!mOn)for(let k=1;k<=6;k++)void load(Math.min(native.frames.length-1,wanted+k)).catch(()=>{});
   const on=viewRef.current==='analysis'&&!!analysis;
   const relief=Math.max(0,Number((window as any).__memoRelief??params.get('relief')??.8)||0);
   if(dm)(xrOn?renderer.xr.getCamera():camera).getWorldPosition(camLocal);if(dm)dm.mesh.worldToLocal(camLocal);
   memoryStrength=memoryOn?T.MathUtils.smoothstep(camLocal.length(),.035,.28):0;
   for(const x of [dm,pm])if(x){x.setMemory(memoryOn,now/1000,memoryStrength);x.setMarkLayers((window as any).__memoMarkLayers===true);x.setTint(on?.5:1,on?.54:1,on?.6:1);x.setEncodeLinear(!!(spark as any).material?.uniforms?.encodeLinear?.value);x.setView(camLocal,relief);}
   if((mesh||environment)&&dimmed!==(on?1:0)){dimmed=on?1:0;for(const m of [mesh,fillMesh,environment,imagined])if(m){m.recolor.setRGB(on?.5:1,on?.54:1,on?.6:1);m.updateVersion();}}
   // boxes follow the frame being shown, eased toward the next frame by playback time
   const cur=mOn?meshShown:displayed,fi=cur>=0?cur:wanted,ta=native.frames[fi]?.timestamp??0,tb=native.frames[fi+1]?.timestamp;const frac=fi===wanted&&tb!==undefined&&tb>ta?T.MathUtils.clamp((t-ta)/(tb-ta),0,1):0;
   if(native.capture_poses){
    const pose=native.capture_poses[fi];capturePosition.fromArray(pose.position);captureRotation.fromArray(pose.quaternion);
    captureMatrix.compose(capturePosition,captureRotation,captureScale).invert();
    world.matrix.copy(captureFlip).multiply(captureMatrix);world.matrixWorldNeedsUpdate=true;
   }
   if(!xrOn&&native.capture_image_transforms&&native.capture_intrinsics){
    updateCaptureProjection(camera,native.capture_image_transforms,native.capture_intrinsics,fi,camera.aspect,camera.zoom);
   }
   if(native.rasterization&&native.capture_intrinsics){
    renderer.getDrawingBufferSize(renderPixels);
    const focal=native.capture_intrinsics[4]/native.capture_intrinsics[8];
    const pixelScale=Math.abs(camera.projectionMatrix.elements[5])*renderPixels.y/(2*focal);
    const floor=native.rasterization.covariance_floor*pixelScale*pixelScale*detail.floorFactor();
    spark.preBlurAmount=native.rasterization.opacity_compensation?0:floor;
    spark.blurAmount=native.rasterization.opacity_compensation?floor:0;
   }
   sharpSpace.scale.setScalar(mOn&&meshMeta?meshMeta.frame_scale[fi]??1:1);
   // Over the mesh, splats (the fill) draw only where the mesh left the screen empty: torn edges and past the skirt.
   // A fill billboard standing behind a person would otherwise show over the sea or floor behind them when you move.
   {const pm=pxMat as any;if(pm&&pm.stencilWrite!==mOn){pm.stencilWrite=mOn;pm.stencilRef=0;pm.stencilFunc=T.EqualStencilFunc;pm.stencilFuncMask=3;pm.stencilWriteMask=0;pm.stencilFail=pm.stencilZFail=pm.stencilZPass=T.KeepStencilOp;pm.needsUpdate=true;}}
   updateAnalysis(on,fi,frac,now);
   {const px=pxOk&&(window as any).__memoPixel===true;const tu={...PIXEL_DEFAULTS,...((window as any).__memoPixelTune||{})},U=pxMat.uniforms;
    U.pixelMode.value=px?1:0;U.pixelClock.value=now/1000;U.pixelGrid.value=Math.max(2,Math.round(tu.grid*renderer.getPixelRatio()));U.pixelDrop.value=1-tu.density;U.pixelRim.value=tu.rim;
    U.pixelGrow.value=tu.grow;U.pixelFleck.value=tu.fleck;U.pixelSpeed.value=tu.speed;U.pixelGrade.value=tu.grade;
    pxOverlay.set(px,tu.vignette,tu.grain);if(px!==pxWas){pxWas=px;renderer.domElement.dataset.pixel=px?'1':'0';}}
   living?.tick(displayed,xrOn,mesh,environment);
   dissolve?.update(camera,mesh,environment,xrOn?-1:displayed);
   detail.render(scene,camera);if(xrOn)xrFlush();
   const ready=mOn?meshShown>=0:!!mesh&&spark.display.mapping.some(m=>m.node===mesh&&m.version===mesh!.version)&&(!loadEnvironment||!!environment&&spark.display.mapping.some(m=>m.node===environment&&m.version===environment!.version));if(ready&&(mOn||!spark.sorting))renderer.domElement.dataset.frame=String(mOn?meshShown:displayed);renderer.domElement.dataset.surface=mOn?'mesh':'splats';renderer.domElement.dataset.view=on?'analysis':'normal';
   frames++;if(now-last>1000){if(failed<0)onStats(`${Math.round(frames*1000/(now-last))} FPS · ${mOn?`depth mesh, ${dm!.triangles.toLocaleString()} triangles`:`${(mesh?.numSplats||0).toLocaleString()} Gaussians`} · frame ${(mOn?meshShown:displayed)+1}/${native.frames.length}${analysis?` · ${analysis.objects.length} objects understood`:''}${!mOn&&playback&&buffered<native.frames.length?` · buffered ${buffered}/${native.frames.length}`:''}`);frames=0;last=now;}
  });
  return()=>{alive=false;living?.dispose();dissolve?.dispose();detail.dispose();pxOverlay.dispose();delete (window as any).__memoDebug;environment?.dispose();imagined?.dispose();fillMesh?.dispose();dm?.dispose();pm?.dispose();renderer.setAnimationLoop(null);if(window.setTimeout!==origST)xrTimersOn(false);renderer.xr.removeEventListener('sessionstart',onXRStart);renderer.xr.removeEventListener('sessionend',onXREnd);renderer.xr.getSession()?.end();
   if((window as any).__memoXR===xrApi){delete (window as any).__memoXR;window.dispatchEvent(new CustomEvent('memo-xr',{detail:{supported:false,presenting:false}}));}
   window.dispatchEvent(new CustomEvent('memo-analysis',{detail:{on:false,seen:[],total:0}}));
   for(const t of tracks){(t.edges.material as T.Material).dispose();(t.fill.material as T.Material).dispose();t.tex.dispose();(t.label.material as T.Material).dispose();if(t.trail){t.trail.geometry.dispose();(t.trail.material as T.Material).dispose();}}
   boxGeo.dispose();edgeGeo.dispose();grid?.dispose();document.removeEventListener('fullscreenchange',resize);if(frameEl){frameEl.style.width='';frameEl.style.margin='';}
   window.removeEventListener('keydown',down);window.removeEventListener('keyup',up);observer.disconnect();controls.dispose();mesh?.dispose();spark.dispose();renderer.dispose();renderer.domElement.remove();};
 },[clip,quality,reset]);
 return <div ref={host} className="canvas"/>;
}
