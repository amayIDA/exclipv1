import {useEffect,useRef} from 'react';

/* The memory reveal: a rendered shot, not a CSS transition.

   A real-time WebGL2 shot of a dark corridor lit only by the memory at its far end. Two passes:
     1. scene  – analytic ray-cast corridor (wood floor, walls, ceiling, end wall with the memory as its doorway),
                 area-light shading from the doorway in the memory's own colours, glossy floor reflection,
                 volumetric in-scattering with light shafts through drifting dust, dust motes on parallax slices.
                 Written as compressed HDR (c/(1+c)) into a mip-mapped texture.
     2. lens    – radial motion blur + chromatic aberration toward the doorway, mip bloom, starburst and anamorphic
                 streak, flash, ACES tonemap, vignette, grain, cinema bars.
   Choreography follows the riser's energy curve (build 0–3.9 s, peak 3.9–5.8 s, tail). If the scene is still loading
   at the peak the camera holds in the corridor (light breathing) and rushes the moment it is ready. At arrival the
   rendered doorway exactly fills the viewer's framing, and the shot dissolves into the live 3D memory while
   NativeViewer finishes the camera fly-in (window.__memoReveal). */

const PEAK=3.9,RUSH=1.05,ARRIVE=1.5,FOV_END=50,ZOOM=1.08;
const D0=42,D1=11.5;

const VS=`#version 300 es
in vec2 p;void main(){gl_Position=vec4(p,0.,1.);}`;

