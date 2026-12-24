from pathlib import Path
out=Path('out/Full-Manual')
html=Path('out/World-Pilot/Explore.html').read_text(encoding='utf-8-sig')
html=html.replace('Field ride · Manual camera','Field ride · Full journey').replace('<strong>Field ride</strong>','<strong>Field ride &nbsp; <small>720 × 540 &nbsp; / &nbsp; 30 FPS</small></strong>').replace('max="149"','max="1459"').replace('id="count"></output>', 'id="count"></output><button id="wide">Wide view</button>').replace('Drag to orbit','Hold F to stay alongside &nbsp; · &nbsp; Drag to orbit').replace('min-width:70px','min-width:105px').replace('padding:14px 3vw','padding:11px 2.5vw')
html=html.replace('</style>', '''#modes{display:flex;gap:3px}
#modes button[aria-pressed=true]{background:#b6f8c9;color:#102619}
</style>''').replace('<span id="status">','''<div id="modes" role="group" aria-label="Camera mode"><button id="manual" aria-pressed="true">Manual</button><button id="original" aria-pressed="false" title="Follow the reconstructed video camera">Original camera</button></div><span id="status">''')
(out/'Explore.html').write_text(html,encoding='utf8')
js=Path('manual.jsx').read_text(encoding='utf-8-sig')
js=js.replace('pending.set(key,{resolve});','pending.set(key,{resolve});')
js=js.replace('clip.loadNativeFrame=frameCache(i=>chunk(i,frames[i].count),16);','''const read=frameCache(i=>chunk(i,frames[i].count),17);
clip.loadNativeFrame=read;
function modeLabel(){return window.originalCamera?"Original camera":window.rideKey?"Alongside":"Manual camera"}
function refreshLabel(){
  const status=el("status");
  status.textContent=status.textContent.replace(/^(Manual camera|Alongside|Original camera)/,modeLabel());
}
function release(){window.rideKey=false;refreshLabel()}
function cameraMode(original){
  window.originalCamera=original;
  release();
  el("manual").setAttribute("aria-pressed",String(!original));
  el("original").setAttribute("aria-pressed",String(original));
}
el("manual").onclick=()=>cameraMode(false);
el("original").onclick=()=>cameraMode(true);
el('wide').onclick=()=>{cameraMode(false);window.wideAt?.(+scrub.value)};
window.addEventListener("keyup",e=>{if(e.code==="KeyF")release()});
window.addEventListener("blur",release);
window.addEventListener("keydown",e=>{
  if(e.code==="KeyF"&&!e.repeat&&!e.ctrlKey&&!e.altKey&&!e.metaKey){
    if(window.originalCamera)return;
    window.rideKey=true;refreshLabel();window.focusAt?.(+scrub.value);
  }
});
''')
js=js.replace('el("count").textContent=(i+1)+" / "+frames.length;', '''el("count").textContent=(i/30).toFixed(2)+" / 48.67 s";
  el("count").title="Frame "+(i+1)+" of "+frames.length;''')
js=js.replace('function pause(){','function pause(){release();')
js=js.replace('msg.includes(\'Could not\')?msg:"Manual camera"',"""msg.includes('Could not')?msg:((window.rideKey?"Alongside":"Manual camera")+"  ·  "+msg.split(" · ").at(-1))""")
js=js.replace('const key=String(id);','const key=String(id);if(pending.has(key))return pending.get(key).promise;').replace('return new Promise((resolve,reject)=>','const promise=new Promise((resolve,reject)=>').replace('}).then(b=>readNativeFrame(b,count,8));','}).then(b=>readNativeFrame(b,count,8));pending.get(key).promise=promise;return promise;')
js=js.replace('(window.rideKey?"Alongside":"Manual camera")','modeLabel()').replace("el('focus').onclick=()=>window.focusAt?.(+scrub.value);","el('focus').onclick=()=>{cameraMode(false);window.focusAt?.(+scrub.value)};")
Path('ride.jsx').write_text(js,encoding='utf8')
build=Path('build_manual.cjs').read_text(encoding='utf-8-sig').replace('manual.jsx','ride.jsx').replace('World-Pilot','Full-Manual')
build=build.replace('controls.minDistance=.025;controls.maxDistance=40;', '''controls.minDistance=.04;controls.maxDistance=95;
  (window as any).wideAt=(i:number)=>{
    const p=(window as any).bookmarks[i];
    const z=p.position[2];
    camera.position.set(3.4,2.1,z+4.6);
    controls.target.set(0,-.24,z-.6);controls.update();
  };''').replace('new T.Vector3(0,0,-.8)','new T.Vector3(0,0,-pose.distance)')
