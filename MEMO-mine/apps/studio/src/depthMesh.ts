import * as T from 'three';

/* Textured depth mesh (scripts/depth_mesh.py): one connected surface per video frame, the frame itself as texture.
   The vertex grid never changes; each frame only replaces a small uint16 depth texture ((15-bit log depth << 1) | tear)
   and the RGB texture. Every vertex sits on its own SHARP camera ray, so from the filmed viewpoint the picture is the
   video frame exactly. Triangles that span a marked depth jump are pulled onto their near side (the foreground keeps
   its edge, the background opens and the fill layer behind shows) instead of stretching into a rubber sheet.
   Coordinates are SHARP/OpenCV (x right, y down, z forward), like the splats: add it under the same flipped group. */
export type MeshMeta={dir:string;cols:number;rows:number;image:[number,number];log_range:[number,number];tau:number;k:[number,number,number,number];
 rgb:{dir:string;first:number};scale:number;frame_scale:number[];source:string;stats?:any;
 bits?:number;sky?:[number,number,number];   // bits 14: (log depth << 2) | water << 1 | tear; older memories: 15 bits, no water bit
 skirt_fraction?:number;edge_extension?:boolean;
 plate?:{dir:string;frames:number;model:string;paint_masks?:boolean;disocclusion_only?:boolean}};   // scripts/background_plate.py: inpainted background behind people and edges
export type MeshFrame={depth:Uint16Array;rgb:ImageBitmap;plateDepth?:Uint16Array;plateRgb?:ImageBitmap;paintMask?:ImageBitmap};

export function validateMesh(m:any,frames:number):MeshMeta{
 const ok=m&&Number.isInteger(m.cols)&&Number.isInteger(m.rows)&&m.cols>=2&&m.rows>=2&&m.cols<=2048&&m.rows<=2048&&/^[a-z0-9/._-]+$/.test(m.dir)&&/^[a-z0-9/._-]+$/.test(m.rgb?.dir||'')
  &&Number.isInteger(m.rgb.first)&&[...m.k,...m.log_range,...m.image,m.tau].every((x:number)=>Number.isFinite(x))&&m.k.length===4&&m.k[0]>0&&m.k[1]>0
  &&Array.isArray(m.frame_scale)&&m.frame_scale.length===frames&&m.frame_scale.every((x:number)=>Number.isFinite(x)&&x>0)
  &&(m.skirt_fraction===undefined||Number.isFinite(m.skirt_fraction))
  &&(m.bits===undefined||m.bits===14||m.bits===15)&&(!m.sky||(m.sky.length===3&&m.sky.every((x:number)=>Number.isFinite(x))))&&(!m.plate||(/^[a-z0-9/._-]+$/.test(m.plate.dir)&&Number.isInteger(m.plate.frames)&&m.plate.frames>=1));
 if(!ok)throw Error('Invalid depth mesh layer');return m as MeshMeta;
}
export const meshFile=(m:MeshMeta,i:number)=>`${m.dir}/${String(i).padStart(6,'0')}.u16.gz`;
export const rgbFile=(m:MeshMeta,i:number)=>`${m.rgb.dir}/${String(i+m.rgb.first).padStart(6,'0')}.jpg`;
export const plateFiles=(m:MeshMeta,i:number)=>m.plate&&i<m.plate.frames?[`${m.plate.dir}/${String(i).padStart(6,'0')}.u16.gz`,`${m.plate.dir}/${String(i).padStart(6,'0')}.jpg`]:undefined;
/** One frame of mesh (and plate, if the memory has one) from any byte source: the .exclip archive or the local server. */
export async function loadMeshFrame(m:MeshMeta,i:number,get:(path:string)=>Promise<Uint8Array>):Promise<MeshFrame>{
 const pf=plateFiles(m,i);const[d,c,pd,pc,mask]=await Promise.all([get(meshFile(m,i)),get(rgbFile(m,i)),pf?get(pf[0]):undefined,pf?get(pf[1]):undefined,pf&&m.plate?.paint_masks?get(pf[1].replace(/\.jpg$/,'.mask.png')).catch(()=>undefined):undefined]);
 const [depth,rgb,plateDepth,plateRgb]=await Promise.all([readMeshDepth(d,m),readRgb(c),pd&&readMeshDepth(pd,m),pc&&readRgb(pc)]);
 return {depth,rgb,plateDepth,plateRgb,paintMask:mask&&await readRgb(mask)};
}
export async function readMeshDepth(bytes:Uint8Array,m:MeshMeta){
 const buf=typeof DecompressionStream!=='undefined'?await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  :(await import('fflate')).gunzipSync(bytes).slice().buffer;
 if(buf.byteLength!==m.cols*m.rows*2)throw Error('Invalid depth mesh frame');return new Uint16Array(buf);
}
export const readRgb=(bytes:Uint8Array|Blob)=>createImageBitmap(bytes instanceof Blob?bytes:new Blob([bytes as BlobPart],{type:'image/jpeg'}));

