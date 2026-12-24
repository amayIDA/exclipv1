import * as T from 'three';
import type {SplatMesh} from '@sparkjsdev/spark';

// Apply light on the reconstructed surfaces, before splat compositing.
// RG encodes a smooth distance, B stores the emitting silhouette's depth.
export const waveShader=`
 if(!subject && wavePower>0. && all(lessThan(abs(ndcCenter.xy),vec2(1.)))){
   vec3 sampleWave=texture(waveField,ndcCenter.xy*.5+.5).rgb;
   float r=sampleWave.r+sampleWave.g/255.;
   if(r>.002 && r<.999){
     float emitter=waveReference*max(.01,sampleWave.b*4.);
     float z=max(.01,-viewCenter.z)/emitter;
     // Fade on surfaces in front of the emitter. Light travels a little
     // farther to the back layers and loses contrast there.
     float behind=smoothstep(.95,2.6,z);
     float visibility=smoothstep(.79,1.03,z)*(1.-.36*behind);
     float depthScale=clamp(emitter/waveReference,.58,1.55);
     float radius=r*mix(1.,depthScale,.53);
     float envelope=smoothstep(.012,.105,r)*(1.-smoothstep(.1,.96,radius))*(1.-smoothstep(.76,1.,r));
     float flow=sin(center.y*2.1+center.x*1.6-waveTime*.47);
     float glint=.5+.5*sin(center.x*3.1-center.y*2.4+flow+waveTime*.63);
     float phase=6.283185*(6.1*radius*(1.13-.25*radius)+.15*behind+.052*flow-waveTime*.49);
     float crest=.5+.5*cos(phase);
     float thread=pow(crest,6.);
     float echo=.5+.5*cos(phase*1.84+flow*.65+waveTime*.21);
     float silk=.52*thread+.21*pow(echo,4.)+.27*crest;
     float light=wavePower*visibility*envelope*(.63+.37*glint);
     vec3 local=clamp(vRgba.rgb,0.,1.);
     vec3 tint=mix(vec3(.79,.92,1.),vec3(1.,.82,.57),.54+.36*flow);
     vec3 scatter=mix(tint,local,.38)*(1.-local);
     vRgba.rgb+=light*(scatter*(.72*silk+.062)*(.8+.42*(1.-local.g))+local*(.36*silk-.12));
   }
 }
`;

