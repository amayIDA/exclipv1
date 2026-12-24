const path=require('path'),fs=require('fs');
const root=path.resolve('../../MEMO-mine/apps/studio');
const esbuild=require(path.join(root,'node_modules/esbuild'));
esbuild.build({stdin:{contents:fs.readFileSync('field.jsx','utf8'),resolveDir:root,loader:'jsx'},bundle:true,
  outfile:'out/Field-Study/manual-data/viewer.js',jsx:'automatic',format:'iife',minify:true,define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'manual-camera',setup(build){
    build.onLoad({filter:/MemoryViewer\.tsx$/},({path:p})=>{
      let src=fs.readFileSync(p,'utf8');
      const start=src.indexOf("  if(aspect>0&&!params.has('exact'))camera.zoom");
      const end=src.indexOf("  const keys=",start);
      if(start<0||end<0)throw Error('Unsupported Memofoam viewer');
      src=src.slice(0,start)+`
  const controls=new OrbitControls(camera,renderer.domElement);
  controls.enableDamping=false;controls.autoRotate=false;
  controls.minDistance=.04;controls.maxDistance=95;
  (window as any).wideAt=(i:number)=>{
    const p=(window as any).bookmarks[i];
    const z=p.position[2];
    camera.position.set(3.4,2.1,z+4.6);
    controls.target.set(0,-.24,z-.6);controls.update();
  };
  (window as any).focusAt=(i:number)=>{
    const pose=(window as any).bookmarks[i],q=new T.Quaternion().fromArray(pose.quaternion);
    camera.up.set(0,1,0);
    camera.position.fromArray(pose.position);
    controls.target.copy(camera.position).add(new T.Vector3(0,0,-pose.distance).applyQuaternion(q));
    controls.update();
  };
  (window as any).focusAt(0);
`+src.slice(end);
      src=src.replace("window.addEventListener('keydown',down);","const stopKeys=()=>keys.clear();window.addEventListener('blur',stopKeys);window.addEventListener('keydown',down);")
        .replace("window.removeEventListener('keydown',down);","window.removeEventListener('blur',stopKeys);window.removeEventListener('keydown',down);")
        .replace("camera.aspect=el.clientWidth/el.clientHeight;camera.updateProjectionMatrix();","camera.aspect=el.clientWidth/el.clientHeight;camera.zoom=Math.min(1,camera.aspect/aspect);camera.updateProjectionMatrix();");
      src=src.replace('const t=time.current,wanted=frameIndex(native.frames,t);',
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
        let lastFade=-1,lastEdge=-1;let sortingRide=false, presented=-1, lastWorld:any=null, lastMesh:any=null;
        renderer.setAnimationLoop(()=>{`);
      src=src.replace('renderer.render(scene,camera);if(xrOn)xrFlush();',`
        if(xrOn){
          spark.autoUpdate=true;
          renderer.render(scene,camera);xrFlush();
        }else{
          spark.autoUpdate=false;
          if(sortingRide || spark.sorting || !mesh || displayed<0)return;
          // Detail splats are valid around their source viewpoint only.
          const pose=ride.bookmarks[displayed];
          const delta=camera.position.distanceTo(new T.Vector3().fromArray(pose.position));
          const fade=Math.round(32*T.MathUtils.clamp((.62-delta)/.51,0,1));
          const edge=Math.round(16*T.MathUtils.clamp(1-delta/.025,0,1));
          const changed=lastEdge!==edge||lastFade!==fade||presented!==displayed || lastWorld!==environment || lastMesh!==mesh ||
            !sortedCamera.position.equals(camera.position) ||
            !sortedCamera.quaternion.equals(camera.quaternion) ||
            !sortedCamera.projectionMatrix.equals(camera.projectionMatrix);
          if(changed){
            sortingRide=true;
            const ext=mesh.extSplats;
            const frame=native.frames[displayed] as any;
            if(ext && frame.subjectCount && (lastEdge!==edge||presented!==displayed||lastFade!==fade||lastMesh!==mesh)){
              const alpha=T.DataUtils.toHalfFloat(fade/32);
              const edgeAlpha=T.DataUtils.toHalfFloat(edge/16);
              for(let j=frame.subjectCount*4+3;j<frame.count*4;j+=4)ext.extArrays[0][j]=j<frame.edgeEnd*4?edgeAlpha:alpha;
              ext.textures[0].needsUpdate=true;
              mesh.updateVersion();
            }
            sortedCamera.copy(camera);
            sortedCamera.updateMatrixWorld(true);
            scene.updateMatrixWorld(true);
            const index=displayed, world=environment, subject=mesh;
            void Promise.all([spark.update({scene,camera:sortedCamera}),ride.photoFor(index)]).then(([,img])=>{
              if(!alive || renderer.xr.isPresenting)return;
              renderer.render(scene,sortedCamera);
              ride.presentSource(index,img);lastEdge=edge;lastFade=fade;presented=index;lastWorld=world;lastMesh=subject;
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
      return {contents:src,loader:'tsx'};
    })
  }}]}).catch(()=>process.exitCode=1);