const SCENE=`#version 300 es
precision highp float;
uniform vec2 uRes;uniform float uTime,uD,uFov,uAr,uEV,uLight,uFog,uSpeed,uRoll,uHasTex;uniform vec2 uCam;uniform vec3 uLightCol;uniform sampler2D uTex;
out vec4 o;
float h11(float p){p=fract(p*.1031);p*=p+33.33;p*=p+p;return fract(p);}
float h21(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec2 h22(vec2 p){vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.xx+q.yz)*q.zy);}
float n2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+1.),f.x),f.y);}
float fbm(vec2 p){float s=0.,a=.5;for(int i=0;i<4;i++){s+=a*n2(p);p=p*2.03+17.;a*=.5;}return s;}
vec3 memo(vec2 q){ // the memory on the doorway plane, q in [-ar,ar]x[-1,1]
  vec2 uv=vec2(q.x/uAr*.5+.5,.5-q.y*.5);
  vec3 c=uHasTex>.5?texture(uTex,uv).rgb:vec3(1.,.86,.66);
  c=pow(c,vec3(2.2));
  float ev=exp2(uEV);
  return c*ev+uLightCol*max(0.,uEV-1.)*.25;
}
float softRect(vec2 q,float blur){vec2 d=abs(q)-vec2(uAr,1.);return 1.-smoothstep(-blur,blur,max(d.x,d.y));}
vec3 lightAt(vec3 p,vec3 n){ // irradiance from the doorway (area light, 5 samples)
  vec3 e=vec3(0.);
  for(int i=0;i<5;i++){
    vec2 o2=i==0?vec2(0):vec2(i==1||i==2?-.62:.62,i==1||i==3?-.62:.62);
    vec3 L=vec3(o2.x*uAr,o2.y,0.)-p;float d=length(L);vec3 l=L/d;
    e+=max(0.,dot(n,l))*max(0.,l.z)/(d*d+.12);
  }
  return e*(4.*uAr/5.)*uLightCol*uLight*2.8;
}
float hg(float c,float g){float g2=g*g;return (1.-g2)/pow(1.+g2-2.*g*c,1.5)*.08;}
void main(){
  vec2 uv=(gl_FragCoord.xy-.5*uRes)/uRes.y;
  float cr=cos(uRoll),sr=sin(uRoll);uv=mat2(cr,-sr,sr,cr)*uv;
  float tf=tan(radians(uFov)*.5);
  vec3 ro=vec3(uCam,-uD),rd=normalize(vec3(uv*2.*tf,1.));
  float cw=uAr+.46,ch=1.36;
  float tz=-ro.z/rd.z;
  float tx=abs(rd.x)>1e-5?(sign(rd.x)*cw-ro.x)/rd.x:1e9;
  float ty=abs(rd.y)>1e-5?(sign(rd.y)*ch-ro.y)/rd.y:1e9;
  float t=min(tz,min(tx,ty));vec3 p=ro+rd*t;vec3 col=vec3(0.);
  if(t==tz){
    if(abs(p.x)<uAr&&abs(p.y)<1.)col=memo(p.xy);
    else{ // end wall around the doorway: dark plaster, a little bounce near the frame
      float edge=exp(-max(abs(p.x)-uAr,abs(p.y)-1.)*14.);
      col=vec3(.02,.019,.017)*(.6+.4*fbm(p.xy*6.))+uLightCol*uLight*edge*.03;
    }
  }else{
    vec3 n;vec3 alb;
    if(t==tx){n=vec3(-sign(rd.x),0,0);
      alb=vec3(.11,.115,.1)*(.75+.45*fbm(p.zy*vec2(1.2,3.)))*.35;      // walls kept faint
      if(p.y<-ch+.16)alb=vec3(.05,.045,.04);           // skirting board
      alb*=1.+.8*exp(-(ch-abs(p.y))*40.);
    }else{n=vec3(0,-sign(rd.y),0);
      if(rd.y<0.){alb=vec3(.006); // no floor: the corridor falls away into darkness
      }else{alb=vec3(.06,.06,.058)*(.8+.4*fbm(p.xz*2.))*.35;alb*=1.+.8*exp(-(cw-abs(p.x))*40.);}
    }
    col=alb*lightAt(p,n);
    col*=smoothstep(0.,.3,min(cw-abs(p.x),ch-abs(p.y)))*.5+.5; // corner occlusion
  }
  // volumetric light: dust-filled air lit by the doorway, shafts converge on it
  float tm=min(t,46.);float j=h21(gl_FragCoord.xy+fract(uTime*7.)*100.);vec3 sc=vec3(0.);
  const int N=15;float dt=tm/float(N);
  for(int i=0;i<N;i++){
    vec3 s=ro+rd*(dt*(float(i)+j));if(s.z>0.)break;
    vec3 L=-s;float dl=length(L);float ce=max(0.,L.z/dl);
    vec2 beam=s.xy/(-s.z+.9);
    float sh=n2(beam*4.+vec2(uTime*.05,-uTime*.03))*.65+n2(beam*9.1-vec2(uTime*.04,0.))*.35;float shafts=.12+2.4*sh*sh*sh;
    float dens=.55+.9*n2(s.xy*1.1+vec2(s.z*.11,uTime*.1));
    sc+=dens*shafts*ce*hg(dot(rd,L/dl),.62)/(dl*dl*.06+.25)*dt;
  }
  col+=sc*uLightCol*uLight*uFog*.085;
  // dust motes on fixed world slices (parallax as the camera moves), streaking with speed
  float sp=1.35,base=floor(ro.z/sp)*sp;
  for(int k=1;k<9;k++){
    float zs=base+sp*float(k);if(zs>-.2)break;float tq=(zs-ro.z)/rd.z;if(tq>t)break;
    vec3 q=ro+rd*tq;vec2 cell=floor(q.xy*2.1);vec2 r2=h22(cell+zs*7.13);
    if(r2.x<.45)continue;
    vec2 pp=(cell+.12+.76*r2)/2.1;vec2 dl=q.xy-pp;vec2 rad=normalize(pp+1e-3);
    float al=dot(dl,rad),pe=dot(dl,vec2(-rad.y,rad.x));
    float sz=.006+.01*r2.y,st=sz+uSpeed*.22*min(tq,3.);
    float m=exp(-pe*pe/(sz*sz)-al*al/(st*st))*sz/st;
    float lit=1./(dot(q,q)*.05+.35)*(.5+.5*sin(uTime*(1.+r2.y*3.)+r2.x*40.));
    col+=m*lit*smoothstep(.15,.9,tq)*uLightCol*uLight*.5;
  }
  o=vec4(col/(1.+col),1.);
}`;

