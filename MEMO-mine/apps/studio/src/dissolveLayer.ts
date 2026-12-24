import {waveLayer,waveShader} from './waveLayer';
import * as T from 'three';
import type {SplatMesh,SparkRenderer} from '@sparkjsdev/spark';
import type {Clip} from './codec';

// Estimate exposure from actual subject coverage and depth breaks in source space.
// A higher byte means the sample sits closer to an unsupported silhouette.
function mask(width:number,height:number,focal:number){

 const stride=width+2,size=stride*(height+2);
 const nearest=new Float32Array(size),dist=new Uint8Array(size);

 const address=new Int32Array(2000000);
 const texture=new T.DataTexture(new Uint8Array(1024*1954),1024,1954,T.RedFormat);
 texture.needsUpdate=true;
 function build(node:SplatMesh,count:number,pose:any,ground:boolean){
   const a=node.extSplats?.extArrays[0];if(!a)return;
   const xyz=new Float32Array(a.buffer,a.byteOffset,a.length);
   const bytes=texture.image.data as Uint8Array;
   const m=new T.Matrix4().makeRotationFromQuaternion(new T.Quaternion().fromArray(pose.quaternion).invert()).elements;
   const [ox,oy,oz]=pose.position;
   nearest.fill(0);dist.fill(0);
   for(let i=0;i<count;i++){
     const x=xyz[4*i]-ox,y=-xyz[4*i+1]-oy,z=-xyz[4*i+2]-oz;
     const d=-(m[2]*x+m[6]*y+m[10]*z);
     const u=Math.floor(width*.5+focal*(m[0]*x+m[4]*y+m[8]*z)/d);
     const v=Math.floor(height*.5-focal*(m[1]*x+m[5]*y+m[9]*z)/d);
     const k=address[i]=d>0&&u>=0&&u<width&&v>=0&&v<height?(v+1)*stride+u+1:0;
     if(k&&(!nearest[k]||d<nearest[k]))nearest[k]=d;
   }
   for(let k=stride+1;k<size-stride-1;k++){
     const z=nearest[k];if(!z)continue;
     const limit=z*(ground?1.038:1.105);
     const jump=Math.max(nearest[k+1],nearest[k-1],nearest[k-stride],nearest[k+stride])>limit;
     dist[k]=jump?1:Math.min(48,dist[k-1]+1,dist[k-stride]+1);
   }
   for(let k=size-stride-2;k>stride;k--)if(dist[k])dist[k]=Math.min(dist[k],dist[k+1]+1,dist[k+stride]+1);

   const band=Math.max(3,height*(ground ? .013 : Math.min(.025,.041/Math.max(1,pose.distance||5))));
   for(let i=0;i<count;i++){
     const k=address[i];
     let edge=Math.max(0,1-(dist[k]-1)/band);
     if(ground&&k){
       const u=k%stride-1,v=Math.floor(k/stride)-1;
       const border=Math.min(u,width-1-u,v,height-1-v);
       edge=Math.max(edge,1-T.MathUtils.smoothstep(border,0,height*.094));
     }
     if(!ground&&k){
       const d=-(m[2]*(xyz[4*i]-ox)+m[6]*(-xyz[4*i+1]-oy)+m[10]*(-xyz[4*i+2]-oz));
       edge=Math.max(edge,.72*T.MathUtils.smoothstep(d/nearest[k],1.008,1.055));
     }
     bytes[i]=Math.round(255*Math.min(1,edge));
   }
   texture.needsUpdate=true;
 }
 return {texture,build};
}