const VS=`precision highp usampler2D;
uniform usampler2D depthTex;uniform sampler2D rgbTex;uniform vec2 grid;uniform vec2 img;uniform vec4 K;uniform vec2 logRange;uniform float tau;uniform float skirt;
uniform int bits;uniform float relief;uniform usampler2D plateDepth;uniform bool hasPlate;
uniform vec3 camLocal;uniform bool preserveCapture;
out vec2 vUv;out float vOut;out vec3 vPos;out vec3 vBase;out float vWater;out float vBg;
float L(uint w){return bits==14?logRange.x+float(w>>2u)/16383.0*(logRange.y-logRange.x):logRange.x+float(w>>1u)/32767.0*(logRange.y-logRange.x);}
float lum(vec3 c){return dot(c,vec3(.299,.587,.114));}
void main(){
 ivec2 c=ivec2(position.xy)-ivec2(int(skirt));int code=int(position.z+.5);int h=code/3;int k=code-3*h;
 ivec2 p0=c,p1=h==0?c+ivec2(1,0):c+ivec2(1,1),p2=h==0?c+ivec2(1,1):c+ivec2(0,1);
 ivec2 g1=ivec2(grid)-1;   // outside the frame (the skirt) a vertex takes the depth of the nearest edge vertex
 uint w0=texelFetch(depthTex,clamp(p0,ivec2(0),g1),0).r,w1=texelFetch(depthTex,clamp(p1,ivec2(0),g1),0).r,w2=texelFetch(depthTex,clamp(p2,ivec2(0),g1),0).r;
 float l0=L(w0),l1=L(w1),l2=L(w2),lo=min(l0,min(l1,l2)),hi=max(l0,max(l1,l2));
 bool torn=((w0|w1|w2)&1u)==1u&&hi-lo>tau;
 ivec2 me=k==0?p0:(k==1?p1:p2);float lm=k==0?l0:(k==1?l1:l2);
 #ifdef BACKDROP
 if(!torn){gl_Position=vec4(2.,2.,2.,1.);vUv=vec2(0.);vOut=0.;vPos=vBase=vec3(0.);vWater=0.;vBg=0.;return;}   // only the torn triangles, at their far side
 float lz=hi;
 #else
 float lz=torn?lo:lm;
 #endif
 // Where this vertex lies on the background (its depth equals the clean plate's), colour it from the plate: the video's
 // outline pixels blend foreground into background but sit at background depth, and would draw a dark line across it.
 vBg=0.;if(hasPlate){float lp=L(texelFetch(plateDepth,clamp(me,ivec2(0),g1),0).r);vBg=abs(lp-lm)<.03?1.:0.;}
 vec2 inside=vec2(clamp(me,ivec2(0),g1)),out_=vec2(me)-inside;   // skirt cells are 4x wider
 vec2 uv=((inside+4.*out_)*(img-1.)/(grid-1.)+.5)/img;vUv=uv;vOut=max(abs(out_.x),abs(out_.y))/max(skirt,1.);
 // Water: depth models flatten it to a few cm, so take relief from the picture's fine brightness detail (bright crests a
 // little nearer). Same value for every triangle sharing the vertex, so the surface stays closed.
 uint wme=k==0?w0:(k==1?w1:w2);vWater=(bits==14&&((wme>>1u)&1u)==1u&&out_==vec2(0.))?1.:0.;
 vec3 ray=vec3((uv.x-K.z)/K.x,(uv.y-K.w)/K.y,1.);vBase=ray*exp(lz);
 if(vWater>.5&&relief>0.){vec2 e=2./img,uc=clamp(uv,e,1.-e);float hp=lum(textureLod(rgbTex,uc,1.).rgb)-lum(textureLod(rgbTex,uc,4.).rgb);lz-=clamp(relief*.5*hp,-.04,.04);}
 // At the filming point every ray already has a measured color. A common
 // depth there keeps interpolation across depth jumps from bending that image.
 if(preserveCapture)lz=mix(log(6.),lz,smoothstep(.025,.22,length(camLocal)));
 float z=exp(lz);
 #ifdef MEMORY_VOLUME
 // The front hull encloses a volume around the reconstructed plate.
 z-=min(z*.11,3.6);
 #endif
 vPos=ray*z;
 gl_Position=projectionMatrix*modelViewMatrix*vec4(vPos,1.);
}`;
const FS=`uniform sampler2D rgbTex;uniform vec3 tint;uniform bool encodeLinear;uniform vec2 img;uniform vec3 sky;uniform vec3 camLocal;uniform float relief;uniform sampler2D plateTex;uniform bool hasPlate;uniform bool markLayers;uniform bool isPlate;uniform bool hasPaintMask;uniform sampler2D paintTex;uniform float memoryClock;uniform bool memoryOn;uniform float memoryStrength;
in vec2 vUv;in float vOut;in vec3 vPos;in vec3 vBase;in float vWater;in float vBg;out vec4 fragColor;
float fres(vec3 n,vec3 v){return pow(1.-clamp(abs(dot(n,v)),0.,1.),5.);}
void main(){vec3 c;float plateWeight=0.;
 if(vOut<=0.){c=texture(rgbTex,vUv).rgb;if(hasPlate&&vBg>0.){plateWeight=smoothstep(.5,1.,vBg);c=mix(c,texture(plateTex,vUv).rgb,plateWeight);}}
 else{vec2 e=4./img;c=textureLod(rgbTex,clamp(vUv,e,1.-e),vOut*7.).rgb*(1.-.3*vOut);}   // 4 px in: video frames often carry a dark edge row   // past the frame edge: the edge colours, softer and darker with distance
 // Water reflects the sky by angle (Fresnel). Add only the change between the filmed view and the current one: zero from
 // the filmed spot (the frame stays exact), and as you move the wave facets brighten and darken like real water.
 // Only the waves' own facets count (relief normal minus the smooth sea normal), so the sea as a whole keeps its brightness
 // from any height; what changes is which crest catches the sky.
 if(vWater>.5&&relief>0.){vec3 n=normalize(cross(dFdx(vPos),dFdy(vPos))),np=normalize(cross(dFdx(vBase),dFdy(vBase)));
  vec3 v0=normalize(-vPos),v1=normalize(camLocal-vPos);
  float d=(fres(n,v1)-fres(np,v1))-(fres(n,v0)-fres(np,v0));c=clamp(c+sky*clamp(d,-.3,.3)*.8*min(relief,2.),0.,1.);}
 float paint=(isPlate?1.:plateWeight)*(hasPaintMask?texture(paintTex,vUv).r:0.);
 if(isPlate&&memoryOn){
  float luma=dot(c,vec3(.2126,.7152,.0722));
  vec3 transmitted=mix(vec3(luma),c,.35)*vec3(.48,.65,.82);
  c=mix(c,transmitted,memoryStrength*paint*.72);
 }
 if(markLayers){
  if(!hasPaintMask)paint=isPlate?1.:plateWeight;
  vec3 source=mix(vec3(.08,.72,1.),vec3(1.,.36,.06),paint);
  #ifdef BACKDROP
   source=vec3(.65,.38,1.);
  #else
   if(vOut>0.)source=vec3(.65,.38,1.);
  #endif
  c=source*(.55+.45*dot(c,vec3(.2126,.7152,.0722)));
 }
 c*=tint;if(encodeLinear)c=pow(c,vec3(2.2));fragColor=vec4(c,1.);}`;

