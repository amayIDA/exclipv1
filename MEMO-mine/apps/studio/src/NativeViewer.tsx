import {useEffect,useRef} from 'react';
import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {XRControllerModelFactory} from 'three/addons/webxr/XRControllerModelFactory.js';
import {PackedSplats,SplatMesh,SparkRenderer,dyno} from '@sparkjsdev/spark';
import {Clip,frameIndex} from './codec';

const LOOKAHEAD=Number(new URLSearchParams(location.search).get('lookahead')||8);
export default function NativeViewer({clip,time,quality,onStats,reset}:{clip:Clip;time:React.RefObject<number>;quality:string;onStats:(v:string)=>void;reset:number}){
 const host=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  if(!host.current||!clip.native)return;
  const params=new URLSearchParams(location.search),diagnostic=params.get('diagnostic')==='alpha';
  const el=host.current,native=clip.native,renderer=new T.WebGLRenderer({antialias:false,alpha:diagnostic,preserveDrawingBuffer:diagnostic});
  renderer.setPixelRatio(Math.min(devicePixelRatio,quality==='Compact'?1:2));renderer.setClearColor(diagnostic?0:'#000',diagnostic?0:1);renderer.xr.enabled=true;el.appendChild(renderer.domElement);
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(native.fov||55,1,.01,1000);camera.position.set(0,0,0);
  // Fit the viewport to the recording's shape and zoom in slightly, so no empty background shows around the scene at the capture view.
  const aspect=Number((native as any).aspect)||0,frame=el.parentElement as HTMLElement|null;
  if(aspect>0&&!params.has('exact'))camera.zoom=1.08;
  const controls=new OrbitControls(camera,renderer.domElement);controls.target.set(0,0,-1);controls.enableDamping=true;if(!params.has('free')){controls.minAzimuthAngle=-.62;controls.maxAzimuthAngle=.62;controls.minPolarAngle=Math.PI/2-.5;controls.maxPolarAngle=Math.PI/2+.5;controls.dampingFactor=.08;}
  for(const axis of ['x','y','z'] as const){const delta=Number(params.get('d'+axis)||0);if(Number.isFinite(delta)&&Math.abs(delta)<=1){camera.position[axis]+=delta;controls.target[axis]+=delta;}}
  {const orbit=params.get('orbit');if(orbit){const[az,elv]=orbit.split(',').map(Number);const off=new T.Vector3().subVectors(camera.position,controls.target),sph=new T.Spherical().setFromVector3(off);sph.theta+=T.MathUtils.degToRad(az||0);sph.phi-=T.MathUtils.degToRad(elv||0);sph.makeSafe();camera.position.copy(controls.target).add(off.setFromSpherical(sph));}}
  let lastW=0;const keys=new Set<string>();const down=(e:KeyboardEvent)=>{if(['INPUT','SELECT','TEXTAREA'].includes((e.target as HTMLElement).tagName))return;const key=e.key.toLowerCase();keys.add(key);if(['w','a','s','d','q','e'].includes(key)){activeView='free';e.preventDefault();}};const up=(e:KeyboardEvent)=>keys.delete(e.key.toLowerCase());window.addEventListener('keydown',down);window.addEventListener('keyup',up);
  const spark=new SparkRenderer({renderer,preBlurAmount:0,blurAmount:.3,sortRadial:false});scene.add(spark);
  const load=(quality!=='Maximum'&&(clip as any).loadPlaybackFrame as typeof clip.loadNativeFrame)||clip.loadNativeFrame;const playback=load!==clip.loadNativeFrame;let buffered=0;
  // Playback-tier frames are small enough to hold in memory: buffer the whole clip so playback is not limited by loading.
  if(playback&&load)void (async()=>{await Promise.resolve();let next=0;const worker=async()=>{while(alive&&next<native.frames.length){const i=next++;try{await load(i);}catch{}buffered++;}};await Promise.all([worker(),worker(),worker()]);})();
  let applied=0;let mesh:SplatMesh|undefined,alive=true,displayed=-1,pending=-1,failed=-1,frames=0,settled=0,last=performance.now();
  let activeView=params.get('view')||'original';
  const setView=(id:string)=>{
   const view=clip.camera_views?.find(v=>v.id===id);if(!view)return;
   activeView=id;camera.position.fromArray(view.position);controls.target.fromArray(view.target);controls.update();
   settled=0;delete renderer.domElement.dataset.frame;
  };
  setView(activeView);
  const changeView=(e:Event)=>setView((e as CustomEvent<string>).detail);
  const freeView=()=>{activeView='free';};
  window.addEventListener('clip-camera',changeView);renderer.domElement.addEventListener('pointerdown',freeView);
  // ---- Atmosphere effects: sand dust, rain, and dissolving edges. Toggled from the viewer buttons.
  const fxNow=()=>((window as any).__clipFx||{dust:false,rain:false,dissolve:true}) as {dust:boolean;rain:boolean;dissolve:boolean;holo:boolean};
  const tanY=Math.tan(T.MathUtils.degToRad((native.fov||55)/2)),tanX=tanY*(aspect||1);
  const fxUniforms:any={uTime:{value:0},uScale:{value:600},uGround:{value:-1.4},uEd:{value:.55},uTwE:{value:.6},uEdDir:{value:new T.Vector2(0,0)}};
  const fxPoints=(count:number,vertexShader:string,fragmentShader:string,fill?:(i:number,p:Float32Array)=>void,colors?:Float32Array)=>{
   const g=new T.BufferGeometry(),p=new Float32Array(count*3),s=new Float32Array(count*4);
   for(let i=0;i<count;i++){if(fill)fill(i,p);else{p[i*3]=Math.random()*14-7;p[i*3+1]=Math.random()*3.4-1.7;p[i*3+2]=-(Math.random()*16+.6);}for(let k=0;k<4;k++)s[i*4+k]=Math.random();}
   g.setAttribute('position',new T.BufferAttribute(p,3));g.setAttribute('seed',new T.BufferAttribute(s,4));if(colors)g.setAttribute('tint',new T.BufferAttribute(colors,3));
   const pts=new T.Points(g,new T.ShaderMaterial({uniforms:fxUniforms,vertexShader,fragmentShader,transparent:true,depthTest:false,depthWrite:false}));
   pts.frustumCulled=false;pts.renderOrder=20;pts.visible=false;scene.add(pts);return pts;
  };
  const head='attribute vec4 seed;uniform float uTime;uniform float uScale;uniform float uGround;varying float vA;';
  const dust=fxPoints(9000,head+`void main(){vec3 p=position;
   float gust=.6+.4*sin(uTime*.35+seed.x*6.28);
   p.x+=uTime*(1.1+seed.y*1.4)*gust;p.z+=uTime*.25*(seed.z-.3);
   p.y=uGround+3.4*seed.w*seed.w+sin(uTime*(.6+seed.w)+seed.x*40.)*.12;
   p.x=mod(p.x+7.,14.)-7.;p.z=-(mod(-p.z,16.)+.6);p.x+=sin(uTime*1.3+seed.z*30.)*.08;
   vec4 mv=modelViewMatrix*vec4(p,1.);gl_Position=projectionMatrix*mv;float d=max(.3,-mv.z);
   gl_PointSize=clamp(uScale*(.02+.05*seed.z)/d,1.5,60.);
   vA=(.45+.5*seed.y)*smoothstep(.4,1.5,d)*(1.-smoothstep(11.,16.,d));}`,
   'varying float vA;void main(){vec2 c=gl_PointCoord-.5;float r=dot(c,c)*4.;if(r>1.)discard;gl_FragColor=vec4(.86,.74,.52,vA*(1.-r)*(1.-r));}');
  const haze=fxPoints(150,head+`void main(){vec3 p=position;
   p.x+=uTime*(.5+seed.y*.6)*(.7+.3*sin(uTime*.35+seed.x*6.28));p.y=uGround+.3+2.2*seed.w*seed.w+sin(uTime*.3+seed.x*20.)*.15;
   p.x=mod(p.x+7.,14.)-7.;p.z=-(mod(-p.z,14.)+1.5);
   vec4 mv=modelViewMatrix*vec4(p,1.);gl_Position=projectionMatrix*mv;float d=max(.5,-mv.z);
   gl_PointSize=clamp(uScale*(1.2+2.*seed.z)/d,4.,420.);
   vA=(.05+.06*seed.y)*smoothstep(1.,2.5,d)*(1.-smoothstep(11.,15.,d));}`,
   'varying float vA;void main(){vec2 c=gl_PointCoord-.5;float r=dot(c,c)*4.;if(r>1.)discard;gl_FragColor=vec4(.84,.72,.5,vA*exp(-r*3.));}');
  const rain=fxPoints(9000,head+`void main(){vec3 p=position;
   p.y-=uTime*(8.+4.*seed.y);p.x+=uTime*1.2;
   p.y=mod(p.y-uGround,5.5)+uGround;p.x=mod(p.x+7.,14.)-7.;
   vec4 mv=modelViewMatrix*vec4(p,1.);gl_Position=projectionMatrix*mv;float d=max(.3,-mv.z);
   gl_PointSize=clamp(uScale*(.22+.2*seed.w)/d,2.,90.);
   vA=.55*smoothstep(.3,1.2,d)*(1.-smoothstep(12.,16.,d));}`,
   'varying float vA;void main(){vec2 c=gl_PointCoord-.5;float a=smoothstep(.035,0.,abs(c.x-c.y*.13))*smoothstep(.5,.1,abs(c.y));if(a<.01)discard;gl_FragColor=vec4(.78,.85,.97,vA*a);}');
  const splash=fxPoints(1800,head+`varying float vP;void main(){vec3 p=position;
   float rate=1.2+seed.y,cyc=floor(uTime*rate+seed.x);vP=fract(uTime*rate+seed.x);
   p.x=mod(p.x+fract(sin(cyc*12.9898+seed.z*78.2)*43758.5)*14.+7.,14.)-7.;
   p.z=-(mod(-p.z+fract(sin(cyc*39.3+seed.w*11.1)*24634.6)*14.,14.)+.8);p.y=uGround+.02;
   vec4 mv=modelViewMatrix*vec4(p,1.);gl_Position=projectionMatrix*mv;float d=max(.3,-mv.z);
   gl_PointSize=clamp(uScale*(.05+.3*vP)/d,1.,60.);
   vA=(1.-vP)*.5*smoothstep(.5,1.5,d)*(1.-smoothstep(9.,14.,d));}`,
   'varying float vA;varying float vP;void main(){vec2 c=(gl_PointCoord-.5)*vec2(1.,2.6);float r=length(c)*2.;float a=smoothstep(.25,0.,abs(r-.75));if(a<.01)discard;gl_FragColor=vec4(.8,.87,.98,vA*a);}');
  let crumble:T.Points|undefined;
  // Edge particles are seeded from the outermost Gaussians of the first full frame, so they carry the scene's own colours.
  if(clip.loadNativeFrame)void clip.loadNativeFrame(0).then(data=>{
   if(!alive)return;const side=Math.round(Math.sqrt(data.length/8));if(side*side*8!==data.length||side<64)return;
   const half=(h:number)=>{const e=(h>>10)&31,m=h&1023,s=h&32768?-1:1;return e===0?s*m*2**-24:e===31?0:s*(1+m/1024)*2**(e-15);};
   const ring=Math.round(side*.06),pos:number[]=[],col:number[]=[],ys:number[]=[];
   for(let r=0;r<side;r++)for(let c=0;c<side;c++){
    const edge=Math.min(r,c,side-1-r,side-1-c);if(edge>=ring||Math.random()>1.1*(1-edge/ring)+.15)continue;
    const o=((r*side+c)*2+(Math.random()<.5?0:1))*4,w0=data[o],w1=data[o+1],w2=data[o+2],z=half(w2&65535);if(!(z>.05))continue;
    const x=half(w1&65535),y=half(w1>>>16);pos.push(x,-y,-z);col.push((w0&255)/255,(w0>>>8&255)/255,(w0>>>16&255)/255);if(r>side-ring)ys.push(y);
   }
   if(ys.length>20){ys.sort((a,b)=>a-b);fxUniforms.uGround.value=-ys[Math.floor(ys.length*.5)];}
   const n=pos.length/3;if(!n)return;
   crumble=fxPoints(n,head+`attribute vec3 tint;varying vec3 vC;uniform float uEd;uniform float uTwE;uniform vec2 uEdDir;void main(){
    float key=fract(seed.x*7.31+seed.y*3.17);
    float ph=fract(uTime*(.07+.12*seed.y)+seed.x),depth=-position.z;
    vec2 outv=normalize(position.xy+1e-4);vec2 drift=normalize(outv+uEdDir*.9+1e-4);
    float phi=ph*uTwE*(3.+4.*seed.w)*(seed.x>.5?1.:-1.);float cs=cos(phi),sn=sin(phi);vec2 dr=vec2(drift.x*cs-drift.y*sn,drift.x*sn+drift.y*cs);
    vec3 tg=vec3(-dr.y,dr.x,0.);float th=seed.z*6.283+ph*(3.+8.*seed.w)*uTwE*(seed.x>.5?1.:-1.);float rad=(.03+.16*seed.w)*depth*ph*(.2+uTwE*1.4);
    vec3 p=position+vec3(dr,0.)*ph*depth*(.1+.34*seed.z)+(tg*cos(th)+vec3(0.,0.,1.)*sin(th))*rad;p.y+=ph*ph*depth*.05;
    vec4 mv=modelViewMatrix*vec4(p,1.);gl_Position=projectionMatrix*mv;float d=max(.2,-mv.z);
    gl_PointSize=key>uEd?0.:clamp(uScale*depth*.0055*(1.-ph*.6)/d,1.2,10.);
    vA=key>uEd?0.:pow(1.-ph,1.3)*smoothstep(0.,.06,ph)*.9;vC=tint*1.1;}`,
    'varying float vA;varying vec3 vC;void main(){vec2 c=gl_PointCoord-.5;float r=dot(c,c)*4.;if(r>1.)discard;gl_FragColor=vec4(vC,vA*(1.-r));}',
    (i,p)=>{p[i*3]=pos[i*3];p[i*3+1]=pos[i*3+1];p[i*3+2]=pos[i*3+2];},new Float32Array(col));
  }).catch(()=>{});
  // With "Dissolve" on, the outer few percent of the scene is eroded with noise so the edge breaks up instead of ending in a hard line.
  // Dissolve (edge erosion) and "grazing shaping": splats seen far more obliquely than in the capture view are thinned and de-stretched,
  // so orbiting away does not turn the ground into long streaks. Both run in one world modifier.
  const disU=dyno.dynoFloat(fxNow().dissolve?1:0);
  const sandU=dyno.dynoFloat(0),rainU=dyno.dynoFloat(0),timeU=dyno.dynoFloat(0);let fxWas=false;const dU=dyno.dynoFloat(0),cxU=dyno.dynoFloat(0),hwU=dyno.dynoFloat(1),memU=dyno.dynoFloat(0),holoU=dyno.dynoFloat(0),dxU=dyno.dynoFloat(-1),dyU=dyno.dynoFloat(0),cyU=dyno.dynoFloat(0),hdU=dyno.dynoFloat(1),tintU=dyno.dynoVec3(new T.Vector3(1.05,.98,.88));const camU=dyno.dynoVec3(new T.Vector3());const grazeU=dyno.dynoFloat(params.has('nograze')?0:1);
  const makeErode=(mx=1,my=1,people=false)=>aspect>0?dyno.dynoBlock({gsplat:dyno.Gsplat},{gsplat:dyno.Gsplat},({gsplat})=>{
   const d=new dyno.Dyno({inTypes:{gsplat:dyno.Gsplat,cam:'vec3',graze:'float',dis:'float',sand:'float',rain:'float',time:'float',dd:'float',cx:'float',hw:'float',mem:'float',holo:'float',dx:'float',dy:'float',cy:'float',hd:'float',tint:'vec3'},outTypes:{gsplat:dyno.Gsplat},statements:({inputs,outputs})=>[
    `${outputs.gsplat} = ${inputs.gsplat};`,
    `float depthE = -${outputs.gsplat}.center.z;`,
    `float edgeE = max(abs(${outputs.gsplat}.center.x) / (depthE * ${(tanX*mx).toFixed(8)}), abs(${outputs.gsplat}.center.y) / (depthE * ${(tanY*my).toFixed(8)}));`,
    `float noiseE = fract(sin(dot(floor(${outputs.gsplat}.center.xy / depthE * 160.0), vec2(12.9898, 78.233))) * 43758.5453);`,
    `if(${inputs.dis} > 0.5 && depthE > 0.0 && noiseE < smoothstep(0.84, 1.0, edgeE)) { ${outputs.gsplat}.rgba.a = 0.0; }`,
    `if(${inputs.graze} > 0.5) {`,
    `  vec3 nE = normalize(quatVec(${inputs.gsplat}.quaternion, vec3(0.0, 0.0, 1.0)));`,
    `  vec3 pE = ${inputs.gsplat}.center;`,
    `  float dv = abs(dot(nE, normalize(pE - ${inputs.cam})));`,
    `  float dc = max(abs(dot(nE, normalize(pE))), 0.06);`,
    `  float rE = clamp(dv / dc, 0.0, 1.5);`,
    `  float obl = 1.0 - smoothstep(0.25, 0.85, rE);`,
    `  ${outputs.gsplat}.rgba.a *= mix(1.0, 0.45, obl);`,
    `  vec3 sE = ${inputs.gsplat}.scales; float lo = min(sE.x, sE.y);`,
    `  float cap = mix(12.0, 2.5, obl) * lo;`,
    `  ${outputs.gsplat}.scales = vec3(min(sE.x, cap), min(sE.y, cap), sE.z);`,
    `}`,
    ...(people?[
    `float lumP = dot(${outputs.gsplat}.rgba.rgb, vec3(0.3, 0.59, 0.11));`,
    `if(${inputs.sand} > 0.5) {`,
    `  float eP = 0.5 + 0.5 * ((${outputs.gsplat}.center.x - ${inputs.cx}) * ${inputs.dx} + (${outputs.gsplat}.center.y - ${inputs.cy}) * ${inputs.dy}) / max(${inputs.hd}, 0.05);`,
    `  vec3 cellP = floor(${outputs.gsplat}.center * 46.0);`,
    `  float nP = fract(sin(dot(cellP, vec3(12.9898, 78.233, 37.719))) * 43758.5453);`,
    `  float fP = eP + 0.38 * (nP - 0.5) - (1.0 - ${inputs.dd});`,
    `  ${outputs.gsplat}.rgba.a *= 1.0 - smoothstep(-0.02, 0.06, fP);`,
    `  float bandP = smoothstep(-0.32, 0.0, fP);`,
    `  ${outputs.gsplat}.scales *= mix(1.0, 0.5, bandP);`,
    `  ${outputs.gsplat}.rgba.rgb = mix(${outputs.gsplat}.rgba.rgb, vec3(0.9, 0.75, 0.55) * (lumP * 1.1 + 0.15), 0.28 * bandP);`,
    `}`,
    `if(${inputs.holo} > 0.5) {`,
    `  float tH = ${inputs.time}; float yH = ${outputs.gsplat}.center.y; float bandH = floor(yH * 26.0);`,
    `  float burst = step(0.94, fract(sin(bandH * 91.7 + floor(tH * 7.0) * 13.1) * 43758.5453));`,
    `  ${outputs.gsplat}.center.xy += vec2(${inputs.dx}, ${inputs.dy}) * burst * (fract(sin(bandH * 7.3 + tH) * 999.0) + 0.3) * 0.22;`,
    `  float sl = 0.5 + 0.5 * step(0.0, sin(yH * 190.0 - tH * 2.2));`,
    `  float sw = exp(-pow((fract(yH * 0.45 + tH * 0.2) - 0.5) * 12.0, 2.0));`,
    `  vec3 baseH = vec3(0.08, 0.82, 1.0) * (lumP * 1.5 + 0.12);`,
    `  ${outputs.gsplat}.rgba.rgb = mix(baseH, vec3(0.85, 1.0, 1.0), sw * 0.75);`,
    `  ${outputs.gsplat}.rgba.a *= sl * (0.72 + 0.28 * sin(tH * 31.0 + floor(tH * 3.0) * 5.0)) * 0.9;`,
    `  ${outputs.gsplat}.scales *= 0.85;`,
    `}`,
    `if(${inputs.rain} > 0.5 && ${inputs.holo} < 0.5) {`,
    `  ${outputs.gsplat}.rgba.rgb = mix(${outputs.gsplat}.rgba.rgb, vec3(lumP) * vec3(0.82, 0.92, 1.06), 0.4) * 0.94;`,
    `}`]:[
    `float lumE = dot(${outputs.gsplat}.rgba.rgb, vec3(0.3, 0.59, 0.11));`,
    `${outputs.gsplat}.rgba.rgb = mix(${outputs.gsplat}.rgba.rgb, vec3(lumE) * ${inputs.tint}, 0.55 * ${inputs.mem}) * (1.0 - 0.42 * ${inputs.mem});`
    ])
   ]});
   return {gsplat:d.apply({gsplat,cam:camU,graze:grazeU,dis:disU,sand:sandU,rain:rainU,time:timeU,dd:dU,cx:cxU,hw:hdU,mem:memU,holo:holoU,dx:dxU,dy:dyU,cy:cyU,hd:hdU,tint:tintU}).gsplat};
  }):undefined;
  const erode=makeErode(1,1,true);
  // Spatial layers: the environment is one static splat fused from every frame; the per-frame splats are only the moving subjects.
  let envMesh:SplatMesh|undefined;const loadEnv=(clip as any).loadEnvironment as (()=>Promise<Uint32Array>)|undefined;let envWait=playback&&!!loadEnv;
  if(playback&&loadEnv)void (async()=>{try{const data=await loadEnv();if(!alive)return;const count=data.length/4;const packed=new PackedSplats({maxSplats:count});packed.ensureSplats(count).set(data);packed.numSplats=count;packed.needsUpdate=true;await packed.initialized;
   const envErode=makeErode();const em=new SplatMesh(envErode?{packedSplats:packed,worldModifiers:[envErode]}:{packedSplats:packed});await em.initialized;if(!alive){em.dispose();return;}em.quaternion.set(1,0,0,0);em.renderOrder=-1;scene.add(em);envMesh=em;}catch(e){console.error('environment layer failed',e);}envWait=false;})();
  // Unseen sides: generated backs of objects (complete_objects.py), already pruned to what no camera saw. Static, world space, switchable.
  let imMesh:SplatMesh|undefined;const loadIm=(clip as any).loadImagined as (()=>Promise<Uint32Array>)|undefined;
  if(playback&&loadIm)void (async()=>{try{const data=await loadIm();if(!alive||!data.length)return;const count=data.length/4;const packed=new PackedSplats({maxSplats:count});packed.ensureSplats(count).set(data);packed.numSplats=count;packed.needsUpdate=true;await packed.initialized;
   const im=new SplatMesh({packedSplats:packed});await im.initialized;if(!alive){im.dispose();return;}im.quaternion.set(1,0,0,0);im.renderOrder=-1;im.visible=(window as any).__clipFx?.imagined!==false;scene.add(im);imMesh=im;renderer.domElement.dataset.imagined=String(count);}catch(e){console.error('unseen-sides layer failed',e);}})();
  let inferred:SplatMesh|undefined;const completion=native.completion;
  let completionReady=!completion||clip.completion_enabled===false||params.has('no-completion');
  if(!completionReady&&completion&&clip.loadCompletion){
   void clip.loadCompletion().then(async data=>{
    if(!alive)return;
    const packed=new PackedSplats({maxSplats:completion.count});packed.ensureSplats(completion.count).set(data);packed.numSplats=completion.count;packed.needsUpdate=true;
    const protect=new dyno.Dyno({inTypes:{gsplat:dyno.Gsplat},outTypes:{gsplat:dyno.Gsplat},statements:({inputs,outputs})=>[
     `${outputs.gsplat} = ${inputs.gsplat};`,
     `float depth = -${outputs.gsplat}.center.z;`,
     `float radius = 3.0 * max(${outputs.gsplat}.scales.x, max(${outputs.gsplat}.scales.y, ${outputs.gsplat}.scales.z));`,
     `if(depth > 0.0 && abs(${outputs.gsplat}.center.x) <= depth * ${completion.tan_x.toFixed(10)} + radius && abs(${outputs.gsplat}.center.y) <= depth * ${completion.tan_y.toFixed(10)} + radius) { ${outputs.gsplat}.rgba.a = 0.0; }`
    ]});
    const layer=new SplatMesh({packedSplats:packed,worldModifiers:[protect]});await layer.initialized;
    if(!alive){layer.dispose();return;}inferred=layer;scene.add(layer);completionReady=true;
   }).catch(e=>{completionReady=true;renderer.domElement.dataset.ai='error';onStats('AI completion loading failed: '+e);});
  }

  // ---- Particle system (sand dust / hologram / rain). The subjects' splats dissolve along the wind direction (see makeErode); each frame the dissolving region emits grains that
  // ---- keep their birth position and drift/fade in closed form, so motion leaves a real trail. Stateless: a ring of PL frame-batches, one draw call.
  const f32=new Float32Array(1),u32=new Uint32Array(f32.buffer),H2F=new Float32Array(65536);for(let h=0;h<65536;h++){const e=(h>>10)&31,m=h&1023,sg=(h&0x8000)?-1:1;H2F[h]=e===0?sg*m*5.960464477539063e-8:e===31?sg*65504:sg*Math.pow(2,e-15)*(1+m/1024);}void u32;void f32;
  const fxpAll=()=>((window as any).__clipFxp||{dust:{d:55,a:180,t:30},holo:{d:55,a:90,t:30},rain:{d:55,a:270,t:30},edges:{d:55,a:90,t:60}}) as Record<string,{d:number;a:number;t:number}>;
  const PL=36,PS=6000,PN=PL*PS,FPS_=30.044;let pSlot=0,pCx=0,pCy=0,pHw=1,pHh=1,pInit=false;
  const pPos=new Float32Array(PN*3),pCol=new Float32Array(PN*3),pRnd=new Float32Array(PN*4),pKey=new Float32Array(PN),pBirth=new Float32Array(PN).fill(-1e5);
  for(let i=0;i<PN*4;i++)pRnd[i]=Math.random();for(let i=0;i<PN;i++)pKey[i]=Math.random();
  const pGeo=new T.BufferGeometry();pGeo.setAttribute('position',new T.BufferAttribute(pPos,3));pGeo.setAttribute('aCol',new T.BufferAttribute(pCol,3));pGeo.setAttribute('aRnd',new T.BufferAttribute(pRnd,4));pGeo.setAttribute('aKey',new T.BufferAttribute(pKey,1));pGeo.setAttribute('aBirth',new T.BufferAttribute(pBirth,1));
  const pUni={uNow:{value:0},uTime:{value:0},uScale:{value:600},uLife:{value:1.6},uMode:{value:0},uRes:{value:new T.Vector2(1,1)},uDir:{value:new T.Vector2(-1,0)},uDens:{value:.5},uTw:{value:.3}};
  const pFS=`varying vec3 vCol; varying float vA; varying vec2 vDir; varying float vL; varying float vW; varying float vSq;
   void main(){ vec2 c = gl_PointCoord; vec2 p = vec2(c.x * 2.0 - 1.0, 1.0 - c.y * 2.0); float u = dot(p, vDir); float v = dot(p, vec2(-vDir.y, vDir.x));
    float g = exp(-(u * u / (vL * vL) + v * v / (vW * vW)) * 2.4); if(vSq > 0.5){ g = (max(abs(u) / vL, abs(v) / vW) < 0.85 ? 1.0 : 0.0); }
    gl_FragColor = vec4(vCol, vA * g); if(gl_FragColor.a < 0.01) discard; }`;
  const pVS=`attribute vec3 aCol; attribute vec4 aRnd; attribute float aKey; attribute float aBirth; uniform float uNow, uTime, uScale, uLife, uMode, uDens, uTw; uniform vec2 uRes, uDir;
   varying vec3 vCol; varying float vA; varying vec2 vDir; varying float vL; varying float vW; varying float vSq;
   vec3 disp(float age, vec3 p0, vec4 r){ float a = age / uLife; vec3 d;
    if(uMode < 0.5){ vec3 wind = normalize(vec3(uDir, 0.12)); float sp = 0.10 + 0.75 * r.x * r.x; d = wind * sp * age * (0.4 + 1.2 * a);
     vec3 q = p0 * 2.2 + vec3(0.0, uTime * 0.15, 0.0); float tw = 0.06 + 0.3 * uTw;
     d += vec3(sin(q.y * 2.1 + r.y * 6.28) + cos(q.z * 1.7 + r.z * 6.28), sin(q.z * 2.3 + r.z * 6.28) + cos(q.x * 1.9 + r.y * 6.28), sin(q.x * 1.6 + r.x * 6.28) + cos(q.y * 1.4)) * tw * a * (0.3 + r.w);
     float th = age * (2.0 + 5.0 * r.z) * uTw * 3.0 + r.y * 6.28; vec2 nrm = vec2(-uDir.y, uDir.x); d.xy += nrm * sin(th) * 0.10 * uTw * a * (0.5 + r.w);
    } else if(uMode < 1.5){ d = vec3(uDir * (1.2 * age + 5.0 * age * age) * (0.6 + 0.8 * r.x), 0.0); d.x += 0.04 * sin(r.y * 6.28); }
    else { d = vec3(uDir, 0.0) * (0.12 + 0.5 * r.x) * age; d.x += 0.02 * sin(age * 9.0 + r.y * 6.28) * uTw; }
    return d; }
   void main(){ float age = uNow - aBirth; if(aKey > uDens || age < 0.0 || age > uLife){ gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; vA = 0.0; vCol = vec3(0.0); vDir = vec2(1.0, 0.0); vL = 1.0; vW = 1.0; vSq = 0.0; return; }
    float a = age / uLife; vec3 pb = position; if(uMode > 1.5) pb = floor(pb / 0.022 + 0.5) * 0.022;
    vec3 p = pb + disp(age, position, aRnd); vec3 p2 = pb + disp(age + 0.05, position, aRnd);
    vec4 c1 = projectionMatrix * viewMatrix * vec4(p, 1.0); vec4 c2 = projectionMatrix * viewMatrix * vec4(p2, 1.0);
    vec2 dv = (c2.xy / c2.w - c1.xy / c1.w) * uRes * 0.5; float st = length(dv); vDir = st > 1e-3 ? dv / st : vec2(1.0, 0.0);
    float depth = max(c1.w, 0.1); float baseW = uMode > 1.5 ? mix(0.006, 0.014, pow(aRnd.w, 2.0)) : mix(0.005, 0.02, pow(aRnd.w, 3.0)); float basePx = max(baseW * uScale / depth, 1.2);
    float streak = uMode > 1.5 ? 0.0 : min(st * (uMode > 0.5 ? 0.8 : 1.1), 26.0); float halfLen = 0.5 * streak + 0.5 * basePx; float halfW = 0.5 * basePx;
    float size = clamp(2.0 * max(halfLen, halfW) * 1.6, 2.0, 48.0); vL = max(halfLen / (size * 0.5), 0.05); vW = max(halfW / (size * 0.5), 0.05); vSq = uMode > 1.5 ? 1.0 : 0.0;
    float lum = dot(aCol, vec3(0.3, 0.59, 0.11));
    if(uMode < 0.5) vCol = mix(aCol * 1.1, vec3(0.92, 0.78, 0.58) * (lum + 0.25), 0.3); else if(uMode < 1.5) vCol = mix(aCol, vec3(0.78, 0.88, 1.0), 0.5); else vCol = vec3(0.30, 0.95, 1.0) * (0.55 + 1.1 * lum);
    float fl = uMode > 1.5 ? (0.45 + 0.55 * step(0.0, sin(uTime * 23.0 + aRnd.y * 40.0))) : 1.0;
    vA = pow(1.0 - a, 1.4) * smoothstep(0.0, 0.04, age) * (uMode > 0.5 && uMode < 1.5 ? 0.28 : 0.7) * fl;
    gl_Position = c1; gl_PointSize = size; }`;
  const pts=new T.Points(pGeo,new T.ShaderMaterial({uniforms:pUni,vertexShader:pVS,fragmentShader:pFS,transparent:true,depthTest:false,depthWrite:false}));pts.frustumCulled=false;pts.renderOrder=20;pts.visible=false;scene.add(pts);
  // Rain volume around the subjects (closed-form falling streaks).
  const RN=5000,rPos=new Float32Array(RN*3),rRnd=new Float32Array(RN*4);for(let i=0;i<RN;i++){rPos[i*3]=(Math.random()-.5)*7;rPos[i*3+1]=0;rPos[i*3+2]=-1.5-Math.random()*10;for(let k=0;k<4;k++)rRnd[i*4+k]=Math.random();}
  const rGeo=new T.BufferGeometry();rGeo.setAttribute('position',new T.BufferAttribute(rPos,3));rGeo.setAttribute('aRnd',new T.BufferAttribute(rRnd,4));
  const rVS=`attribute vec4 aRnd; uniform float uTime, uScale, uDens; uniform vec2 uRes, uDir; varying vec3 vCol; varying float vA; varying vec2 vDir; varying float vL; varying float vW; varying float vSq;
   void main(){ vSq = 0.0; vec3 p = position; float sp = 5.5 + 3.0 * aRnd.x; float s = mod(uTime * sp + aRnd.y * 4.2, 4.2); p.xy += uDir * (s - 2.1); p.y += 0.3; p.x += 0.15 * sin(aRnd.z * 20.0);
    vec3 p2 = p - vec3(uDir, 0.0) * 0.32; vec4 c1 = projectionMatrix * viewMatrix * vec4(p, 1.0); vec4 c2 = projectionMatrix * viewMatrix * vec4(p2, 1.0);
    vec2 dv = (c2.xy / c2.w - c1.xy / c1.w) * uRes * 0.5; float st = length(dv); vDir = st > 1e-3 ? dv / st : vec2(0.0, 1.0);
    float depth = max(c1.w, 0.1); float basePx = max(0.012 * uScale / depth, 1.0); float halfLen = 0.5 * min(st, 80.0) + 0.5 * basePx; float halfW = 0.5 * basePx;
    float size = clamp(2.0 * max(halfLen, halfW) * 1.6, 2.0, 96.0); vL = max(halfLen / (size * 0.5), 0.05); vW = max(halfW / (size * 0.5), 0.05);
    vCol = vec3(0.78, 0.88, 1.0); vA = aRnd.z > uDens ? 0.0 : 0.22 * (0.4 + 0.6 * aRnd.w); gl_Position = c1; gl_PointSize = size; }`;
  const rUni={uTime:pUni.uTime,uScale:pUni.uScale,uRes:pUni.uRes,uDir:pUni.uDir,uDens:pUni.uDens};
  const rain3=new T.Points(rGeo,new T.ShaderMaterial({uniforms:rUni,vertexShader:rVS,fragmentShader:pFS,transparent:true,depthTest:false,depthWrite:false}));rain3.frustumCulled=false;rain3.renderOrder=19;rain3.visible=false;scene.add(rain3);
  // Memory grade overlay: vignette + film grain, faded in with the effects.
  const ov=document.createElement('div');ov.style.cssText="position:absolute;inset:0;pointer-events:none;z-index:1;opacity:0;transition:opacity .8s;background:radial-gradient(ellipse at 50% 55%,rgba(0,0,0,0) 38%,rgba(4,6,10,.62) 100%)";
  const gr=document.createElement('div');gr.style.cssText="position:absolute;inset:0;opacity:.16;mix-blend-mode:overlay;background-image:url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2'/></filter><rect width='160' height='160' filter='url(%23n)'/></svg>\")";ov.appendChild(gr);el.appendChild(ov);
  const activeMode=(f:{dust:boolean;rain:boolean;holo?:boolean})=>f.dust?0:f.holo?2:f.rain?1:-1;
  const dirOf=(deg:number)=>[Math.cos(deg*Math.PI/180),Math.sin(deg*Math.PI/180)];
  const emitParticles=(index:number,data:Uint32Array)=>{
   const f=fxNow() as any,mode=activeMode(f);if(mode<0)return;const n=data.length/4;let sx=0,sxx=0,sy=0,syy=0,c=0;
   for(let r=0;r<n;r+=3){if((data[r*4]>>>24)===0)continue;const x=H2F[data[r*4+1]&0xffff],y=-H2F[data[r*4+1]>>>16];sx+=x;sxx+=x*x;sy+=y;syy+=y*y;c++;}
   if(c<50)return;const mx=sx/c,my=sy/c,sdx=Math.sqrt(Math.max(sxx/c-mx*mx,1e-6)),sdy=Math.sqrt(Math.max(syy/c-my*my,1e-6));
   pCx=pInit?pCx*.8+mx*.2:mx;pCy=pInit?pCy*.8+my*.2:my;pHw=pInit?pHw*.8+2.0*sdx*.2:2.0*sdx;pHh=pInit?pHh*.8+2.0*sdy*.2:2.0*sdy;pInit=true;
   const [dx,dy]=dirOf(fxpAll()[mode===0?'dust':mode===2?'holo':'rain'].a),hd=Math.max(Math.abs(dx)*pHw+Math.abs(dy)*pHh,.05);
   const cand:number[]=[],thr=(1-dU.value)-0.3;
   for(let r=0;r<n;r++){if((data[r*4]>>>24)===0)continue;if(mode===0){const e=0.5+0.5*((H2F[data[r*4+1]&0xffff]-pCx)*dx+(-H2F[data[r*4+1]>>>16]-pCy)*dy)/hd;if(e<=thr)continue;}cand.push(r);}
   if(!cand.length)return;const slot=pSlot++%PL,base=slot*PS,step=cand.length/PS,ts=(native.frames[index] as any)?.timestamp??index/FPS_;
   for(let k=0;k<PS;k++){const r=cand[Math.min(cand.length-1,Math.floor((k+Math.random())*step))],w0=data[r*4],w1=data[r*4+1],w2=data[r*4+2],i=base+k;
    pPos[i*3]=H2F[w1&0xffff];pPos[i*3+1]=-H2F[w1>>>16];pPos[i*3+2]=-H2F[w2&0xffff];
    pCol[i*3]=(w0&255)/255;pCol[i*3+1]=((w0>>>8)&255)/255;pCol[i*3+2]=((w0>>>16)&255)/255;pBirth[i]=ts;}
   (pGeo.attributes.position as T.BufferAttribute).needsUpdate=true;(pGeo.attributes.aCol as T.BufferAttribute).needsUpdate=true;(pGeo.attributes.aBirth as T.BufferAttribute).needsUpdate=true;
  };
  let pLast=performance.now();const tintTarget=new T.Vector3(1.05,.98,.88);
  const particleTick=(f:{dust:boolean;rain:boolean;holo?:boolean})=>{
   const nw=performance.now(),dt=Math.min(.1,(nw-pLast)/1000);pLast=nw;const mode=activeMode(f),on=mode>=0||!!f.rain,P=fxpAll();
   const key=mode===0?'dust':mode===2?'holo':'rain',pr=P[key]||P.dust,[dx,dy]=dirOf(pr.a);
   pts.visible=mode>=0;rain3.visible=!!f.rain&&mode!==0&&mode!==2;pUni.uNow.value=time.current;pUni.uTime.value=nw/1000;pUni.uScale.value=renderer.domElement.height*camera.zoom/(2*tanY);pUni.uRes.value.set(renderer.domElement.width,renderer.domElement.height);
   pUni.uMode.value=Math.max(mode,0);pUni.uLife.value=mode===0?1.3:mode===2?1.1:0.7;pUni.uDir.value.set(dx,dy);pUni.uDens.value=Math.min(1,pr.d/100);pUni.uTw.value=pr.t/100;
   const dT=f.dust?0.3+0.4*(P.dust.d/100)+0.05*Math.sin(nw/1000*.7):0,mT=0,d0=dU.value,m0=memU.value;dU.value+=(dT-d0)*Math.min(1,dt*2);memU.value+=(mT-m0)*Math.min(1,dt*2.5);
   const hd=Math.max(Math.abs(dx)*pHw+Math.abs(dy)*pHh,.05);cxU.value=pCx;cyU.value=pCy;dxU.value=dx;dyU.value=dy;hdU.value=hd;holoU.value=f.holo&&!f.dust?1:0;
   if(f.dust)tintTarget.set(1.05,.98,.88);else if(f.holo)tintTarget.set(.45,.85,1.15);else tintTarget.set(.9,1,1.1);
   const tv=tintU.value as T.Vector3,tdist=tv.distanceTo(tintTarget);tv.lerp(tintTarget,Math.min(1,dt*3));
   if(Math.abs(memU.value-m0)>1e-4||tdist>2e-3)envMesh?.updateVersion();ov.style.opacity='0';if(imMesh)imMesh.visible=(f as any).imagined!==false;
  };
  const disposeParticles=()=>{scene.remove(pts);pGeo.dispose();(pts.material as T.Material).dispose();scene.remove(rain3);rGeo.dispose();(rain3.material as T.Material).dispose();ov.remove();};
  const apply=async(index:number)=>{
   let next:SplatMesh;
   if(native.ply_url){next=new SplatMesh({url:native.ply_url});await next.initialized;}
   else{
    const D=renderer.domElement.dataset;D.stage='load '+index;const data=await load!(index);D.stage='loaded '+index;
    if(!alive)return;
    if((clip as any).layered||(native as any).layers)emitParticles(index,data);
    if(mesh?.packedSplats&&mesh.packedSplats.packedArray&&mesh.packedSplats.packedArray.length>=data.length){
     mesh.packedSplats.packedArray.set(data);mesh.packedSplats.needsUpdate=true;mesh.packedSplats.prepareFetchSplat();mesh.updateVersion();displayed=index;applied++;renderer.domElement.dataset.applied=String(applied);settled=0;return;
    }
    const count=data.length/4;
    const packed=new PackedSplats({maxSplats:count});packed.ensureSplats(count).set(data);packed.numSplats=count;packed.needsUpdate=true;D.stage='packed '+index;await packed.initialized;D.stage='mesh '+index;
    next=new SplatMesh(erode?{packedSplats:packed,worldModifiers:[erode]}:{packedSplats:packed});await next.initialized;D.stage='ready '+index;
   }
   if(!alive){next.dispose();return;}
   next.quaternion.set(1,0,0,0); // Official SHARP OpenCV coordinates -> viewer.
   if(mesh){scene.remove(mesh);mesh.dispose();}mesh=next;scene.add(mesh);displayed=index;settled=0;
  };
  const resize=()=>{if(aspect>0&&frame&&frame.parentElement&&!document.fullscreenElement&&!params.has('exact')){frame.style.width=Math.min(frame.parentElement.clientWidth,Math.round(frame.clientHeight*aspect))+'px';frame.style.margin='0 auto';}else if(frame&&document.fullscreenElement){frame.style.width='';}renderer.setSize(el.clientWidth,el.clientHeight);camera.aspect=el.clientWidth/el.clientHeight;camera.updateProjectionMatrix();};const observer=new ResizeObserver(resize);observer.observe(el);resize();document.addEventListener('fullscreenchange',resize);
  // ---- VR (WebXR, e.g. Meta Quest browser over https): headset gives 6DOF; controllers walk, fly and turn.
  // The camera sits in a rig; entering VR puts the rig where the desktop camera was, so you start in the same spot.
  const rig=new T.Group();scene.add(rig);rig.add(camera);renderer.xr.setReferenceSpaceType('local');try{renderer.xr.setFoveation(1);}catch{}
  const xrApi:any={supported:false,presenting:false,enter:async()=>{const xr=(navigator as any).xr;if(!xr||renderer.xr.isPresenting)return;
    // splats are fill-rate bound: render VR at a reduced eye resolution (?vrscale=0.4..1, default 0.7)
    const vs=Math.min(1,Math.max(.4,parseFloat(params.get('vrscale')||'0.7')||.7));renderer.xr.setFramebufferScaleFactor(vs);
    const s=await xr.requestSession('immersive-vr',{optionalFeatures:['local-floor','hand-tracking']});await renderer.xr.setSession(s);},
   exit:()=>{renderer.xr.getSession()?.end();}};
  const xrEmit=()=>window.dispatchEvent(new CustomEvent('memo-xr',{detail:{supported:xrApi.supported,presenting:xrApi.presenting}}));(window as any).__memoXR=xrApi;
  {const xr=(navigator as any).xr;if(xr)xr.isSessionSupported('immersive-vr').then((ok:boolean)=>{xrApi.supported=!!ok;xrEmit();}).catch(()=>{});}
  // During VR the Quest hides the 2D page and throttles its timers to about once a second. Spark (sorting, GPU
  // read-back polling) and three.js run on short timers, so the moving layer stalled while the headset loop kept
  // drawing. In VR short timers are queued here instead and run from the headset's frame loop.
  const xrTimers=new Map<number,{fn:(...a:any[])=>void,at:number,args:any[]}>();let xrTid=1e9;const origST=window.setTimeout,origCT=window.clearTimeout;
  const xrTimersOn=(on:boolean)=>{if(on){(window as any).setTimeout=(fn:any,ms=0,...a:any[])=>{if(typeof fn!=='function'||ms>50)return origST(fn,ms,...a);const id=++xrTid;xrTimers.set(id,{fn,at:performance.now()+(ms||0),args:a});return id;};
    (window as any).clearTimeout=(id:any)=>{if(!xrTimers.delete(id))origCT(id);};}
   else{window.setTimeout=origST;window.clearTimeout=origCT;for(const [id,t] of [...xrTimers]){xrTimers.delete(id);origST(()=>t.fn(...t.args),0);}}};
  const xrFlush=()=>{if(!xrTimers.size)return;const now=performance.now();for(const [id,t] of [...xrTimers])if(t.at<=now){xrTimers.delete(id);try{t.fn(...t.args);}catch(e){console.error(e);}}};
  let xrStartAt=0,xrBeat=0,xrFrames=0,xrSaved:{sd:number,ma:number,pr:number,si:number}|null=null;  let saved:{p:T.Vector3,q:T.Quaternion,view:string}|null=null;
  const onXRStart=()=>{saved={p:camera.position.clone(),q:camera.quaternion.clone(),view:activeView};activeView='free';
   const e=new T.Euler().setFromQuaternion(camera.quaternion,'YXZ');rig.position.copy(camera.position);rig.rotation.set(0,e.y,0);camera.position.set(0,0,0);camera.quaternion.identity();
   // Quest hides the 2D page during VR and throttles its timers to ~1/s; Spark updates and sorts through timers, so
   // the moving layer would only refresh about once a second. In VR the frame loop drives Spark directly instead.
   (spark as any).autoUpdate=false;(spark as any).readPause=0;xrTimersOn(true);
   // VR quality budget: smaller splat footprints, skip near-invisible splats, cap huge close-up splats
   const sp=spark as any;xrSaved={sd:sp.maxStdDev,ma:sp.minAlpha,pr:sp.maxPixelRadius,si:sp.minSortIntervalMs};sp.maxStdDev=2.2;sp.minAlpha=3/255;sp.maxPixelRadius=220;sp.minSortIntervalMs=40;
   xrStartAt=performance.now();xrApi.presenting=true;renderer.domElement.dataset.xr='1';xrEmit();
   // the trigger press that started VR must not pause it; and VR always starts playing
   setTimeout(()=>{if((window as any).__memoPlaying===false)window.dispatchEvent(new Event('clip-toggle'));},400);};
  const onXREnd=()=>{(spark as any).autoUpdate=true;(spark as any).readPause=1;xrTimersOn(false);if(xrSaved){const sp=spark as any;sp.maxStdDev=xrSaved.sd;sp.minAlpha=xrSaved.ma;sp.maxPixelRadius=xrSaved.pr;sp.minSortIntervalMs=xrSaved.si;xrSaved=null;}rig.position.set(0,0,0);rig.rotation.set(0,0,0);if(saved){camera.position.copy(saved.p);camera.quaternion.copy(saved.q);activeView=saved.view;}saved=null;camera.updateMatrixWorld();
   xrApi.presenting=false;delete renderer.domElement.dataset.xr;xrEmit();setTimeout(resize,0);};
  renderer.xr.addEventListener('sessionstart',onXRStart);renderer.xr.addEventListener('sessionend',onXREnd);
  const modelFactory=new XRControllerModelFactory();const rays:T.Object3D[]=[];
  for(const i of [0,1]){const c=renderer.xr.getController(i);c.addEventListener('selectstart',()=>{if(performance.now()-xrStartAt>1500)window.dispatchEvent(new Event('clip-toggle'));});
   const ray=new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(),new T.Vector3(0,0,-.35)]),new T.LineBasicMaterial({color:0xffffff,transparent:true,opacity:.45}));c.add(ray);rays.push(ray);rig.add(c);
   const g=renderer.xr.getControllerGrip(i);try{g.add(modelFactory.createControllerModel(g));}catch{}rig.add(g);}
  let turnLatch=false;const UPV=new T.Vector3(0,1,0);
  const xrMove=(dt:number)=>{const session=renderer.xr.getSession();if(!session)return;let mx=0,my=0,tx=0,ty=0,fast=false;
   for(const src of session.inputSources as any){const gp=src.gamepad;if(!gp||gp.axes.length<2)continue;const ax=gp.axes.length>=4?gp.axes[2]:gp.axes[0],ay=gp.axes.length>=4?gp.axes[3]:gp.axes[1];
    if(src.handedness==='right'){tx=ax;ty=ay;}else{mx=ax;my=ay;fast=!!gp.buttons[1]?.pressed;}}
   const dz=(v:number)=>Math.abs(v)<.15?0:(v-Math.sign(v)*.15)/.85;mx=dz(mx);my=dz(my);ty=dz(ty);
   const head=new T.Vector3();camera.getWorldPosition(head);
   if(Math.abs(tx)>.7&&!turnLatch){turnLatch=true;const ang=-Math.sign(tx)*Math.PI/6,off=rig.position.clone().sub(head).applyAxisAngle(UPV,ang);rig.position.copy(head).add(off);rig.rotation.y+=ang;}
   else if(Math.abs(tx)<.3)turnLatch=false;
   if(mx||my||ty){const fwd=new T.Vector3();camera.getWorldDirection(fwd);fwd.y=0;if(fwd.lengthSq()<1e-6)fwd.set(0,0,-1);fwd.normalize();const right=new T.Vector3().crossVectors(fwd,UPV);
    const spd=(fast?2.6:1.1)*dt;rig.position.addScaledVector(fwd,-my*spd).addScaledVector(right,mx*spd).addScaledVector(UPV,-ty*spd*.6);
    if(!params.has('free')){const R=8,L=rig.position.length();if(L>R)rig.position.multiplyScalar(R/L);}}};
  renderer.setAnimationLoop(()=>{
   if(renderer.xr.isPresenting){const nowX=performance.now(),dtX=Math.min(.1,(nowX-(lastW||nowX))/1000);lastW=nowX;xrFlush();(window as any).__memoStep?.(nowX);xrMove(dtX);xrFrames++;if(nowX-xrBeat>2000){const fps=Math.round(xrFrames*1000/(nowX-xrBeat||1));xrFrames=0;xrBeat=nowX;const D=renderer.domElement.dataset;void fetch('/api/jobs?xrdbg='+encodeURIComponent([D.t,D.want,D.shown,D.applied,D.stage,(spark as any).sorting?'S':'-',document.visibilityState,xrTimers.size,fps,spark.activeSplats].join('|')),{cache:'no-store'}).catch(()=>{});}(spark as any).updateInternal({scene,camera:renderer.xr.getCamera(),autoUpdate:true}).catch(()=>{});}
   if(activeView==='original'&&native.capture_poses?.length&&!renderer.xr.isPresenting){
    const poses=native.capture_poses;let i=0;while(i+1<poses.length&&poses[i+1].timestamp<=time.current)i++;
    const a=poses[i],b=poses[Math.min(i+1,poses.length-1)],f=b.timestamp>a.timestamp?T.MathUtils.clamp((time.current-a.timestamp)/(b.timestamp-a.timestamp),0,1):0;
    camera.position.fromArray(a.position).lerp(new T.Vector3().fromArray(b.position),f);
    camera.quaternion.fromArray(a.quaternion).slerp(new T.Quaternion().fromArray(b.quaternion),f);
    controls.target.copy(camera.position).add(new T.Vector3(0,0,-1).applyQuaternion(camera.quaternion).multiplyScalar(clip.camera_views?.[0]?new T.Vector3().fromArray(clip.camera_views[0].target).length():1));
   }
   if(inferred&&completion){
    const poses=completion.poses;let i=0;while(i+1<poses.length&&poses[i+1].timestamp<=time.current)i++;
    const a=poses[i],b=poses[Math.min(i+1,poses.length-1)];
    if(a&&b){const f=b.timestamp>a.timestamp?T.MathUtils.clamp((time.current-a.timestamp)/(b.timestamp-a.timestamp),0,1):0;
     const t=new T.Vector3().fromArray(a.transform).lerp(new T.Vector3().fromArray(b.transform),f);
     const q=new T.Quaternion().fromArray(a.transform.slice(3)).slerp(new T.Quaternion().fromArray(b.transform.slice(3)),f);
     inferred.position.set(t.x,-t.y,-t.z);inferred.quaternion.set(1,0,0,0).multiply(q);
    }else inferred.quaternion.set(1,0,0,0);
   }
   const wanted=native.ply_url?0:frameIndex(native.frames,time.current);renderer.domElement.dataset.t=time.current.toFixed(2);renderer.domElement.dataset.want=String(wanted);renderer.domElement.dataset.shown=String(displayed);
   if(wanted!==displayed&&pending<0&&failed!==wanted){pending=wanted;onStats(`Loading anisotropic frame ${wanted+1}…`);void apply(wanted).catch(e=>{failed=wanted;onStats('Native splat loading failed: '+e);}).finally(()=>{pending=-1;});}
   if(!native.ply_url&&load&&!playback)for(let k=1;k<=LOOKAHEAD;k++)void load(Math.min(native.frames.length-1,wanted+k)).catch(()=>{}); // buffer ahead
   if(!renderer.xr.isPresenting){const nowW=performance.now(),dtW=Math.min(.1,(nowW-(lastW||nowW))/1000);lastW=nowW;const direction=new T.Vector3();camera.getWorldDirection(direction);direction.y=0;if(direction.lengthSq()<1e-6)direction.set(0,0,-1);direction.normalize();const right=new T.Vector3().crossVectors(direction,camera.up);const spd=(keys.has('shift')?2.6:1.3)*dtW;const delta=direction.multiplyScalar((Number(keys.has('w'))-Number(keys.has('s')))*spd).addScaledVector(right,(Number(keys.has('d'))-Number(keys.has('a')))*spd).addScaledVector(camera.up,(Number(keys.has('e'))-Number(keys.has('q')))*spd*.6);
    if(delta.lengthSq()>0){if(!params.has('free')){const R=8,L=camera.position.length();if(L>R*.7&&delta.dot(camera.position)>0)delta.multiplyScalar(1-Math.min(1,(L-R*.7)/(R*.3)));}camera.position.add(delta);controls.target.add(delta);}}
   if(!renderer.xr.isPresenting)controls.update();camera.getWorldPosition(camU.value);renderer.domElement.dataset.cam=camera.position.toArray().map(v=>v.toFixed(2)).join(',');disU.value=fxNow().dissolve?1:0;{const f=fxNow();fxUniforms.uTime.value=performance.now()/1000;fxUniforms.uScale.value=renderer.domElement.height*camera.zoom/(2*tanY);dust.visible=haze.visible=false;rain.visible=splash.visible=false;const xrp=renderer.xr.isPresenting;sandU.value=f.dust&&!xrp?1:0;rainU.value=f.rain&&!xrp?1:0;timeU.value=performance.now()/1000;{const ep=fxpAll().edges||{d:55,a:0,t:60};fxUniforms.uEd.value=Math.min(1,ep.d/100);fxUniforms.uTwE.value=ep.t/100;fxUniforms.uEdDir.value.set(Math.cos(ep.a*Math.PI/180)*.5,Math.sin(ep.a*Math.PI/180)*.5);}particleTick(f);if(!xrp&&(f.dust||f.rain)||fxWas){mesh?.updateVersion();}fxWas=(f.dust||f.rain)&&!xrp;if(crumble)crumble.visible=f.dissolve;}{const rv=(window as any).__memoReveal;let back:T.Vector3|undefined;if(typeof rv==='number'&&rv<1&&!renderer.xr.isPresenting){const dir=new T.Vector3();camera.getWorldDirection(dir);back=camera.position.clone();camera.position.addScaledVector(dir,-(1-rv)*(1-rv)*1.25);camera.updateMatrixWorld();}
   renderer.render(scene,camera);if(renderer.xr.isPresenting)xrFlush();if(back){camera.position.copy(back);camera.updateMatrixWorld();}}
   renderer.domElement.dataset.view=activeView;
   renderer.domElement.dataset.camera=JSON.stringify(camera.position.toArray());
   settled++;const ready=mesh&&spark.display.mapping.some(m=>m.node===mesh&&m.version===mesh!.version);
   renderer.domElement.dataset.active=String(spark.activeSplats);renderer.domElement.dataset.sync=ready?'1':'0';
   const aiReady=!inferred||spark.display.mapping.some(m=>m.node===inferred&&m.version===inferred!.version);
   if(settled>2&&ready&&completionReady&&aiReady&&!envWait&&(!loadEnv||!playback||!!envMesh)&&!spark.sorting&&!spark.sortDirty){renderer.domElement.dataset.frame=String(displayed);renderer.domElement.dataset.ai=String(!!inferred);}frames++;
   const now=performance.now();if(now-last>1000){if(failed<0)onStats(`${Math.round(frames*1000/(now-last))} FPS · ${((mesh?.numSplats||native.frames[displayed]?.count||0)+(inferred?.numSplats||0)+(envMesh?.numSplats||0)+(imMesh?.visible?imMesh.numSplats:0)).toLocaleString()} Gaussians${imMesh?.visible?` (${imMesh.numSplats.toLocaleString()} imagined)`:''} · anisotropic · frame ${displayed+1}/${native.frames.length}${playback&&buffered<native.frames.length?` · buffered ${buffered}/${native.frames.length}`:''}${pending>=0?' · buffering':''}`);frames=0;last=now;}
  });
  return()=>{alive=false;if(envMesh){scene.remove(envMesh);envMesh.dispose();}if(imMesh){scene.remove(imMesh);imMesh.dispose();}disposeParticles();document.removeEventListener('fullscreenchange',resize);for(const o of [dust,haze,rain,splash,crumble]){if(o){scene.remove(o);o.geometry.dispose();(o.material as T.Material).dispose();}}if(frame){frame.style.width='';frame.style.margin='';}renderer.setAnimationLoop(null);if(window.setTimeout!==origST)xrTimersOn(false);renderer.xr.removeEventListener('sessionstart',onXRStart);renderer.xr.removeEventListener('sessionend',onXREnd);renderer.xr.getSession()?.end();if((window as any).__memoXR===xrApi){delete (window as any).__memoXR;window.dispatchEvent(new CustomEvent('memo-xr',{detail:{supported:false,presenting:false}}));}window.removeEventListener('clip-camera',changeView);renderer.domElement.removeEventListener('pointerdown',freeView);window.removeEventListener('keydown',down);window.removeEventListener('keyup',up);observer.disconnect();controls.dispose();mesh?.dispose();inferred?.dispose();spark.dispose();renderer.dispose();renderer.domElement.remove();};
 },[clip,quality,reset]);
 return <div ref={host} className="canvas"/>;
}
