import {useEffect,useRef,lazy,Suspense} from 'react';
import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {VRButton} from 'three/addons/webxr/VRButton.js';
import {Clip,interpolate,frameIndex} from './codec';
const MemoryViewer=lazy(()=>import('./MemoryViewer'));
import type {View} from './MemoryViewer';
import FullSplatViewer from './FullSplatViewer';
function PointViewer({clip,time,quality,onStats,reset}:{clip:Clip|null;time:React.RefObject<number>;quality:string;onStats:(v:string)=>void;reset:number}){
 const host=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  if(!host.current||!clip)return;
  const el=host.current,renderer=new T.WebGLRenderer({antialias:true});renderer.setPixelRatio(Math.min(devicePixelRatio,quality==='Compact'?1:2));renderer.xr.enabled=true;
  renderer.setClearColor('#000');el.appendChild(renderer.domElement);
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(clip.camera?.fov||55,1,.02,200);camera.position.fromArray(clip.camera?.position||[0,.5,4]);const controls=new OrbitControls(camera,renderer.domElement);controls.target.fromArray(clip.camera?.target||[0,0,-.4]);controls.enableDamping=true;
  let points=clip.gaussians.filter((_,i)=>i%(quality==='Compact'?3:1)===0);const n=points.length;
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(points.flatMap(p=>p.slice(0,3)),3));g.setAttribute('color',new T.Float32BufferAttribute(points.flatMap(p=>p.slice(6,9)),3));g.setAttribute('sigma',new T.Float32BufferAttribute(points.map(p=>Math.max(...p.slice(3,6))),1));g.setAttribute('opacity',new T.Float32BufferAttribute(points.map(p=>p[9]),1));g.setAttribute('group',new T.Float32BufferAttribute(points.map(p=>p[10]),1));g.setIndex(Array.from({length:n},(_,i)=>i));
  const originalCount=clip.source_gaussian_count||(clip.version===2&&clip.provenance.includes('official SHARP')?1179648:n);const densityScale=Math.min(12,Math.sqrt(originalCount/n));
  const moves=Array.from({length:16},()=>new T.Vector3());
  const m=new T.ShaderMaterial({transparent:true,depthWrite:false,vertexColors:true,uniforms:{focal:{value:500},densityScale:{value:densityScale},moves:{value:moves}},vertexShader:`attribute float sigma;attribute float opacity;attribute float group;uniform float focal;uniform float densityScale;uniform vec3 moves[16];varying vec3 c;varying float a;void main(){vec3 p=position+moves[int(clamp(group,0.,15.))];vec4 v=modelViewMatrix*vec4(p,1.);gl_Position=projectionMatrix*v;float pixelSigma=sigma*densityScale*focal/max(.02,-v.z);gl_PointSize=clamp(6.*sqrt(pixelSigma*pixelSigma+.3),1.,256.);c=color;a=opacity;}`,fragmentShader:`varying vec3 c;varying float a;void main(){vec2 p=(gl_PointCoord-.5)*6.;float r=dot(p,p);if(r>9.)discard;gl_FragColor=vec4(c,a*exp(-.5*r));}`});
  const object=new T.Points(g,m);object.frustumCulled=false;scene.add(object);
  let alive=true,displayed=0,pending=-1,failed=-1;
  const swap=(data:number[][])=>{
   points=data.filter((_,i)=>i%(quality==='Compact'?3:1)===0);
   if(points.length!==n)throw Error('Sequence frame Gaussian count changed');
   const values:{[name:string]:number[]}={position:points.flatMap(p=>p.slice(0,3)),color:points.flatMap(p=>p.slice(6,9)),sigma:points.map(p=>Math.max(...p.slice(3,6))),opacity:points.map(p=>p[9]),group:points.map(p=>p[10])};
   for(const [name,value]of Object.entries(values)){const a=g.getAttribute(name) as T.BufferAttribute;a.array.set(value);a.needsUpdate=true;}
   sortAt=0;
  };
  const vr=VRButton.createButton(renderer);el.appendChild(vr);
  const controller=renderer.xr.getController(0);controller.addEventListener('selectstart',()=>window.dispatchEvent(new Event('clip-toggle')));scene.add(controller);
  const resize=()=>{const w=el.clientWidth,h=el.clientHeight;renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix();m.uniforms.focal.value=h*renderer.getPixelRatio()/(2*Math.tan(T.MathUtils.degToRad(camera.fov/2)));};const observer=new ResizeObserver(resize);observer.observe(el);resize();
  let frames=0,last=performance.now(),sortAt=0;const keys=new Set<string>();const down=(e:KeyboardEvent)=>{if((e.target as HTMLElement).tagName==='INPUT')return;keys.add(e.key.toLowerCase());};const up=(e:KeyboardEvent)=>keys.delete(e.key.toLowerCase());window.addEventListener('keydown',down);window.addEventListener('keyup',up);
  renderer.setAnimationLoop(()=>{
   if(clip.frames&&clip.loadFrame){const wanted=frameIndex(clip.frames,time.current);if(wanted!==displayed&&pending<0&&wanted!==failed){pending=wanted;clip.loadFrame(wanted).then(data=>{if(alive){swap(data);displayed=wanted;failed=-1;}}).catch(e=>{failed=wanted;onStats('Frame loading failed: '+e);}).finally(()=>{pending=-1;});}const next=Math.min(clip.frames.length-1,wanted+1);void clip.loadFrame(next).catch(()=>{});}
   const now=performance.now();for(const tr of clip.tracks||[])if(tr.group>0&&tr.group<16)moves[tr.group].fromArray(interpolate(tr.keys,time.current));
   if(!renderer.xr.isPresenting){const direction=new T.Vector3();camera.getWorldDirection(direction);direction.y=0;direction.normalize();const right=new T.Vector3().crossVectors(direction,camera.up);const delta=direction.multiplyScalar((Number(keys.has('w'))-Number(keys.has('s')))*.025).addScaledVector(right,(Number(keys.has('d'))-Number(keys.has('a')))*.025);camera.position.add(delta);controls.target.add(delta);controls.update();}
   // Update only index order, leaving canonical attributes GPU resident.
   if(now-sortAt>150&&!renderer.xr.isPresenting){const view=new T.Matrix4().multiplyMatrices(camera.matrixWorldInverse,object.matrixWorld);const e=view.elements;const depth=(i:number)=>{const p=points[i],d=moves[Math.min(15,Math.max(0,p[10]|0))];return e[2]*(p[0]+d.x)+e[6]*(p[1]+d.y)+e[10]*(p[2]+d.z)+e[14];};const order=Array.from({length:n},(_,i)=>i).sort((a,b)=>depth(a)-depth(b));g.index!.array.set(order);g.index!.needsUpdate=true;sortAt=now;}
   renderer.render(scene,camera);renderer.domElement.dataset.frame=String(displayed);frames++;if(now-last>1000){onStats(`${Math.round(frames*1000/(now-last))} FPS · ${n.toLocaleString()} Gaussians${clip.frames?` · frame ${displayed+1}/${clip.frames.length}${pending>=0?' · buffering':''}`:''}`);frames=0;last=now;}
  });
  return ()=>{alive=false;renderer.setAnimationLoop(null);observer.disconnect();window.removeEventListener('keydown',down);window.removeEventListener('keyup',up);controls.dispose();g.dispose();m.dispose();renderer.dispose();vr.remove();renderer.domElement.remove();};
 },[clip,quality,reset]);
 return <div className="canvas" ref={host}>{!clip&&<div className="empty"/>}</div>;
}

export default function Viewer({view,...props}:Parameters<typeof PointViewer>[0]&{view:View}){if(props.clip?.fullSplat)return <FullSplatViewer source={props.clip.fullSplat} timing={props.clip.fullSplatTiming} time={props.time} reset={props.reset} onStats={props.onStats}/>;return props.clip?.native?<Suspense fallback={<div className="canvas"/>}><MemoryViewer {...props} clip={props.clip} view={view}/></Suspense>:<PointViewer {...props}/>;}