const LENS=`#version 300 es
precision highp float;
uniform sampler2D uS;uniform vec2 uRes,uC;uniform float uBlur,uCA,uBloom,uFlare,uR,uGrain,uTime,uBars,uVig,uFlash,uExp,uLin;uniform int uTaps;uniform vec3 uLightCol;
out vec4 o;
vec3 dec(vec3 e){e=min(e,vec3(.996));return e/(1.-e);}
float h21(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec3 aces(vec3 x){return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.);}
void main(){
  vec2 uv=gl_FragCoord.xy/uRes;vec3 col=vec3(0.);float tot=0.;
  for(int i=0;i<uTaps;i++){float f=uTaps>1?float(i)/float(uTaps-1):0.;float w=1.-f*.55;float s=1.-uBlur*f;
    col.r+=dec(texture(uS,uC+(uv-uC)*s*(1.+uCA)).rgb).r*w;
    col.g+=dec(texture(uS,uC+(uv-uC)*s).rgb).g*w;
    col.b+=dec(texture(uS,uC+(uv-uC)*s*(1.-uCA)).rgb).b*w;tot+=w;}
  col/=tot;
  vec3 b=max(dec(textureLod(uS,uv,2.).rgb)-.8,0.)*.5+max(dec(textureLod(uS,uv,4.).rgb)-.6,0.)*.45+max(dec(textureLod(uS,uv,6.).rgb)-.4,0.)*.5;
  col+=b*uBloom*.35;
  vec2 q=(uv-uC)*vec2(uRes.x/uRes.y,1.);float r=length(q),a=atan(q.y,q.x);
  float w=uR*.05+.0007;vec2 n1=vec2(-sin(.66),cos(.66)),n2=vec2(sin(.66),cos(.66));
  float burst=(exp(-abs(dot(q,n1))/w)+exp(-abs(dot(q,n2))/w))*exp(-r/(uR*4.+.022))*.75+exp(-r/(uR*.9+.004))*.6;
  float streak=exp(-abs(q.y)/(uR*.08+.0008))*exp(-abs(q.x)/(uR*9.+.06));
  col+=uFlare*(uLightCol*burst*.9+vec3(.55,.72,1.)*streak*.3);
  col+=uFlash*vec3(1.,.92,.8);
  col=mix(aces(col*uExp),min(col,vec3(1.)),uLin);                    // filmic during the shot, neutral at hand-off
  col=pow(col,mix(vec3(.92,.96,1.03),vec3(1.),uLin));               // cool shadows, warm highs
  col=pow(col,vec3(1./2.2));
  vec2 v=uv-.5;col*=mix(1.,smoothstep(.98,.22,length(v*vec2(1.05,.95))*1.3),uVig);
  col+=(h21(gl_FragCoord.xy+fract(uTime)*313.)-.5)*uGrain;
  float ar=uRes.x/uRes.y;if(ar>1.25){float bf=uBars*.5*max(0.,1.-ar/2.2);if(uv.y<bf||uv.y>1.-bf)col=vec3(0.);}
  o=vec4(max(col,0.),1.);
}`;

const sm=(x:number)=>x*x*(3-2*x),cl=(x:number)=>Math.max(0,Math.min(1,x)),mix=(a:number,b:number,t:number)=>a+(b-a)*t;
const eOut=(x:number)=>1-Math.pow(1-x,3),eIn=(x:number)=>x*x*x;
const noise=(t:number,s:number)=>Math.sin(t*1.3+s)*.5+Math.sin(t*2.7+s*2.1)*.3+Math.sin(t*5.1+s*3.7)*.2;

// Programs compile in the background (KHR_parallel_shader_compile) so the page never freezes; done() polls.
function program(gl:WebGL2RenderingContext,fs:string){
  const mk=(type:number,src:string)=>{const s=gl.createShader(type)!;gl.shaderSource(s,src);gl.compileShader(s);return s;};
  const v=mk(gl.VERTEX_SHADER,VS),f=mk(gl.FRAGMENT_SHADER,fs),p=gl.createProgram()!;gl.attachShader(p,v);gl.attachShader(p,f);gl.bindAttribLocation(p,0,'p');gl.linkProgram(p);
  const ext=gl.getExtension('KHR_parallel_shader_compile');
  const done=()=>{if(ext&&!gl.getProgramParameter(p,ext.COMPLETION_STATUS_KHR))return false;
    if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error((gl.getShaderInfoLog(f)||'')+(gl.getProgramInfoLog(p)||'link'));return true;};
  const u:Record<string,WebGLUniformLocation|null>={};return {p,done,u:(n:string)=>u[n]!==undefined?u[n]:(u[n]=gl.getUniformLocation(p,n))};
}
/** Compile the shot's shaders once while the app is idle, so the browser's shader cache is warm before the first reveal. */
const heavyReveal=()=>!/Windows/i.test(navigator.userAgent)||new URLSearchParams(location.search).get('reveal')==='full';
export function warmReveal(){if(!heavyReveal())return;try{const c=document.createElement('canvas');c.width=c.height=4;const gl=c.getContext('webgl2');if(!gl)return;
  const a=program(gl,SCENE),b=program(gl,LENS);const poll=()=>{try{if(a.done()&&b.done()){gl.getExtension('WEBGL_lose_context')?.loseContext();return;}}catch{return;}setTimeout(poll,120);};poll();}catch{}}

