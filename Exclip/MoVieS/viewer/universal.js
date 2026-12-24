(() => {
  const el=id=>document.getElementById(id), report=window.manualScene.reconstruction;
  const wall=new Set(report.walkCells.map(x=>x.join(',')));
  const walk=document.createElement('button');
  walk.textContent='Walk';walk.id='walk';
  el('modes').prepend(walk);el('manual').textContent='Orbit / fly';
  el('original').textContent='Match source';
  const note=document.createElement('small');
  note.textContent=(report.camera==='fixed'?'Fixed camera':'Moving camera')+' · '+
    (report.limitedParallax?'Limited viewpoints. Unseen areas are approximate.':'Scene depth and hidden surfaces are estimated.');
  el('stage').parentElement.querySelector('b').title=note.textContent;
  document.querySelector('footer').append(note);
  const hint=document.querySelector('footer small'),oldHint=hint.textContent;
  el('modes').style.flexWrap='wrap';el('stage').style.touchAction='none';
  let active=false,drag=null,prev=null,dx=0,dy=0;
  function set(value){
    active=value;prev=drag=null;dx=dy=0;
    walk.setAttribute('aria-pressed',String(value));
    if(value)el('manual').setAttribute('aria-pressed','false');
    hint.textContent=value?'WASD to walk · Drag the reconstruction to look around · Shift for speed · Orbit / fly for unrestricted movement':oldHint;
  }
  for(const id of ['manual','original','wide','focus','reset'])el(id).addEventListener('click',()=>set(false));
  el('reset').onclick=()=>{el('manual').click();window.focusAt?.(+el('scrub').value)};
  walk.onclick=()=>{el('manual').click();set(true)};
  window.cancelReturn=()=>{window.returnAt=0;window.startPose=null};
  el('manual').addEventListener('click',window.cancelReturn);
  el('original').addEventListener('click',()=>{
    window.cancelReturn();
    if(window.livingMemory&&!matchMedia('(prefers-reduced-motion: reduce)').matches)window.returnAt=performance.now()
  });
  function interrupt(){if(window.livingMemory&&window.originalCamera)walk.click()}
  window.addEventListener('keydown',e=>{if(/^[wasdqe]$/i.test(e.key)&&!e.target.closest('input,select'))interrupt()});
  const stage=el('stage');
  stage.addEventListener('pointerdown',e=>{
    if(e.target.tagName==='CANVAS')interrupt();
    if(!active||e.target.closest('button,input,select'))return;
    e.preventDefault();e.stopPropagation();drag=[e.clientX,e.clientY];stage.setPointerCapture(e.pointerId);
  },true);
  stage.addEventListener('pointermove',e=>{
    if(!drag)return;
    dx+=e.clientX-drag[0];dy+=e.clientY-drag[1];drag=[e.clientX,e.clientY];
  },true);
  for(const k of ['pointerup','pointercancel','lostpointercapture'])stage.addEventListener(k,()=>drag=null);
  function clear(x,z){
    const a=Math.floor(x/.12),b=Math.floor(-z/.12);
    for(let i=a-1;i<=a+1;i++)for(let j=b-1;j<=b+1;j++)if(wall.has(i+','+j))return false;
    return true;
  }
  window.walkUpdate=(camera,controls,dt,xr)=>{
    if(!active||window.originalCamera||xr||window.rideKey){prev=null;return}
    controls.enabled=false;
    const p=camera.position,dir=controls.target.clone().sub(p).normalize();
    const gain=window.livingMemory&&!matchMedia('(prefers-reduced-motion: reduce)').matches?1-Math.exp(-dt*17):1;
    const yaw=Math.atan2(dir.x,-dir.z)+dx*.0035*gain,pitch=Math.max(-1.43,Math.min(1.43,Math.asin(Math.max(-1,Math.min(1,dir.y)))-dy*.0035*gain));
    dx*=1-gain;dy*=1-gain;
    if(prev){
      p.y=prev.y;
      if(clear(prev.x,prev.z)){
        const x=p.x,z=p.z,n=Math.ceil(p.distanceTo(prev)/.06);
        p.copy(prev);
        for(let k=0;k<n;k++){
          const u=p.x+(x-prev.x)/n,v=p.z+(z-prev.z)/n;
          if(clear(u,p.z))p.x=u;
          if(clear(p.x,v))p.z=v;
        }
      }
    }
    prev=p.clone();
    dir.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),-Math.cos(yaw)*Math.cos(pitch));
    controls.target.copy(p).addScaledVector(dir,Math.max(.1,window.bookmarks[0].distance));
    camera.lookAt(controls.target);
  };
  walk.click();
  // An explicit preview link sets a single starting pose. Leave the user in control.
  const preview=new URLSearchParams(location.hash.slice(1)).get('preview');
  if(preview==='side'||preview==='above'){
    el('manual').click();
    const start=performance.now();
    function pose(){
      const viewer=window.__memoDebug;
      if(!viewer||!stage.querySelector('canvas')?.dataset.frame){
        if(performance.now()-start<10000)requestAnimationFrame(pose);
        return;
      }
      window.focusAt(+el('scrub').value);
      const {position,target}=viewer.getCamera();
      position[preview==='above'?1:0]+=preview==='above'?.75:.7;
      viewer.setCamera(position,target);
    }
    requestAnimationFrame(pose);
  }
})();