// Integrate emission through a shell of 3D density surrounding the inpainted depth.
// The source stencil occludes this light. The projected paint mask bounds every sample.
const MEMORY_FS=`precision highp usampler2D;
uniform usampler2D depthTex;
uniform sampler2D rgbTex;
uniform sampler2D paintTex;
uniform bool hasPaintMask;
uniform vec2 grid;
uniform vec4 K;
uniform vec2 logRange;
uniform int bits;
uniform vec3 camLocal;
uniform float memoryClock;
uniform float memoryStrength;
uniform bool encodeLinear;
in vec2 vUv;in float vOut;in vec3 vPos;in vec3 vBase;in float vWater;in float vBg;
out vec4 fragColor;

float logDepth(uint word){
 return bits==14?logRange.x+float(word>>2u)/16383.*(logRange.y-logRange.x)
                :logRange.x+float(word>>1u)/32767.*(logRange.y-logRange.x);
}
float grain3(vec3 cell){
 return fract(sin(dot(cell,vec3(127.1,311.7,74.7)))*43758.5453);
}
void main(){
 if(!hasPaintMask||memoryStrength<=0.)discard;
 vec3 direction=normalize(vPos-camLocal);
 float span=clamp(vBase.z*.23,.08,8.);
 float footprint=fwidth(vPos.y*13.+vPos.z*1.7);
 float broadFootprint=fwidth(vPos.y*2.4+vPos.z*.28);
 vec3 emission=vec3(0.);
 float transmission=1.;
 // Sixteen fixed samples avoid animated sampling noise and keep playback cost bounded.
 for(int i=0;i<16;i++){
  vec3 p=vPos+direction*(float(i)+.5)*span/16.;
  vec2 uv=(p.xy/max(p.z,.01))*K.xy+K.zw;
  if(p.z<=0.||any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.))))continue;
  float mask=texture(paintTex,uv).r;
  ivec2 cell=ivec2(clamp(uv*(grid-1.),vec2(0.),grid-1.));
  float center=exp(logDepth(texelFetch(depthTex,cell,0).r));
  float shell=1.-smoothstep(.35,1.,abs(p.z-center)/clamp(center*.085,.035,3.));
  float envelope=smoothstep(.12,.85,mask)*shell;

  // World-space bands and motes have separate depths, producing parallax through the light.
  float phase=p.y*13.+p.z*1.7+.10*sin(p.x*1.8+p.z*.4);
  float band=abs(fract(phase+.5)-.5);
  float line=(1.-smoothstep(.035,.10+min(footprint,.3),band))
             *(1.-smoothstep(.35,.9,footprint));
  float broadBand=abs(fract(p.y*2.4+p.z*.28+.5)-.5);
  float broadLine=(1.-smoothstep(.045,.12+min(broadFootprint,.3),broadBand))
                  *(1.-smoothstep(.35,.9,broadFootprint));
  float halo=exp(-band*band*20.);
  vec3 particleCell=floor(p*7.);
  vec3 particle=fract(p*7.)-.5;
  float seed=grain3(particleCell);
  float mote=smoothstep(.985,1.,seed)*exp(-dot(particle,particle)*60.);
  mote*=.55+.45*sin(memoryClock*.45+seed*35.);
  float recall=pow(.5+.5*cos(p.y*.65+p.z*.12-memoryClock*.78),7.);
  float luma=dot(texture(rgbTex,uv).rgb,vec3(.2126,.7152,.0722));
  float density=envelope*(line*.70+broadLine*.40+halo*.10+mote*.8);
  float opacity=1.-exp(-density*.32);
  vec3 light=mix(vec3(.08,.32,.67),vec3(.68,.89,1.),max(line,broadLine*.8));
  light*=.45+luma*.75+recall*.5;
  emission+=transmission*light*opacity;
  transmission*=1.-opacity;
 }
 emission*=memoryStrength;
 if(encodeLinear)emission=pow(emission,vec3(2.2));
 fragColor=vec4(emission,1.);
}`;