export function dissolveLayer(mat:T.ShaderMaterial,host:HTMLElement,clip:Clip,spark:SparkRenderer){
 const native=clip.native!,wh=native.rasterization?.reference_size,K=native.capture_intrinsics;
 const report=(clip as any).reconstruction;
 const anchor='vec3 ndc = vec3(pxCenter + ndcOffset, ndcCenter.z);';
 if(!wh||!K||!report||!native.capture_poses||!mat.vertexShader.includes(anchor)||wh[0]*wh[1]>3000000)return;
 const fg=mask(wh[0],wh[1],K[0]),bg=mask(wh[0],wh[1],K[0]);
 const waves=waveLayer();
 const button=document.createElement('button');
 button.type='button';button.dataset.dissolve='';button.textContent='Waves';
 button.title='Radiate soft waves from the subject when you move away from the recorded view';
 button.style.cssText='font:600 13px system-ui;padding:7px 10px;border:1px solid #78958d;border-radius:6px;cursor:pointer';
 button.addEventListener('pointerdown',e=>e.stopPropagation());
 const tools=host.querySelector('[data-memo-detail]')?.parentElement;
 tools?.prepend(button);
 let enabled=true;
 function set(on:boolean){
   enabled=on;button.setAttribute('aria-pressed',String(on));
   button.style.background=on?'#f4d4a3':'#162420';button.style.color=on?'#25190d':'white';
   button.textContent=on?'Waves · On':'Waves · Off';
 }
 button.onclick=()=>{set(!enabled);button.blur()};set(true);
 const U=mat.uniforms;
 Object.assign(U,waves.uniforms,{breakFG:{value:fg.texture},breakBG:{value:bg.texture},
   livingParams:{value:new T.Vector4()},breakRange:{value:new T.Vector4()},breakMotion:{value:new T.Vector4()},breakEnd:{value:0}});
 mat.vertexShader='uniform sampler2D waveField,breakFG,breakBG; uniform float waveTime,wavePower,waveReference;\nuniform vec4 livingParams,breakRange,breakMotion;\nuniform float breakEnd;\n'+mat.vertexShader.replace(anchor,`
    vec3 ndc = vec3(pxCenter + ndcOffset, ndcCenter.z);
    if(breakMotion.z>0.0001){
      int sid=int(splatIndex);
      int si=sid-int(breakRange.x),bi=sid-int(breakRange.z);
      bool subject=si>=0&&si<int(breakRange.y);
      bool observed=bi>=0&&bi<int(breakRange.w);
      bool fillPart=bi>=int(breakRange.w)&&bi<int(breakEnd);
      float exposure=0.;
      float amount=breakMotion.z;
      if(livingParams.w>0.){
        if(subject){
          float proximity=livingParams.x/max(.15,-viewCenter.z);
          amount=mix(amount,smoothstep(.02,.25,proximity),.65);
        }else if(fillPart){
          // Haze across uncertain layers uses the local splat color.
          float veil=amount*(.5+.25*sin(center.x*2.+center.y+breakMotion.w));
          // Separate the distant fill into soft foliage layers with slight relative parallax.
          float layer=fract(sin(dot(floor(center.xy*9.),vec2(19.1,53.7)))*1573.);
          ndcCenter.xy+=amount*breakMotion.xy*(layer-.5)*.033;
          float shafts=pow(max(0.,sin(center.x*3.4+center.y*1.8+sin(center.x*8.)*.4)),6.);
          vRgba.rgb+=vec3(.09,.071,.039)*shafts*amount;
          vRgba.rgb=mix(vRgba.rgb,vec3(.29,.30,.245)+.28*vRgba.rgb,veil*.63);
        }
      }
      if(subject)exposure=texelFetch(breakFG,ivec2(si&1023,si>>10),0).r;
      else if(observed)exposure=.86*texelFetch(breakBG,ivec2(bi&1023,bi>>10),0).r;
      else if(fillPart)exposure=.82;
      if(exposure>.001){
        // Keep the surface connected, gently softening exposed samples.
        float softness=amount*exposure;
        ndc.xy=ndcCenter.xy+ndcOffset*(1.+softness*(subject ? .11:.18));
        vRgba.a*=1.-softness*(subject ? .09:.16);
      }
      ${waveShader}
    }`);
 mat.needsUpdate=true;
 let previous=-1,staticNode:SplatMesh|undefined;
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 function update(camera:T.Camera,mesh:SplatMesh|undefined,world:SplatMesh|undefined,i:number){
   const motion=U.breakMotion.value as T.Vector4;
   motion.z=0;waves.hide();
   if(!enabled||!mesh||!world||i<0||U.pixelMode?.value)return;
   const pose=native.capture_poses![i] as any,row=native.frames[i] as any;
   if(!pose||row?.subjectCount==null)return;
   const delta=camera.position.clone().sub(new T.Vector3().fromArray(pose.position));
   const app=window as any,mood=app.livingMemory&&app.memoryMood;
   const d=delta.length()/Math.max(.1,mood?.depth||pose.distance||5);
   U.livingParams.value.set(delta.length(),0,0,mood?1:0);
   const strength=T.MathUtils.smoothstep(d,.012,.215);
   if(!strength)return;
   const mapping=spark.display.mapping;
   const a=mapping.find(m=>m.node===mesh),b=mapping.find(m=>m.node===world);
   if(!a||!b)return;
   const primary=report.camera==='fixed'?report.surfaceSamples-report.estimatedFillSamples:0;
   if(primary&&staticNode!==world){bg.build(world,primary,pose,true);staticNode=world}
   if(previous!==i){fg.build(mesh,row.subjectCount,pose,false);previous=i}
   U.breakRange.value.set(a.base,row.subjectCount,b.base,primary);
   U.breakEnd.value=primary?report.surfaceSamples:0;
   delta.normalize().applyQuaternion(camera.quaternion.clone().invert());
   motion.set(-delta.x*.56,-delta.y*.56,strength,reduced.matches?0:performance.now()*.00031);
   waves.show(camera,mesh,row.subjectCount,i,strength*(1-.18*(mood?.quiet||0)),reduced.matches,mood?.depth||pose.distance||5);
 }
 return {update,dispose(){button.remove();waves.dispose();fg.texture.dispose();bg.texture.dispose()}};
}

