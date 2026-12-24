import {ultraLoader} from './ultraCompact';
import {strFromU8,gunzipSync} from 'fflate';
import {openZip} from './zip';
import {shuffledFrames} from './shuffle';
import {validateMesh,meshFile,rgbFile,loadMeshFrame,type MeshMeta,type MeshFrame} from './depthMesh';
import {validateCaptureImageTransforms,validateCaptureIntrinsics,type CaptureImageTransforms,type CaptureIntrinsics} from './captureProjection';
export type SequenceFrame={timestamp:number;file:string;count:number};
export type Completion={file:string;count:number;confidence:string;tan_x:number;tan_y:number;poses:{timestamp:number;transform:number[]}[]};
export type CameraView={id:string;label:string;position:number[];target:number[];observed:boolean};
export type AnalysisObject={id:number;label:string;category:string;color:string;first:number;last:number;frames:number;size:number[];max_speed:number;boxes:number[][]};
export type Analysis={version:number;frames:number;timestamps:number[];categories:Record<string,string>;objects:AnalysisObject[]};
export function validateAnalysis(a:any,frames:number):Analysis{
 if(!a||a.version!==1||!Array.isArray(a.objects)||a.objects.length>5000)throw Error('Invalid analysis layer');
 for(const o of a.objects){if(typeof o.label!=='string'||!/^#[0-9a-f]{6}$/i.test(o.color)||!Number.isInteger(o.first)||!Number.isInteger(o.last)||o.first<0||o.last<o.first||o.last>=frames||!Array.isArray(o.boxes)||o.boxes.some((b:number[])=>b.length!==10||b.some(x=>!Number.isFinite(x))||b[0]<o.first||b[0]>o.last))throw Error('Invalid analysis object');}
 return a as Analysis;
}
export type Clip={fullSplat?:string;fullSplatTiming?:{frames:number;fps:number};mesh?:MeshMeta;loadMeshFrame?:(index:number)=>Promise<MeshFrame>;analysis?:Analysis;camera_views?:CameraView[];shared_scene?:{persistent_ids:boolean;point_count:number;verified_360:boolean;generated_unseen_surfaces:boolean};completion_enabled?:boolean;loadCompletion?:()=>Promise<Uint32Array>;source_timing?:{nominal_fps:number;average_fps:number;time_base:string};native?:{frames:SequenceFrame[];fov:number;splat_format?:'extended'|'packed';rasterization?:{reference_size:[number,number];covariance_floor:number;opacity_compensation:boolean};capture_image_transforms?:CaptureImageTransforms;capture_intrinsics?:CaptureIntrinsics;capture_poses?:{timestamp:number;position:number[];quaternion:number[]}[];ply_url?:string;completion?:Completion};loadNativeFrame?:(index:number)=>Promise<Uint32Array>;source_gaussian_count?:number;version:number;name:string;duration:number;provenance:string;gaussians:number[][];tracks:{group:number;keys:number[][]}[];audio?:string;camera?:{position:number[];target:number[];fov?:number};frames?:SequenceFrame[];loadFrame?:(index:number)=>Promise<number[][]>};
export function validate(s:Clip):Clip{
 if(s.fullSplat!==undefined&&!/^\/splat\/[a-z0-9-]+\/frame$/.test(s.fullSplat))throw Error('Invalid full splat source');
 if(s.version!==1&&s.version!==2&&s.version!==3)throw Error('Unsupported exclip version');
 if(!Number.isFinite(s.duration)||s.duration<=0||s.duration>3600||!Array.isArray(s.gaussians)||s.gaussians.length>1000000||!s.gaussians.length)throw Error('Invalid scene');
 if(s.gaussians.some(g=>g.length!==12||g.some(x=>!Number.isFinite(x))||g.slice(3,6).some(x=>x<=0)))throw Error('Invalid Gaussians');
 if(s.camera&&[s.camera.position,s.camera.target].some(v=>!Array.isArray(v)||v.length!==3||v.some(x=>!Number.isFinite(x))))throw Error('Invalid camera');
 if(s.source_gaussian_count!==undefined&&(!Number.isFinite(s.source_gaussian_count)||s.source_gaussian_count<1||s.source_gaussian_count>100000000))throw Error('Invalid source Gaussian count');
 for(const t of s.tracks||[])if(t.keys.length<2||t.keys.some((k,i)=>k.length!==4||k.some(x=>!Number.isFinite(x))||(i>0&&k[0]<=t.keys[i-1][0])))throw Error('Invalid tracks');
 if(s.version===2&&(!s.frames?.length||s.frames.length>10000||s.frames.some((f,i)=>!/^sequence\/\d{6}\.f32$/.test(f.file)||!Number.isInteger(f.count)||f.count<1||f.count>250000||!Number.isFinite(f.timestamp)||f.timestamp<0||f.timestamp>=s.duration||(i>0&&f.timestamp<=s.frames![i-1].timestamp))))throw Error('Invalid sequence frames');
 if(s.version===3&&(!s.native||s.native.fov<=1||s.native.fov>=179||!s.native.frames.length||s.native.frames.length>10000||s.native.frames.some((f,i)=>!/^native\/\d{6}\.packed\.gz$/.test(f.file)||!Number.isInteger(f.count)||f.count<1||f.count>2000000||!Number.isFinite(f.timestamp)||f.timestamp<0||f.timestamp>=s.duration||(i>0&&f.timestamp<=s.native!.frames[i-1].timestamp))))throw Error('Invalid native sequence');
 if(s.native?.completion){const c=s.native.completion;if(c.file!=='completion/background.packed.gz'||c.count<1||c.count>2000000||!Number.isFinite(c.tan_x)||!Number.isFinite(c.tan_y)||c.tan_x<=0||c.tan_y<=0||!Array.isArray(c.poses)||c.poses.length>10000||c.poses.some(p=>!Number.isFinite(p.timestamp)||p.transform.length!==7||p.transform.some(x=>!Number.isFinite(x))))throw Error('Invalid completion layer');}
 if(s.camera_views&&(!Array.isArray(s.camera_views)||s.camera_views.length>12||new Set(s.camera_views.map(v=>v.id)).size!==s.camera_views.length||s.camera_views.some(v=>!/^[-a-z0-9]+$/.test(v.id)||typeof v.label!=='string'||[v.position,v.target].some(a=>!Array.isArray(a)||a.length!==3||a.some(x=>!Number.isFinite(x))))))throw Error('Invalid camera views');
 if(s.native?.capture_poses){const poses=s.native.capture_poses;if(!Array.isArray(poses)||poses.length!==s.native.frames.length||poses.some((p,i)=>p.timestamp!==s.native!.frames[i].timestamp||p.position.length!==3||p.quaternion.length!==4||[...p.position,...p.quaternion].some(x=>!Number.isFinite(x))||Math.abs(Math.hypot(...p.quaternion)-1)>.01))throw Error('Invalid capture poses');}
 if(s.native?.splat_format!==undefined&&s.native.splat_format!=='extended'&&s.native.splat_format!=='packed')throw Error('Invalid native splat format');
 if(s.native?.rasterization){
  const r=s.native.rasterization;
  if(!s.native.capture_intrinsics||!Array.isArray(r.reference_size)||r.reference_size.length!==2||r.reference_size.some(n=>!Number.isInteger(n)||n<1||n>16384)||!Number.isFinite(r.covariance_floor)||r.covariance_floor<0||r.covariance_floor>16||typeof r.opacity_compensation!=='boolean')throw Error('Invalid native rasterization');
 }
 if(s.native){
  s.native.capture_image_transforms=validateCaptureImageTransforms(s.native.capture_image_transforms,s.native.frames.length);
  s.native.capture_intrinsics=validateCaptureIntrinsics(s.native.capture_intrinsics);
  if(s.native.capture_image_transforms&&!s.native.capture_intrinsics)throw Error('Capture image transforms need camera intrinsics');
 }
 return s;
}
export async function decode(file:File):Promise<{scene:Clip;audio?:string}>{
 if(file.size>=4*1024*1024*1024)throw Error('Stream clips above 4 GB from the local server');
 if(file.name.toLowerCase().endsWith('.safetensors')){
  const response=await fetch('/splat/import',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-MEMO-Splat':'1'},body:file});
  const result=await response.json().catch(()=>null);
  if(!response.ok)throw Error(result?.error||'The local MoVieS renderer is unavailable');
  if(!result||!/^\/splat\/[a-f0-9]{32}\/frame$/.test(result.source)||!Number.isInteger(result.frames)||result.frames<1||!Number.isFinite(result.fps)||result.fps<1)throw Error('Invalid MoVieS playback information');
  return {scene:{version:1,name:file.name.replace(/\.safetensors$/i,''),duration:result.frames/result.fps,provenance:'MoVieS 4D Gaussians',gaussians:[],tracks:[],fullSplat:result.source,fullSplatTiming:{frames:result.frames,fps:result.fps}}};
 }
 if(file.name.toLowerCase().endsWith('.ply')){
  if(file.size>512*1024*1024)throw Error('PLY import limit is 512 MB');
  const data=new Uint8Array(await file.arrayBuffer());
  const {PLYLoader}=await import('three/addons/loaders/PLYLoader.js');
  // PLYLoader intentionally does not silently interpret arbitrary point clouds as splats.
  const loader=new PLYLoader();loader.setCustomPropertyNameMapping({scale:['scale_0','scale_1','scale_2'],dc:['f_dc_0','f_dc_1','f_dc_2'],opacity:['opacity']});
  const g=loader.parse(data.buffer),p=g.getAttribute('position'),sc=g.getAttribute('scale'),c=g.getAttribute('dc'),op=g.getAttribute('opacity');
  if(!sc||!c||!op)throw Error('PLY must contain standard 3DGS scale, opacity and f_dc attributes');
  const gaussians=[]; const step=Math.max(1,Math.ceil(p.count/100000));
  for(let i=0;i<p.count;i+=step){const radius=Math.exp(Math.min(5,Math.max(sc.getX(i),sc.getY(i),sc.getZ(i))));gaussians.push([p.getX(i),-p.getY(i),-p.getZ(i),radius,radius,radius,...[c.getX(i),c.getY(i),c.getZ(i)].map(v=>Math.max(0,Math.min(1,.5+.2820947918*v))),1/(1+Math.exp(-op.getX(i))),0,.5]);}
  g.dispose();return {scene:validate({version:1,name:file.name,duration:5,provenance:'3DGS PLY import: SHARP/OpenCV coordinates assumed; isotropic DC-color approximation.',gaussians,tracks:[],camera:{position:[0,0,0],target:[0,0,-1]}})};
 }
 const archive=await openZip(file);
 const scene=validate(JSON.parse(strFromU8(await archive.read('scene.json'))));
 const C=(scene.native as any)?.container,splats=scene.version===3&&archive.has(scene.native!.frames[0].file);   // a mesh-only memory has no splat frames
 if(!splats){}else if(scene.version===3&&(C?.layout==='ultra-v1'||C?.layout==='ultra-v2'||C?.layout==='ultra-v3'||C?.layout==='ultra-v4')){
  if(scene.native!.splat_format!=='extended')throw Error('Invalid Ultra format');
  const load=ultraLoader(path=>archive.read(path),C.geometryCount,C.layout!=='ultra-v1',C.layout==='ultra-v3'||C.layout==='ultra-v4'?scene.native!.rasterization?.reference_size:undefined,C.layout==='ultra-v4');
  scene.loadNativeFrame=frameCache(async index=>{const f=scene.native!.frames[index];return load(f.file,f.count,index);},16);
 }else if(scene.version===3&&C?.shuffle){const n=scene.native!.frames[0].count;const load=shuffledFrames(i=>archive.read(scene.native!.frames[i].file),n,Number(C.key)||0);scene.loadNativeFrame=frameCache(load,48);}  // compact (lossless) container
 else if(scene.version===3)scene.loadNativeFrame=frameCache(async index=>{const f=scene.native!.frames[index];return readNativeFrame(await archive.read(f.file),f.count,scene.native!.splat_format==='extended'?8:4);},16);
 {const layers=(scene.native as any)?.layers;
  if(layers?.kind==='world'&&typeof layers.environment==='string'&&/^[a-z0-9/._-]+$/.test(layers.environment)&&archive.has(layers.environment)){
   (scene as any).loadEnvironment=async()=>{
    if(C?.layout==='ultra-v2'||C?.layout==='ultra-v3'||C?.layout==='ultra-v4')return ultraLoader(path=>archive.read(path),0,true)(layers.environment,layers.count);
    const bytes=await archive.read(layers.environment),words=scene.native!.splat_format==='extended'?8:4;
    const size=new DataView(bytes.buffer,bytes.byteOffset+bytes.byteLength-4,4).getUint32(0,true);
    return readNativeFrame(bytes,size/(words*4),words);
   };
  }
 }
 {const imagined=(scene.native as any)?.imagined;
  if(imagined?.model==='propainter'&&typeof imagined.file==='string'&&/^[a-z0-9/._-]+$/.test(imagined.file)&&archive.has(imagined.file)){
   (scene as any).loadImagined=async()=>readNativeFrame(await archive.read(imagined.file),imagined.count,scene.native!.splat_format==='extended'?8:4);
  }
 }
 if(scene.native?.completion){let cached:Promise<Uint32Array>|undefined;scene.loadCompletion=()=>cached??=(async()=>{const c=scene.native!.completion!;return readNativeFrame(await archive.read(c.file),c.count);})();}
 if(scene.version===2)scene.loadFrame=frameCache(async index=>{
  const f=scene.frames![index],bytes=await archive.read(f.file);
  return readFrame(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) as ArrayBuffer,f.count);
 });
 {const F=(scene.native as any)?.fill,nm=(i:number)=>'fill/'+scene.native!.frames[i].file.split('/').pop();if(F?.dir==='fill'&&archive.has(nm(0)))(scene as any).loadFill=F.shuffle?frameCache(shuffledFrames(i=>archive.read(nm(i)),F.count,0),48):frameCache(async(index:number)=>readNativeFrame(await archive.read(nm(index)),F.count),16);}
 {const M=(scene.native as any)?.mesh;if(M){const m=validateMesh(M,scene.native!.frames.length);if(archive.has(meshFile(m,0))&&archive.has(rgbFile(m,0))){scene.mesh=m;
  if(m.plate&&!archive.has(`${m.plate.dir}/000000.jpg`))delete m.plate;
  scene.loadMeshFrame=frameCache((i:number)=>loadMeshFrame(m,i,p=>archive.read(p)),24);}}}
 const an=(scene.native as any)?.analysis;if(an?.file==='analysis/objects3d.json'&&archive.has(an.file))scene.analysis=validateAnalysis(JSON.parse(strFromU8(await archive.read(an.file))),scene.native!.frames.length);
 const audio=scene.audio&&archive.has(scene.audio)?URL.createObjectURL(new Blob([(await archive.read(scene.audio)).slice().buffer])):undefined;
 return {scene,audio};
}
export function readFrame(buffer:ArrayBuffer,count:number){
 if(buffer.byteLength!==count*48)throw Error('Invalid sequence frame size');
 const data=new Float32Array(buffer);if(data.some(x=>!Number.isFinite(x)))throw Error('Nonfinite sequence frame');
 return Array.from({length:count},(_,i)=>Array.from(data.subarray(i*12,i*12+12)));
}
export function frameCache<T>(load:(index:number)=>Promise<T>,size=4){
 const cache=new Map<number,Promise<T>>();
 return (index:number)=>{if(!cache.has(index)){cache.set(index,load(index));if(cache.size>size)cache.delete(cache.keys().next().value!);}return cache.get(index)!;};
}
export async function readNativeFrame(bytes:Uint8Array,count:number,wordsPerSplat=4){
 if(wordsPerSplat!==4&&wordsPerSplat!==8)throw Error('Invalid native splat encoding');
 const words=count*wordsPerSplat,byteLength=words*4;
 if(bytes.length<18||!Number.isInteger(count)||count<1||count>2000000)throw Error('Invalid packed splat frame');
 const length=new DataView(bytes.buffer,bytes.byteOffset+bytes.length-4,4).getUint32(0,true);
 if(length!==byteLength)throw Error('Invalid packed splat size');
 // Decompress off the main thread where the browser supports it, so playback does not stall on each frame.
 if(typeof DecompressionStream!=='undefined'){
  const buffer=await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  if(buffer.byteLength!==byteLength)throw Error('Invalid packed splat size');
  return new Uint32Array(buffer,0,words);
 }
 const output=gunzipSync(bytes,{out:new Uint8Array(byteLength)});
 return new Uint32Array(output.buffer,output.byteOffset,words);
}
export function frameIndex(frames:SequenceFrame[],time:number){
 let lo=0,hi=frames.length;while(lo<hi){const m=(lo+hi)>>>1;if(frames[m].timestamp<=time)lo=m+1;else hi=m;}return Math.max(0,lo-1);
}
export function interpolate(keys:number[][],t:number){
 if(t<=keys[0][0])return keys[0].slice(1);
 for(let i=1;i<keys.length;i++)if(t<=keys[i][0]){const a=keys[i-1],b=keys[i],f=(t-a[0])/(b[0]-a[0]);return a.slice(1).map((x,j)=>x+(b[j+1]-x)*f);}
 return keys[keys.length-1].slice(1);
}