export function waveLayer(){
 const field=new T.DataTexture(new Uint8Array([255,0,0,255]),1,1,T.RGBAFormat);
 field.minFilter=field.magFilter=T.LinearFilter;
 field.needsUpdate=true;
 const uniforms={waveField:{value:field},waveTime:{value:0},wavePower:{value:0},waveReference:{value:1}};
 const projection=new T.Matrix4(),last=new T.Matrix4();
 let w=0,h=0,previous=-1,source:SplatMesh|undefined;
 let depths=new Float32Array(),smoothDepth=new Float32Array();
 let hits=new Uint8Array(),dist=new Float32Array(),blur=new Float32Array();
 function project(camera:T.PerspectiveCamera,node:SplatMesh,count:number,index:number){
   const data=node.extSplats?.extArrays[0];
   if(!data||!count)return false;
   camera.updateMatrixWorld();node.updateWorldMatrix(true,false);
   projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(node.matrixWorld);
   if(source===node&&previous===index&&projection.equals(last))return true;
   source=node;previous=index;last.copy(projection);
   const height=Math.max(16,Math.round(360/Math.max(1,camera.aspect))),width=Math.max(16,Math.min(360,Math.round(height*camera.aspect)));
   if(w!==width||h!==height){
     w=width;h=height;
     depths=new Float32Array(w*h);smoothDepth=new Float32Array(w*h);
     hits=new Uint8Array(w*h);dist=new Float32Array(w*h);blur=new Float32Array(w*h);
     field.dispose();field.image={data:new Uint8Array(4*w*h),width:w,height:h};
   }
   hits.fill(0);depths.fill(0);
   const xyz=new Float32Array(data.buffer,data.byteOffset,data.length),m=projection.elements;
   for(let j=0;j<count*4;j+=4){
     const x=xyz[j],y=xyz[j+1],z=xyz[j+2];
     const depth=m[3]*x+m[7]*y+m[11]*z+m[15];
     if(depth<=camera.near)continue;
     const u=Math.floor(w*.5*(1+(m[0]*x+m[4]*y+m[8]*z+m[12])/depth));
     const v=Math.floor(h*.5*(1+(m[1]*x+m[5]*y+m[9]*z+m[13])/depth));
     if(u>=0&&v>=0&&u<w&&v<h){
       const k=v*w+u;
       if(!hits[k]||depth<depths[k])depths[k]=depth;
       hits[k]=1;
     }
   }
   // Reject isolated splats before the two sweeps so they cannot seed rings.
   const range=Math.max(12,h*.225);
   // Count occupied cells in a 9x9 window. Sparse patches recede
   // continuously to avoid popping when the silhouette changes size.
   dist.fill(range);
   blur.fill(0);
   for(let y=0;y<h;y++){
     let sum=0;
     for(let x=0;x<w;x++){
       sum+=hits[y*w+x];
       if(x>=9)sum-=hits[y*w+x-9];
       if(x>=8)blur[y*w+x-4]=sum;
     }
   }
   for(let x=4;x<w-4;x++){
     let sum=0;
     for(let y=0;y<h;y++){
       sum+=blur[y*w+x];
       if(y>=9)sum-=blur[(y-9)*w+x];
       if(y>=8)dist[(y-4)*w+x]=range*(1-T.MathUtils.smoothstep(sum,37,68));
     }
   }
   // Carry depth from the winning seed in both chamfer sweeps.
   for(let k=0;k<dist.length;k++)if(!hits[k])dist[k]=range;
   for(const step of [1,-1]){
     const row=w*step;
     for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
       const k=step===1?y*w+x:dist.length-1-y*w-x;
       let best=dist[k],seed=k;
       if(dist[k-step]+1<best){seed=k-step;best=dist[seed]+1}
       if(dist[k-row]+1<best){seed=k-row;best=dist[seed]+1}
       if(dist[k-row-step]+1.414<best){seed=k-row-step;best=dist[seed]+1.414}
       if(dist[k-row+step]+1.414<best){seed=k-row+step;best=dist[seed]+1.414}
       dist[k]=best;depths[k]=depths[seed];
     }
   }
   // Separable smoothing rounds sharp joins where wavefronts meet.
   const bytes=field.image.data as Uint8Array;
   for(let y=0;y<h;y++){
     let sum=0,z=0;
     for(let x=-5;x<w+5;x++){
       const k=y*w+T.MathUtils.clamp(x,1,w-2);
       sum+=dist[k];z+=depths[k];
       if(x<5)continue;
       const i=y*w+x-5;
       blur[i]=sum/11;smoothDepth[i]=z/11;
       const start=y*w+T.MathUtils.clamp(x-10,1,w-2);
       sum-=dist[start];z-=depths[start];
     }
   }
   for(let x=0;x<w;x++){
     let sum=0,z=0;
     for(let y=-5;y<h+5;y++){
       const k=T.MathUtils.clamp(y,1,h-2)*w+x;
       sum+=blur[k];z+=smoothDepth[k];
       if(y<5)continue;
       const i=4*((y-5)*w+x);
       const d=T.MathUtils.clamp((sum/11-3)/(range-3),0,1)*255;
       bytes[i]=Math.floor(d);bytes[i+1]=Math.round((d-bytes[i])*255);
       bytes[i+2]=Math.min(255,Math.round(255*z/(44*uniforms.waveReference.value)));
       bytes[i+3]=255;
       const start=T.MathUtils.clamp(y-10,1,h-2)*w+x;
       sum-=blur[start];z-=smoothDepth[start];
     }
   }
   field.needsUpdate=true;return true;
 }
 return {
   uniforms,
   hide(){uniforms.wavePower.value=0},
   show(camera:T.Camera,node:SplatMesh,count:number,index:number,power:number,reduced:boolean,reference:number){
     uniforms.waveTime.value=reduced?0:performance.now()*.001;
     uniforms.waveReference.value=Math.max(.1,reference);
     uniforms.wavePower.value=camera instanceof T.PerspectiveCamera&&project(camera,node,count,index)?power:0;
   },
   dispose(){field.dispose()}
 };
}
