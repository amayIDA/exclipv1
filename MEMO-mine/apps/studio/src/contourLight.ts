import * as T from 'three';

// Emit from supported, source-visible edges only. Keep the release pattern
// anchored to the source grid while the camera moves.
export function contourLight(ground:boolean){
 const limit=ground?14000:26000,capacity=ground?limit:limit*4;
 const positions=new Float32Array(3*capacity),traits=new Float32Array(4*capacity);
 const geometry=new T.BufferGeometry();
 const pos=new T.BufferAttribute(positions,3).setUsage(T.DynamicDrawUsage);
 const tags=new T.BufferAttribute(new Float32Array(capacity),1).setUsage(T.DynamicDrawUsage);geometry.setAttribute("kind",tags);
 const params=new T.BufferAttribute(traits,4).setUsage(T.DynamicDrawUsage);
 geometry.setAttribute('position',pos);geometry.setAttribute('traits',params);
 const uniforms={living:{value:0},motion:{value:new T.Vector4()},heightPx:{value:1080},background:{value:ground?1:0}};
 const material=new T.ShaderMaterial({
  uniforms,transparent:true,depthTest:true,depthWrite:false,blending:T.AdditiveBlending,toneMapped:false,
  vertexShader:`
    attribute vec4 traits;attribute float kind;uniform float living;
    uniform vec4 motion;
    uniform float heightPx,background;
    varying vec3 tint;
    varying float power;
    void main(){
      vec4 p=modelViewMatrix*vec4(position,1.);
      vec4 clip=projectionMatrix*p;
      vec2 screen=clip.xy/max(.01,clip.w);
      float seed=traits.z, time=motion.w;
      float r=fract(seed*37.873),q=fract(seed*129.63);
      float stage=fract(seed+time*(.13+.08*r));
      float life=smoothstep(.0,.16,stage)*(1.-smoothstep(.63,1.,stage));
      float release=motion.z*(.12+stage*stage);
      float lift=release*(.26+1.18*q)*mix(1.,.46,background);
      // Shared flow carries flecks in broad arcs. The finest dust stays close.
      float wave=sin(screen.y*6.+screen.x*2.5+time*1.24+lift*3.);
      float turn=sin(screen.y*11.+time*.79+lift*4.);
      vec2 travel=vec2(.102*wave+.035*turn,.11+.11*q)+motion.xy*.28;
      travel+=traits.xy*(.075+.12*r);
      travel+=vec2(cos(seed*183.+time),sin(seed*183.+time))*(.012+.061*r);
      if(living>.5){
        if(kind>1.)travel=vec2(.03*wave,.24+.12*q);
        else if(kind<0.)travel=vec2(.045*wave,.09);
        else if(background>.5)travel*=.45;
      }
      travel*=lift;
      travel.x*=projectionMatrix[0][0]/projectionMatrix[1][1];
      clip.xy+=travel*clip.w;
      gl_Position=clip;
      float glint=smoothstep(.948,1.,r);
      float size=.004+.006*q*q+glint*.019;
      gl_PointSize=clamp(heightPx*size*(.6+.55*motion.z)*mix(1.,.71,background),1.,96.);
      tint=mix(vec3(1.,.46,.17),vec3(1.,.91,.7),.25+.72*q);
      if(living>.5){
        if(kind>1.)tint=vec3(1.,.42,.095);
        else if(kind<0.)tint=vec3(.12,.155,.17);
        else if(background>.5)tint*=.36;
      }
      float pulse=.84+.16*sin(time*2.+seed*117.);
      power=traits.w*motion.z*life*pulse*(.46+.35*q+.55*glint)*mix(1.,.48,background);
    }`,
  fragmentShader:`
    varying vec3 tint;
    varying float power;
    void main(){
      vec2 uv=gl_PointCoord*2.-1.;
      float d=dot(uv,uv);
      if(d>1.)discard;
      float core=exp(-32.*d);
      float glow=.21*exp(-5.5*d);
      gl_FragColor=vec4(mix(tint,vec3(1.,.95,.79),.48*core),power*(core+glow));
    }`
 });
 const points=new T.Points(geometry,material);
 points.frustumCulled=false;points.renderOrder=19;points.visible=false;
 let count=0,last=-1,total=0;
 const history:{xyz:Float32Array,info:Float32Array,kinds:Float32Array}[]=[];
 function begin(index:number){
   // Keep four samples of the silhouette in world space. Drop stale trails
   // on a seek, at the loop point, or when the reduced motion option is set.
   if(index<=last||index-last>2)history.length=0;
   last=index;count=0;
 }
 function emit(x:number,y:number,z:number,k:number,nx:number,ny:number,energy:number,kind:number){
   const n=ground?1:4;
   let v=Math.imul(k,0x45d9f3b);v=Math.imul(v^(v>>>16),0x45d9f3b);v=(v^(v>>>16))>>>0;
   if(ground&&v%5!==0)return;
   for(let i=0;i<n&&count<limit;i++){
     tags.setX(count,kind);pos.setXYZ(count,x,y,z);
     params.setXYZW(count,nx,ny,((v&65535)/65536+i*.381966)%1,energy);
     count++;
   }
 }
 function finish(){
   total=count;
   if(!ground){
     history.unshift({kinds:tags.array.slice(0,count) as Float32Array,xyz:positions.slice(0,3*count),info:traits.slice(0,4*count)});
     history.length=Math.min(history.length,4);
     const weights=[.47,.29,.16,.08];
     let norm=0;
     for(let i=0;i<history.length;i++)norm+=weights[i];
     total=0;
     for(let i=0;i<history.length;i++){
       const sample=history[i],n=sample.info.length/4;
       tags.array.set(sample.kinds,total);positions.set(sample.xyz,3*total);
       traits.set(sample.info,4*total);
       for(let j=total;j<total+n;j++)traits[j*4+3]*=weights[i]/norm;
       total+=n;
     }
   }
   geometry.setDrawRange(0,total);tags.needsUpdate=true;
   if(total){pos.clearUpdateRanges();params.clearUpdateRanges();pos.addUpdateRange(0,total*3);params.addUpdateRange(0,total*4);pos.needsUpdate=params.needsUpdate=true}
 }
 function show(parent:T.Object3D,motion:T.Vector4,h:number){
   if(points.parent!==parent)parent.add(points);
   uniforms.living.value=(window as any).livingMemory?1:0;uniforms.motion.value.copy(motion);uniforms.heightPx.value=h;
   points.visible=total>0&&motion.z>0;
 }
 return {begin,emit,finish,show,hide(){points.visible=false},dispose(){points.removeFromParent();geometry.dispose();material.dispose()}};
}
