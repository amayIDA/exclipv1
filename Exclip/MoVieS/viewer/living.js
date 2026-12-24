(() => {
 const el=id=>document.getElementById(id);
 const ready=()=>{
   if(!document.querySelector('#stage canvas')?.dataset.frame)return requestAnimationFrame(ready);
   if(el('play').textContent==='Play')el('play').click();
   el('play').blur()
 };
 requestAnimationFrame(ready);
 const layers=window.memoryAmbience;
 if(!layers?.length)return;
 const button=document.createElement('button');button.id='ambience';button.textContent='Sound off';
 button.title='Generated ambience for this scene';el('modes').append(button);
 let ctx,master,on=false,loading=false;
 async function load(){
   ctx=new AudioContext();await ctx.resume();master=ctx.createGain();master.gain.value=0;master.connect(ctx.destination);
   await Promise.all(layers.map(async item=>{
     const source=ctx.createBufferSource(),g=ctx.createGain();
     const r=await fetch(item.file);if(!r.ok)throw Error('Unavailable ambience');
     source.buffer=await ctx.decodeAudioData(await r.arrayBuffer());source.loop=true;
     g.gain.value=item.gain;source.connect(g);
     if(item.point){
       const pan=ctx.createPanner();pan.refDistance=2;pan.rolloffFactor=.75;
       pan.setPosition(...item.point);g.connect(pan);pan.connect(master)
     }else g.connect(master);
     source.start(0,0);
   }));
   function update(){
     const cam=window.__memoDebug.getCamera(),p=cam.position,d=cam.target.map((v,i)=>v-p[i]);
     const len=Math.hypot(...d)||1;
     ctx.listener.setPosition(...p);ctx.listener.setOrientation(...d.map(v=>v/len),0,1,0);
     const play=on&&window.livingMemory&&!document.hidden&&el('play').textContent==='Pause';
     master.gain.setTargetAtTime(play?.76:0,ctx.currentTime,.11);
     requestAnimationFrame(update)
   }
   update();
 }
 button.onclick=async()=>{
   if(loading)return;
   try{
     loading=true;
     if(!ctx)await load();
     on=!on;button.textContent=on?'Sound on':'Sound off';button.setAttribute('aria-pressed',String(on));button.blur()
   }catch(e){button.textContent='Sound unavailable';button.disabled=true;ctx?.close()}finally{loading=false}
 };
 window.addEventListener('living-change',()=>{button.hidden=!window.livingMemory});
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&master)master.gain.setTargetAtTime(0,ctx.currentTime,.08)})
})();