build=build.replace("      return {contents:src", """      src=src.replace('const t=time.current,wanted=frameIndex(native.frames,t);',
         `const t=time.current,wanted=frameIndex(native.frames,t);
          const ride=window as any;
          controls.enabled=!ride.originalCamera;
          if(!xrOn && (ride.originalCamera||ride.rideKey)){
            const i=displayed<0?wanted:displayed;
            ride.focusAt(i);
            if(ride.originalCamera)camera.quaternion.fromArray(ride.bookmarks[i].quaternion);
          }`);
      if(!src.includes('ride.originalCamera'))throw Error('Missing camera playback hook');
      // A new subject has a different point ordering even when buffer capacity is identical.
      // Submit one camera/geometry pair at a time and only paint its completed sort.
      src=src.replace('renderer.setAnimationLoop(()=>{',`
        spark.autoUpdate=false;
        const sortedCamera=camera.clone();
        let sortingRide=false, presented=-1, lastWorld:any=null, lastMesh:any=null;
        renderer.setAnimationLoop(()=>{`);
      src=src.replace('renderer.render(scene,camera);if(xrOn)xrFlush();',`
        if(xrOn){
          spark.autoUpdate=true;
          renderer.render(scene,camera);xrFlush();
        }else{
          spark.autoUpdate=false;
          if(sortingRide || spark.sorting || !mesh || displayed<0)return;
          const changed=presented!==displayed || lastWorld!==environment || lastMesh!==mesh ||
            !sortedCamera.position.equals(camera.position) ||
            !sortedCamera.quaternion.equals(camera.quaternion) ||
            !sortedCamera.projectionMatrix.equals(camera.projectionMatrix);
          if(changed){
            sortingRide=true;
            sortedCamera.copy(camera);
            sortedCamera.updateMatrixWorld(true);
            scene.updateMatrixWorld(true);
            const index=displayed, world=environment, subject=mesh;
            void spark.update({scene,camera:sortedCamera}).then(()=>{
              if(!alive || renderer.xr.isPresenting)return;
              renderer.render(scene,sortedCamera);
              presented=index;lastWorld=world;lastMesh=subject;
              renderer.domElement.dataset.frame=String(index);
            }).catch(e=>onStats('Could not render frame '+(index+1)+': '+e))
              .finally(()=>{sortingRide=false});
          }else renderer.render(scene,camera);
        }`);
      if(!src.includes('renderer.render(scene,sortedCamera)')||!src.includes('let sortingRide='))throw Error('Missing sorted presentation hook');
      src=src.replace('const data=await load(index);if(!alive)return;',`
        let data=await load(index);if(!alive)return;
        // Keep the GPU buffers between adjacent frames. Pad with transparent splats.
        const n=data.length/8,capacity=Math.ceil(n/65536)*65536;
        if(n!==capacity){
          const padded=new Uint32Array(capacity*8);
          padded.set(data.subarray(0,n*4));
          padded.set(data.subarray(n*4),capacity*4);
          data=padded;
        }`);
      return {contents:src""")
Path('build_ride.cjs').write_text(build,encoding='utf8')

