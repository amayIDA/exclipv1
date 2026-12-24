const path=require('path'),fs=require('fs');
const root=path.resolve('../../MEMO-mine/apps/studio');
const esbuild=require(path.join(root,'node_modules/esbuild'));
esbuild.build({stdin:{contents:fs.readFileSync('manual.jsx','utf8'),resolveDir:root,loader:'jsx'},bundle:true,
  outfile:'out/World-Pilot/manual-data/viewer.js',jsx:'automatic',format:'iife',minify:true,define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'manual-camera',setup(build){
    build.onLoad({filter:/MemoryViewer\.tsx$/},({path:p})=>{
      let src=fs.readFileSync(p,'utf8');
      const start=src.indexOf("  if(aspect>0&&!params.has('exact'))camera.zoom");
      const end=src.indexOf("  const keys=",start);
      if(start<0||end<0)throw Error('Unsupported Memofoam viewer');
      src=src.slice(0,start)+`
  const controls=new OrbitControls(camera,renderer.domElement);
  controls.enableDamping=false;controls.autoRotate=false;
  controls.minDistance=.025;controls.maxDistance=40;
  (window as any).focusAt=(i:number)=>{
    const pose=(window as any).bookmarks[i],q=new T.Quaternion().fromArray(pose.quaternion);
    camera.up.set(0,1,0);
    camera.position.fromArray(pose.position);
    controls.target.copy(camera.position).add(new T.Vector3(0,0,-.8).applyQuaternion(q));
    controls.update();
  };
  (window as any).focusAt(0);
`+src.slice(end);
      src=src.replace("window.addEventListener('keydown',down);","const stopKeys=()=>keys.clear();window.addEventListener('blur',stopKeys);window.addEventListener('keydown',down);")
        .replace("window.removeEventListener('keydown',down);","window.removeEventListener('blur',stopKeys);window.removeEventListener('keydown',down);")
        .replace("camera.aspect=el.clientWidth/el.clientHeight;camera.updateProjectionMatrix();","camera.aspect=el.clientWidth/el.clientHeight;camera.zoom=Math.min(1,camera.aspect/aspect);camera.updateProjectionMatrix();");
      return {contents:src,loader:'tsx'};
    })
  }}]}).catch(()=>process.exitCode=1);