export default function Reveal({run,thumb,onDone,audio=true}:{run:number;thumb?:string;onDone:()=>void;audio?:boolean}){
 const done=useRef(onDone);done.current=onDone;
 const host=useRef<HTMLCanvasElement>(null);
 useEffect(()=>{
  if(!run)return;
  const root=document.documentElement,set=(k:string,v:number|string)=>root.style.setProperty(k,String(v));
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const riser=audio?new Audio('/audio/reveal.mp3'):null;if(riser){riser.volume=.92;riser.preload='auto';}
  root.classList.add('revealing');root.classList.remove('revealed');
  // Ready = the memory is fully settled, or (after the peak) its 3D world is at least visible; never hold past PEAK+3.5 s
  const ready=(t=0)=>{const c=document.querySelector('.viewport canvas') as HTMLCanvasElement|null;if(!c)return t>PEAK+3.5;
   return c.dataset.frame!==undefined||(t>PEAK+.8&&Number(c.dataset.active||0)>0)||t>PEAK+3.5;};
  let alive=true,finished=false,id=0;
  const cv=host.current!;cv.style.opacity='1';
  const finish=()=>{if(finished)return;finished=true;root.classList.remove('revealing');root.classList.add('revealed');root.style.removeProperty('--rv-title');
   (window as any).__memoReveal=undefined;cv.style.opacity='0';done.current();};
  const gl=!reduced&&heavyReveal()?cv.getContext('webgl2',{antialias:false,alpha:false,premultipliedAlpha:false,powerPreference:'high-performance'}):null;
  if(!gl){ // reduced motion or no WebGL2: a plain dissolve from black
   const t0=performance.now();const tick=(now:number)=>{if(!alive)return;const t=(now-t0)/1000;cv.style.background='#000';cv.style.opacity=String(1-cl((t-.2)/.8));if(t>1&&(ready()||t>20)){finish();return;}id=requestAnimationFrame(tick);};id=requestAnimationFrame(tick);
   return()=>{alive=false;cancelAnimationFrame(id);riser?.pause();};
  }
  let scene:ReturnType<typeof program>,lens:ReturnType<typeof program>;
  try{scene=program(gl,SCENE);lens=program(gl,LENS);}catch(e){console.error('reveal shader',e);finish();return()=>{};}
  let compiled=false;const waitFrom=performance.now();
  cv.addEventListener('webglcontextlost',()=>{cv.style.opacity='0';finish();},{once:true});
  const buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
  // memory texture + its light colour
  const tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([255,220,170,255]));let hasTex=0,ar=16/9,light=[1,.84,.64];
  if(thumb){const im=new Image();im.onload=()=>{if(!alive)return;ar=im.naturalWidth/im.naturalHeight;
    gl.bindTexture(gl.TEXTURE_2D,tex);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,im);gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);hasTex=1;
    try{const c=document.createElement('canvas');c.width=c.height=8;const x=c.getContext('2d')!;x.drawImage(im,0,0,8,8);const d=x.getImageData(0,0,8,8).data;let r=0,g=0,b=0;for(let i=0;i<d.length;i+=4){r+=d[i];g+=d[i+1];b+=d[i+2];}
     const m=Math.max(r,g,b)||1;light=[mix(1,r/m,.5),mix(.84,g/m,.5),mix(.64,b/m,.5)];}catch{}};im.src=thumb;}
  // scene render target (half resolution, mip-mapped for bloom)
  const rt=gl.createTexture(),fb=gl.createFramebuffer();let rw=0,rh=0;
  const resize=()=>{const dpr=Math.min(devicePixelRatio||1,1.25),w=Math.max(2,Math.round(cv.clientWidth*dpr)),h=Math.max(2,Math.round(cv.clientHeight*dpr));
   if(cv.width!==w||cv.height!==h){cv.width=w;cv.height=h;}const nw=Math.max(2,Math.round(w*.4)),nh=Math.max(2,Math.round(h*.4));
   if(nw!==rw||nh!==rh){rw=nw;rh=nh;gl.bindTexture(gl.TEXTURE_2D,rt);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,rw,rh,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,rt,0);gl.bindFramebuffer(gl.FRAMEBUFFER,null);}};
  // ---- choreography
  const freeze=Number(new URLSearchParams(location.search).get('revealt')??-1);
  let t0=performance.now();let rushAt=0,holdD=D1,prevLogD=Math.log(D0),prevT=0;
  const tick=(now:number)=>{
   if(!alive)return;
   if(!compiled){let ok=false;try{ok=scene.done()&&lens.done();}catch(e){console.error('reveal shader',e);cv.style.opacity='0';finish();return;}
    if(!ok&&now-waitFrom>4000){console.error('reveal shader compile timed out');cv.style.opacity='0';finish();return;}
    if(!ok){gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.clearColor(0,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT);id=requestAnimationFrame(tick);return;}
    compiled=true;t0=now;if(riser)void riser.play().catch(()=>{});}   // shot and riser start together
   resize();const t=freeze>=0?freeze:(now-t0)/1000;const W=cv.width,H=cv.height,sar=W/H;
   const fovEnd=FOV_END,dEnd=1/(ZOOM*Math.tan(fovEnd*Math.PI/360));
   let lin=0,D:number,fov=46,ev:number,lightI:number,fog=1,bloom=.9,flare:number,blur=0,ca=.0015,flash=0,bars:number,vig=1,grain=.035,expo=1,roll=0,camX=0,camY=0,fade=1,title=0;
   if(!rushAt){
    const a=cl(t/PEAK);
    D=t<PEAK?Math.exp(mix(Math.log(D0),Math.log(D1),Math.pow(sm(a),.85))):(holdD=mix(holdD,D1*.86,.004));
    lightI=t<.55?.05+.5*sm(t/.55):mix(.55,1.25,sm(cl((t-.55)/(PEAK-.55))))*(t>PEAK?1+.08*Math.sin((t-PEAK)*3.1):1);
    ev=mix(3.4,.7,sm(a));flare=1.1*(1-sm(cl(t/2.4)))+.12;bars=sm(cl(t/1.2));fov=mix(44,48,a);
    camX=.05*noise(t*.55,1);camY=.035*noise(t*.5,7);roll=.006*noise(t*.4,3);title=cl((t-.9)/.8)*cl((PEAK-.25-t)/.6+1);
    (window as any).__memoReveal=.6;
    if(t>=PEAK&&(ready(t)||freeze>=0)){rushAt=freeze>=0?PEAK:t;holdD=D;}
    if(freeze>=PEAK){id=requestAnimationFrame(tick);return;}
   }else{
    const r=t-rushAt,u=cl(r/RUSH),v=cl((r-RUSH)/ARRIVE);
    if(u<1){ // accelerate down the corridor; constant speed in log-distance, eased in
     D=Math.exp(mix(Math.log(holdD),Math.log(dEnd*.9),eIn(u)*.72+u*.28));
     fov=mix(48,fovEnd,u)+15*Math.sin(Math.PI*Math.min(1,u*1.05));
     ev=mix(.7,.25,eOut(u));lightI=1.25+.5*u;flare=.12*(1-u);bars=1-.35*u;
     blur=.42*Math.pow(Math.sin(Math.PI*Math.min(1,u*1.08)),1.4);ca=.0015+.016*Math.sin(Math.PI*u);
     flash=.42*Math.pow(cl((u-.78)/.22),3);bloom=.9+.9*u;
     const kick=Math.exp(-Math.pow((u-.9)/.08,2));camX=.02*noise(t*9,1)*(.3+kick*3);camY=.02*noise(t*8,5)*(.3+kick*3);roll=.01*kick*noise(t*7,2);
     (window as any).__memoReveal=.6;
    }else{ // arrival: slight overshoot settles back, eye adapts, bloom decays, bars open, shot dissolves into the live memory
     D=mix(dEnd*.9,dEnd,eOut(v));fov=fovEnd;ev=mix(.25,0,eOut(v));lightI=1.75-.4*v;fog=Math.exp(-v*5);flare=0;bars=.65*(1-eOut(cl(v*1.6)));
     flash=.42*Math.exp(-v*12);bloom=.35+1.45*Math.exp(-v*6);ca=.003*(1-v);vig=1-.6*v;grain=.035*(1-v);
     lin=sm(cl((v-.1)/.5));camX=.012*noise(t*3,1)*(1-v);camY=.012*noise(t*3,4)*(1-v);fade=1-sm(cl((v-.18)/.6));
     (window as any).__memoReveal=.6+.4*eOut(cl(v/.9));
     if(v>=1&&freeze<0){finish();return;}
    }
   }
   const speed=Math.max(0,(prevLogD-Math.log(D))/Math.max(1e-3,t-prevT));prevLogD=Math.log(D);prevT=t;
   set('--rv-title',title);cv.style.opacity=String(fade);
   // doorway centre / size on screen, for the lens pass
   const tf=Math.tan(fov*Math.PI/360),vz=D,vx=-camX,vy=-camY;const ux=vx/vz/(2*tf),uy=vy/vz/(2*tf);
   const cx=.5+(ux*Math.cos(-roll)-uy*Math.sin(-roll))/sar,cy=.5+(ux*Math.sin(-roll)+uy*Math.cos(-roll));const wr=1/(vz*2*tf);
   // pass 1: scene
   gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.viewport(0,0,rw,rh);gl.useProgram(scene.p);
   gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex);gl.uniform1i(scene.u('uTex'),0);
   gl.uniform2f(scene.u('uRes'),rw,rh);gl.uniform1f(scene.u('uTime'),t);gl.uniform1f(scene.u('uD'),D);gl.uniform1f(scene.u('uFov'),fov);gl.uniform1f(scene.u('uAr'),ar);
   gl.uniform1f(scene.u('uEV'),ev);gl.uniform1f(scene.u('uLight'),lightI);gl.uniform1f(scene.u('uFog'),fog);gl.uniform1f(scene.u('uSpeed'),Math.min(speed,6)*.12);
   gl.uniform1f(scene.u('uRoll'),roll);gl.uniform1f(scene.u('uHasTex'),hasTex);gl.uniform2f(scene.u('uCam'),camX,camY);gl.uniform3f(scene.u('uLightCol'),light[0],light[1],light[2]);
   gl.drawArrays(gl.TRIANGLES,0,3);
   gl.bindTexture(gl.TEXTURE_2D,rt);gl.generateMipmap(gl.TEXTURE_2D);
   // pass 2: lens
   gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,W,H);gl.useProgram(lens.p);gl.uniform1i(lens.u('uS'),0);
   gl.uniform2f(lens.u('uRes'),W,H);gl.uniform2f(lens.u('uC'),cx,cy);gl.uniform1f(lens.u('uBlur'),blur);gl.uniform1f(lens.u('uCA'),ca);gl.uniform1f(lens.u('uBloom'),bloom);
   gl.uniform1f(lens.u('uFlare'),flare);gl.uniform1f(lens.u('uR'),wr);gl.uniform1f(lens.u('uGrain'),grain);gl.uniform1f(lens.u('uTime'),t);gl.uniform1f(lens.u('uBars'),bars);
   gl.uniform1f(lens.u('uVig'),vig);gl.uniform1f(lens.u('uFlash'),flash);gl.uniform1f(lens.u('uExp'),expo);gl.uniform1f(lens.u('uLin'),lin);gl.uniform1i(lens.u('uTaps'),blur>.004||ca>.004?12:1);gl.uniform3f(lens.u('uLightCol'),light[0],light[1],light[2]);
   gl.drawArrays(gl.TRIANGLES,0,3);
   id=requestAnimationFrame(tick);
  };
  id=requestAnimationFrame(tick);
  return()=>{alive=false;cancelAnimationFrame(id);
   if(riser){const f=setInterval(()=>{riser.volume=Math.max(0,riser.volume-.06);if(riser.volume<=0){riser.pause();clearInterval(f);}},40);}
   if(!finished){root.classList.remove('revealing');root.style.removeProperty('--rv-title');(window as any).__memoReveal=undefined;cv.style.opacity='0';}
   gl.deleteTexture(tex);gl.deleteTexture(rt);gl.deleteFramebuffer(fb);gl.deleteBuffer(buf);gl.deleteProgram(scene.p);gl.deleteProgram(lens.p);};
 },[run]);
 return <canvas ref={host} className="reveal-gl" aria-hidden style={{opacity:0}}/>;
}