// layer 'main': the filmed surface (marks the stencil). layer 'plate': the inpainted background, drawn only where the
// main mesh left the screen empty (where it tore open behind people and along edges, and past the skirt).
export function createDepthMesh(m:MeshMeta,layer:'main'|'plate'='main'){
 // A skirt of wider cells continues the surface past the frame edge (about 35 % of the frame on each side), so turning
 // or stepping sideways shows the edge continued instead of black. It is coarse: +45 % triangles at 512 columns.
 const C=m.cols,R=m.rows,E=m.edge_extension===false?0:Math.round(T.MathUtils.clamp(m.skirt_fraction??.35,.1,.65)*Math.max(C,R)/4),CC=C+2*E,RR=R+2*E,cells=(CC-1)*(RR-1),pos=new Uint16Array(cells*18);let o=0;
 for(let y=0;y<RR-1;y++)for(let x=0;x<CC-1;x++)for(let code=0;code<6;code++){pos[o++]=x;pos[o++]=y;pos[o++]=code;}
 const geo=new T.BufferGeometry();geo.setAttribute('position',new T.BufferAttribute(pos,3));
 const depth=new T.DataTexture(new Uint16Array(C*R),C,R,T.RedIntegerFormat,T.UnsignedShortType);depth.internalFormat='R16UI';depth.minFilter=depth.magFilter=T.NearestFilter;depth.generateMipmaps=false;depth.needsUpdate=true;
 const rgb=new T.Texture();rgb.colorSpace=T.NoColorSpace;rgb.flipY=false;rgb.generateMipmaps=true;rgb.minFilter=T.LinearMipmapLinearFilter;rgb.magFilter=T.LinearFilter;rgb.anisotropy=4;
 const paint=new T.Texture();paint.flipY=false;paint.generateMipmaps=false;paint.minFilter=T.LinearFilter;
 let hasPaintMask=false;
 const mat=new T.ShaderMaterial({glslVersion:T.GLSL3,vertexShader:VS,fragmentShader:FS,side:T.DoubleSide,
  ...(layer==='main'?{stencilWrite:true,stencilRef:1,stencilFunc:T.AlwaysStencilFunc,stencilWriteMask:1,stencilZPass:T.ReplaceStencilOp}   // marks where the mesh is
   :{stencilWrite:true,stencilRef:2,stencilFunc:T.EqualStencilFunc,stencilFuncMask:1,stencilWriteMask:2,stencilFail:T.KeepStencilOp,stencilZFail:T.KeepStencilOp,stencilZPass:T.ReplaceStencilOp}),
  uniforms:{depthTex:{value:depth},rgbTex:{value:rgb},grid:{value:new T.Vector2(C,R)},img:{value:new T.Vector2(m.image[0],m.image[1])},K:{value:new T.Vector4(...m.k)},
   logRange:{value:new T.Vector2(...m.log_range)},tau:{value:m.tau},skirt:{value:E},plateDepth:{value:null as T.Texture|null},plateTex:{value:null as T.Texture|null},hasPlate:{value:false},preserveCapture:{value:layer==='main'&&!!(m.plate?.disocclusion_only||m.plate?.paint_masks)},bits:{value:m.bits??15},relief:{value:1},sky:{value:new T.Vector3(...(m.sky??[.6,.65,.7]))},camLocal:{value:new T.Vector3()},tint:{value:new T.Color(1,1,1)},markLayers:{value:false},memoryOn:{value:false},memoryStrength:{value:0},memoryClock:{value:0},isPlate:{value:layer==='plate'},paintTex:{value:rgb},hasPaintMask:{value:false},encodeLinear:{value:false}}});
 // Backdrop: the torn triangles again, laid at their far depth with the texture stretched across, drawn only where the
 // mesh left the screen empty. Where the fill layer has nothing behind a torn edge you see a soft smear, not black.
 const back=new T.ShaderMaterial({glslVersion:T.GLSL3,vertexShader:VS,fragmentShader:FS,side:T.DoubleSide,defines:{BACKDROP:1},uniforms:mat.uniforms,
  stencilWrite:true,stencilRef:0,stencilFunc:T.EqualStencilFunc,stencilFuncMask:3,stencilWriteMask:1,stencilFail:T.KeepStencilOp,stencilZFail:T.KeepStencilOp,stencilZPass:T.InvertStencilOp});
 mat.uniforms.plateDepth.value=depth;mat.uniforms.plateTex.value=rgb;   // valid textures until a plate is linked
 const mesh=new T.Mesh(geo,mat);mesh.frustumCulled=false;mesh.visible=false;
 const backMesh=new T.Mesh(geo,back);backMesh.frustumCulled=false;backMesh.renderOrder=2;
 if(layer==='main'&&m.edge_extension!==false)mesh.add(backMesh);
 else mesh.renderOrder=1;
 // Reuse the plate geometry and texture uploads for the volume's front hull.
 const volumeMaterial=layer==='plate'&&m.plate?.paint_masks?new T.ShaderMaterial({
  glslVersion:T.GLSL3,vertexShader:VS,fragmentShader:MEMORY_FS,defines:{MEMORY_VOLUME:1},
  uniforms:mat.uniforms,side:T.DoubleSide,transparent:true,blending:T.AdditiveBlending,
  depthTest:true,depthFunc:T.EqualDepth,depthWrite:false,stencilWrite:true,stencilRef:0,stencilFunc:T.EqualStencilFunc,
  stencilFuncMask:1,stencilWriteMask:0,stencilFail:T.KeepStencilOp,stencilZFail:T.KeepStencilOp,stencilZPass:T.KeepStencilOp,
 }):undefined;
 // Resolve the nearest hull once, so folded triangles cannot accumulate the same light twice.
 const volumeDepthMaterial=volumeMaterial?volumeMaterial.clone():undefined;
 if(volumeDepthMaterial){
  volumeDepthMaterial.fragmentShader='out vec4 color;void main(){color=vec4(0.);}';
  volumeDepthMaterial.uniforms=mat.uniforms;
  volumeDepthMaterial.transparent=false;volumeDepthMaterial.blending=T.NoBlending;
  volumeDepthMaterial.colorWrite=false;volumeDepthMaterial.depthWrite=true;volumeDepthMaterial.depthFunc=T.LessEqualDepth;
 }
 const volume=volumeMaterial?new T.Mesh(geo,volumeMaterial):undefined;
 const volumeDepth=volumeDepthMaterial?new T.Mesh(geo,volumeDepthMaterial):undefined;
 for(const hull of [volume,volumeDepth])if(hull){hull.frustumCulled=false;hull.visible=false;mesh.add(hull);}
 if(volume)volume.renderOrder=3;
 if(volumeDepth)volumeDepth.renderOrder=2;
 let shown:ImageBitmap|undefined;
 return {mesh,triangles:cells*2,
  setFrame(f:MeshFrame){(depth.image.data as Uint16Array).set(f.depth);depth.needsUpdate=true;if(f.rgb!==shown){rgb.image=f.rgb;rgb.needsUpdate=true;shown=f.rgb;}mesh.visible=true;},
  setTint(r:number,g:number,b:number){mat.uniforms.tint.value.setRGB(r,g,b);},
  setPaintMask(mask?:ImageBitmap){hasPaintMask=!!mask;if(mask){paint.image=mask;paint.needsUpdate=true;}mat.uniforms.paintTex.value=mask?paint:rgb;mat.uniforms.hasPaintMask.value=hasPaintMask;},
  setMemory(on:boolean,clock:number,strength=0){
   mat.uniforms.memoryOn.value=on;mat.uniforms.memoryClock.value=clock;mat.uniforms.memoryStrength.value=strength;
   for(const hull of [volume,volumeDepth])if(hull)hull.visible=on&&hasPaintMask&&strength>0;
  },
  get volumeVisible(){return !!volume?.visible;},
  setMarkLayers(v:boolean){mat.uniforms.markLayers.value=v;},
  setEncodeLinear(v:boolean){mat.uniforms.encodeLinear.value=v;},
  setBackdrop(v:boolean){backMesh.visible=v;},
  /** The plate layer's textures (main mesh only): background-side pixels take the plate's clean colour. */
  get textures(){return {depth,rgb,paint:hasPaintMask?paint:null};},
  usePlate(t:{depth:T.Texture;rgb:T.Texture;paint:T.Texture|null}|null){mat.uniforms.paintTex.value=t?.paint??rgb;mat.uniforms.hasPaintMask.value=!!t?.paint;mat.uniforms.hasPlate.value=!!t;mat.uniforms.plateDepth.value=t?t.depth:depth;mat.uniforms.plateTex.value=t?t.rgb:rgb;},
  /** Camera position in the mesh's own (SHARP) space, and the water relief strength (0 = off). */
  setView(camLocal:T.Vector3,relief:number){mat.uniforms.camLocal.value.copy(camLocal);mat.uniforms.relief.value=relief;},
  dispose(){geo.dispose();mat.dispose();back.dispose();volumeMaterial?.dispose();volumeDepthMaterial?.dispose();depth.dispose();rgb.dispose();paint.dispose();}};
}
