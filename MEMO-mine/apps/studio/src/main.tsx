import React,{useEffect,useRef,useState} from 'react';
import{createRoot}from'react-dom/client';
import Viewer from './Viewer';import Reveal,{warmReveal} from './Reveal';import {Clip,decode,validate,validateAnalysis,frameCache,readFrame,readNativeFrame} from './codec';import {validateMesh,loadMeshFrame} from './depthMesh';import type {View,SeenObject} from './MemoryViewer';import {PIXEL_DEFAULTS,PIXEL_CONTROLS,type PixelTune} from './pixelated';import './style.css';
type Job={id:string;name:string;status:string;progress:number;stage:string;error?:string;scene?:boolean;preview?:boolean;cameraReview?:boolean;manifest?:any;coverage?:any};
async function api(url:string,opts?:RequestInit){const r=await fetch('/api'+url,{cache:'no-store',...opts});if(!r.ok)throw Error((await r.text()).slice(0,3000));return r.json();}
const pretty=(n:string)=>n.replace(/\.(mov|mp4|exclip|ply)$/i,'').replace(/[_-]+/g,' ').replace(/\s+/g,' ').trim()||'Untitled memory';
const secs=(s?:number)=>s==null?'':s<60?`${s.toFixed(0)} s`:`${Math.floor(s/60)} min ${Math.round(s%60)} s`;
const clock2=(s:number)=>`${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,'0')}`;
const thumbOf=(j:Job)=>`/api/jobs/${j.id}/files/thumbnail.jpg`;
const TABS=[['Dashboard','Memories'],['Studio','Create'],['Inspector','Inspect'],['Export','Export']] as const;
const initialQuality=()=>new URLSearchParams(location.search).get('quality')?.toLowerCase()==='maximum'?'Maximum':'Standard';

function CameraReview({src,time,playing}:{src:string;time:React.RefObject<number>;playing:boolean}){
 const ref=useRef<HTMLVideoElement>(null);
 useEffect(()=>{
  const video=ref.current;
  if(!video)return;
  let id=0;
  const sync=()=>{
   if(video.readyState>=1){
    if(Math.abs(video.currentTime-time.current)>(playing?.18:.035))video.currentTime=Math.min(time.current,video.duration);
    if(playing&&video.paused&&!video.ended)void video.play().catch(()=>{});
    if(!playing&&!video.paused)video.pause();
   }
   id=requestAnimationFrame(sync);
  };
  sync();return()=>cancelAnimationFrame(id);
 },[time,playing,src]);
 return <video ref={ref} src={src} muted playsInline preload="auto" aria-label="Synchronized source and ReCamMaster camera views" style={{width:'100%',height:'100%',objectFit:'contain'}}/>;
}
function App(){
 const [cameraReview,setCameraReview]=useState(true);
 const[jobs,setJobs]=useState<Job[]>([]),[job,setJob]=useState<Job|null>(null),[clip,setClip]=useState<Clip|null>(null),[tab,setTab]=useState('Dashboard'),[error,setError]=useState(''),[quality,setQuality]=useState(initialQuality),[playing,setPlaying]=useState(false),[position,setPosition]=useState(0),[stats,setStats]=useState(''),[reset,setReset]=useState(0),[full,setFull]=useState(false),[audioUrl,setAudioUrl]=useState<string>(),[volume,setVolume]=useState(.6),[fps,setFps]=useState(5),[height,setHeight]=useState(480),[distance,setDistance]=useState(.2),[size,setSize]=useState<number>(),[busy,setBusy]=useState(false);
 const comparisonIds=(new URLSearchParams(location.search).get('compare')||'').split(',').filter(id=>/^[a-f0-9]{32}$/.test(id));
 const comparisonLabels=(new URLSearchParams(location.search).get('comparelabels')||'').split(',').map(label=>label.trim().slice(0,40));
 function compareTo(id:string){
  const pose=(window as any).__memoDebug?.getCamera(),url=new URL(location.href);
  url.searchParams.set('job',id);url.searchParams.set('at',clock.current.toFixed(6));
  if(pose){url.searchParams.set('eye',pose.position.join(','));url.searchParams.set('target',pose.target.join(','));}
  url.searchParams.set('paint',paintEffect?'1':'0');url.searchParams.set('fill',fillOn?'1':'0');location.assign(url.href);
 }
 const[reveal,setReveal]=useState(0),[revealThumb,setRevealThumb]=useState<string>(),[revealed,setRevealed]=useState(false),[musicOn,setMusicOn]=useState(()=>localStorage.getItem('memo-music-remember')==='on'),[idle,setIdle]=useState(false),[sheet,setSheet]=useState(false);
 const clock=useRef(0),audio=useRef<HTMLAudioElement>(null),music=useRef<HTMLAudioElement>(null),last=useRef(0),local=useRef<HTMLInputElement>(null),video=useRef<HTMLInputElement>(null),playingRef=useRef(false);playingRef.current=playing;
 const safe=async(fn:()=>Promise<void>)=>{setError('');setBusy(true);try{await fn();}catch(e){setError(String(e));}finally{setBusy(false);}};
 useEffect(()=>{const w=(window as any).requestIdleCallback||((f:()=>void)=>setTimeout(f,600));w(()=>warmReveal());},[]);
 useEffect(()=>{const poll=()=>api('/jobs').then(setJobs).catch(e=>setError('The local server is not answering. Start “Run on Mac.command” and reload. ('+e+')'));poll();const id=setInterval(poll,1500);return()=>clearInterval(id);},[]);
 useEffect(()=>{if(job){const fresh=jobs.find(j=>j.id===job.id);if(fresh)setJob(fresh);}},[jobs]);
 useEffect(()=>{let id=0,uiAt=0;const step=(now:number)=>{if(playing&&clip){const dt=last.current?(now-last.current)/1000:0;clock.current=Math.min(clip.duration,clock.current+Math.min(dt,.25));{const a=audio.current;if(a&&audioUrl&&!a.paused&&Math.abs(a.currentTime-clock.current)>.3)try{a.currentTime=clock.current;}catch{}}if(!(window as any).__memoXR?.presenting||now-uiAt>250){uiAt=now;setPosition(clock.current);}if(clock.current>=clip.duration){if(loopRef.current){clock.current=0;last.current=0;if(audio.current){audio.current.currentTime=0;if(audioUrl)void audio.current.play().catch(()=>{});}}else{setPlaying(false);audio.current?.pause();}}}last.current=now;};const tick=(now:number)=>{step(now);id=requestAnimationFrame(tick);};id=requestAnimationFrame(tick);
  // In VR the page's requestAnimationFrame stops (only the headset's frame loop runs), so the viewer drives the clock then.
  (window as any).__memoStep=step;(window as any).__memoPlaying=playing;return()=>{cancelAnimationFrame(id);if((window as any).__memoStep===step)delete (window as any).__memoStep;};},[playing,clip,audioUrl]);
 useEffect(()=>{if(audio.current)audio.current.volume=volume;},[volume,audioUrl]);
 const [loop,setLoop]=useState(()=>new URLSearchParams(location.search).get('loop')!=='0');const loopRef=useRef(loop);loopRef.current=loop;
 const[view,setView]=useState<View>(()=>new URLSearchParams(location.search).get('view')==='analysis'?'analysis':'normal');
 const[seen,setSeen]=useState<SeenObject[]>([]),[hidden,setHidden]=useState<Set<string>>(()=>new Set());(window as any).__memoHidden=hidden;
 const hasAnalysis=!!clip?.analysis;
 const[pixel,setPixel]=useState(()=>new URLSearchParams(location.search).has('pixel'));(window as any).__memoPixel=pixel;
 const[pixelTune,setPixelTune]=useState<PixelTune>(()=>{try{return {...PIXEL_DEFAULTS,...JSON.parse(localStorage.getItem('memo-pixel')||'{}')};}catch{return {...PIXEL_DEFAULTS};}});
 (window as any).__memoPixelTune=pixelTune;const[pixelPanel,setPixelPanel]=useState(true);
 useEffect(()=>{try{localStorage.setItem('memo-pixel',JSON.stringify(pixelTune));}catch{}},[pixelTune]);const[fillOn,setFillOn]=useState(()=>new URLSearchParams(location.search).get('fill')!=='0');(window as any).__memoFill=fillOn;
 const[surface,setSurface]=useState<'mesh'|'splats'>(()=>new URLSearchParams(location.search).get('geom')==='splats'?'splats':'mesh');(window as any).__memoSurface=surface;
 const[paintEffect,setPaintEffect]=useState(()=>new URLSearchParams(location.search).get('paint')!=='0');(window as any).__memoPaintEffect=paintEffect;
 const[markLayers,setMarkLayers]=useState(()=>new URLSearchParams(location.search).get('layers')==='1');(window as any).__memoMarkLayers=markLayers;
 const[plateOn,setPlateOn]=useState(()=>new URLSearchParams(location.search).get('plate')!=='0');(window as any).__memoPlate=plateOn;
 const[relief,setRelief]=useState(()=>Number(new URLSearchParams(location.search).get('relief')??.8));(window as any).__memoRelief=relief;
 useEffect(()=>{const f=(e:Event)=>setSeen((e as CustomEvent).detail.seen);const t=()=>setView(v=>v==='analysis'?'normal':'analysis');window.addEventListener('memo-analysis',f);window.addEventListener('memo-view-toggle',t);return()=>{window.removeEventListener('memo-analysis',f);window.removeEventListener('memo-view-toggle',t);};},[]);
 const toggleCat=(c:string)=>setHidden(h=>{const n=new Set(h);if(n.has(c))n.delete(c);else n.add(c);return n;});
 const [xr,setXr]=useState({supported:!!(window as any).__memoXR?.supported,presenting:false});
 useEffect(()=>{const f=(e:Event)=>setXr((e as CustomEvent).detail);window.addEventListener('memo-xr',f);return()=>window.removeEventListener('memo-xr',f);},[]);
 const fullscreen=()=>{const v=document.querySelector('.theatre');if(document.fullscreenElement)void document.exitFullscreen();else v?.requestFullscreen().catch(e=>setError(String(e)));};
 const leave=()=>{setPlaying(false);audio.current?.pause();setReveal(0);setRevealed(false);setSheet(false);if(document.fullscreenElement)void document.exitFullscreen();setTab('Dashboard');};
 useEffect(()=>{const f=()=>setFull(!!document.fullscreenElement);const k=(e:KeyboardEvent)=>{if(['INPUT','SELECT','TEXTAREA','BUTTON'].includes((e.target as HTMLElement).tagName)&&e.key!=='Escape')return;if(e.key==='l'||e.key==='L'){setLoop(l=>!l);return;}if(e.key==='m'||e.key==='M'){setMusicOn(m=>!m);return;}if(e.key==='v'||e.key==='V'){setView(v=>v==='analysis'?'normal':'analysis');return;}if(e.key==='p'||e.key==='P'){setPixel(p=>!p);return;}if(e.key===' '){e.preventDefault();window.dispatchEvent(new Event('clip-toggle'));}if(e.key.toLowerCase()==='f')fullscreen();if(e.key==='Escape'&&!document.fullscreenElement&&tabRef.current==='Player')leave();};document.addEventListener('fullscreenchange',f);window.addEventListener('keydown',k);return()=>{document.removeEventListener('fullscreenchange',f);window.removeEventListener('keydown',k);};},[]);
 const tabRef=useRef(tab);tabRef.current=tab;
 useEffect(()=>()=>{if(audioUrl?.startsWith('blob:'))URL.revokeObjectURL(audioUrl);},[audioUrl]);
 async function toggle(){if(!clip)return;if(playing){audio.current?.pause();setPlaying(false);}else{if(clock.current>=clip.duration)seek(0);try{if(audioUrl)await audio.current?.play();setPlaying(true);}catch(e){setError('Audio playback failed: '+e);}}}
 useEffect(()=>{const f=()=>{void toggle();};window.addEventListener('clip-toggle',f);return()=>window.removeEventListener('clip-toggle',f);},[playing,clip]);
 function seek(t:number){clock.current=t;setPosition(t);if(audio.current)audio.current.currentTime=t;}
 (window as any).__memoSeek=(t:number)=>{if(playingRef.current)window.dispatchEvent(new Event('clip-toggle'));seek(t);};

 // Background score: loops at 30 % while a memory plays, fades in and out instead of cutting.
 // Ambient music is off until the person says yes. Opening a memory asks, unless they chose "remember my choice"; with a
 // remembered choice the Music button keeps that choice up to date.
 const[askMusic,setAskMusic]=useState(false),[rememberMusic,setRememberMusic]=useState(false),[musicRemembered,setMusicRemembered]=useState(()=>!!localStorage.getItem('memo-music-remember'));
 const askedFor=useRef('');
 useEffect(()=>{if(musicRemembered)localStorage.setItem('memo-music-remember',musicOn?'on':'off');},[musicOn,musicRemembered]);
 useEffect(()=>{if(!clip)return;const key=clip.name+'|'+clip.duration;if(askedFor.current===key)return;askedFor.current=key;
  const r=localStorage.getItem('memo-music-remember');if(r){setMusicOn(r==='on');setAskMusic(false);}else{setMusicOn(false);setRememberMusic(false);setAskMusic(true);}},[clip]);
 const answerMusic=(yes:boolean)=>{setMusicOn(yes);setAskMusic(false);if(rememberMusic){localStorage.setItem('memo-music-remember',yes?'on':'off');setMusicRemembered(true);}};
 useEffect(()=>{const a=music.current;if(!a)return;const want=playing&&musicOn&&tab==='Player'?.3:0;if(want>0&&a.paused)void a.play().catch(()=>{});
  const id=setInterval(()=>{const d=want-a.volume;if(Math.abs(d)<.01){a.volume=want;if(want===0)a.pause();clearInterval(id);return;}a.volume=Math.max(0,Math.min(1,a.volume+Math.sign(d)*.012));},40);return()=>clearInterval(id);},[playing,musicOn,tab]);
 // Controls step aside while you watch; any movement brings them back.
 useEffect(()=>{if(tab!=='Player')return;let t=0;const wake=()=>{setIdle(false);clearTimeout(t);t=window.setTimeout(()=>setIdle(true),2800);};wake();window.addEventListener('pointermove',wake);window.addEventListener('keydown',wake);return()=>{clearTimeout(t);window.removeEventListener('pointermove',wake);window.removeEventListener('keydown',wake);};},[tab]);

 async function select(j:Job){setCameraReview(true);setJob(j);setPlaying(false);audio.current?.pause();seek(0);setSize(undefined);setClip(null);setAudioUrl(undefined);if(j.scene){const s=validate(await api(`/jobs/${j.id}/files/${new URLSearchParams(location.search).has('native')?'quality-check/scene.json':'scene.json'}`));if(s.version===2)s.loadFrame=frameCache(async index=>{const f=s.frames![index];const r=await fetch(`/api/jobs/${j.id}/files/${f.file}`);if(!r.ok)throw Error('Cannot load Gaussian frame '+index);return readFrame(await r.arrayBuffer(),f.count);});if(s.version===3)s.loadNativeFrame=frameCache(async index=>{const f=s.native!.frames[index];const r=await fetch(`/api/jobs/${j.id}/files/${f.file}`);if(!r.ok)throw Error('Cannot load native frame');return readNativeFrame(new Uint8Array(await r.arrayBuffer()),f.count,s.native!.splat_format==='extended'?8:4);},Number(new URLSearchParams(location.search).get('cache')||16));
   {const tier=new URLSearchParams(location.search).get('tier'),pb=tier?{dir:tier}:(s.native as any)?.playback; // reduced-count frames for real-time playback
    {const L=(s.native as any)?.layers,qp=new URLSearchParams(location.search);
     if(L&&!tier&&qp.get('layers')!=='0'&&/^[a-z0-9\/._-]+$/.test(L.people+L.environment)){ // spatial layers: one fused environment + per-frame moving layer
      const fetchPacked=async(path:string)=>{const r=await fetch(`/api/jobs/${j.id}/files/${path}`,{cache:'no-store'});if(!r.ok)throw Error('Cannot load '+path);const b=new Uint8Array(await r.arrayBuffer()),words=s.native!.splat_format==='extended'?8:4;return readNativeFrame(b,new DataView(b.buffer,b.byteOffset+b.byteLength-4,4).getUint32(0,true)/(words*4),words);};
      (s as any).loadPlaybackFrame=frameCache(async(index:number)=>fetchPacked(`${L.people}/${s.native!.frames[index].file.split('/').pop()}`),100000);
      (s as any).loadEnvironment=()=>fetchPacked(L.environment);(s as any).layered=true;
      const IM=(s.native as any)?.imagined;if(IM?.file&&/^[a-z0-9\/._-]+$/.test(IM.file))(s as any).loadImagined=()=>fetchPacked(IM.file);}}
    if(!(s as any).layered&&pb&&/^[a-z0-9-]+$/.test(pb.dir))(s as any).loadPlaybackFrame=frameCache(async (index:number)=>{const name=s.native!.frames[index].file.split('/').pop();const r=await fetch(`/api/jobs/${j.id}/files/${pb.dir}/${name}`);if(!r.ok)throw Error('Cannot load playback frame');const b=new Uint8Array(await r.arrayBuffer());const words=s.native!.splat_format==='extended'?8:4;return readNativeFrame(b,new DataView(b.buffer,b.byteOffset+b.byteLength-4,4).getUint32(0,true)/(words*4),words);},100000);}
   {const F=(s.native as any)?.fill;if(F?.dir&&/^[a-z0-9-]+$/.test(F.dir)&&new URLSearchParams(location.search).get('fill')!=='0')(s as any).loadFill=frameCache(async(index:number)=>{const name=s.native!.frames[index].file.split('/').pop();const r=await fetch(`/api/jobs/${j.id}/files/${F.dir}/${name}`);if(!r.ok)throw Error('Cannot load fill frame');return readNativeFrame(new Uint8Array(await r.arrayBuffer()),F.count);},16);}
   {const M=(s.native as any)?.mesh;if(M){try{const m=validateMesh(M,s.native!.frames.length),get=async(p:string)=>{const r=await fetch(`/api/jobs/${j.id}/files/${p}`);if(!r.ok)throw Error('Cannot load '+p);return new Uint8Array(await r.arrayBuffer());};
    s.mesh=m;s.loadMeshFrame=frameCache((i:number)=>loadMeshFrame(m,i,get),24);}catch(e){setError('The depth mesh could not be read: '+e);}}}
   if(s.native?.completion){let cached:Promise<Uint32Array>|undefined;s.loadCompletion=()=>cached??=(async()=>{const c=s.native!.completion!;const r=await fetch(`/api/jobs/${j.id}/files/${c.file}`);if(!r.ok)throw Error('Cannot load AI completion');return readNativeFrame(new Uint8Array(await r.arrayBuffer()),c.count);})();}{const an=(s.native as any)?.analysis;if(an?.file==='analysis/objects3d.json'){try{s.analysis=validateAnalysis(await api(`/jobs/${j.id}/files/${an.file}`),s.native!.frames.length);}catch(e){setError('The analysis layer could not be read: '+e);}}}setClip(s);setAudioUrl(s.audio?`/api/jobs/${j.id}/files/${s.audio}`:undefined);}setTab(j.scene&&!['running','queued'].includes(j.status)?'Player':'Studio');}
 async function loadScene(){if(job)await enter(job);}
 // Entering a memory: the stage goes dark first, then the portal reveal runs while the scene loads behind it.
 async function enter(j:Job){if(!j.scene||['running','queued'].includes(j.status)){await select(j);return;}
  if(j.cameraReview||(comparisonIds.length===2&&comparisonIds.includes(j.id))){
   setReveal(0);setRevealed(true);setTab('Player');await select(j);
   const at=Number(new URLSearchParams(location.search).get('at')||0);
   if(Number.isFinite(at))seek(Math.max(0,Math.min(at,j.manifest?.duration||3.003)));
   return;
  }
  setRevealThumb(thumbOf(j));setRevealed(false);setTab('Player');setReveal(r=>r+1);await select(j);}
 const autoOpened=useRef(false);useEffect(()=>{const id=new URLSearchParams(location.search).get('job');const target=jobs.find(j=>j.id===id);if(target&&!autoOpened.current){autoOpened.current=true;void safe(()=>enter(target));}},[jobs]);
 const base=job?`/api/jobs/${job.id}/files/`:'';
 const memories=jobs.filter(j=>j.scene&&!['running','queued','failed'].includes(j.status)).sort((a,b)=>pretty(a.name).localeCompare(pretty(b.name),undefined,{numeric:true}));
 const developing=jobs.filter(j=>!memories.includes(j));
 const name=pretty(job?.name||clip?.name||'');
 const inMemory=tab==='Player';

 return <div className={`app ${inMemory?'in-memory':''} ${idle&&inMemory&&playing&&!sheet?'idle':''}`}>
  <header className="top">
   {inMemory?<button className="back" onClick={leave} aria-label="Back to memories"><span aria-hidden>←</span> Memories</button>
    :<button className="mark" onClick={()=>setTab('Dashboard')} aria-label="MEMO-FOAM home"><span className="lamp" aria-hidden/>memo<span>foam</span></button>}
   {!inMemory&&<nav aria-label="Sections">{TABS.map(([id,label])=><button key={id} aria-current={tab===id?'page':undefined} onClick={()=>setTab(id)}>{label}</button>)}</nav>}
   <div className="actions">
    {!inMemory&&<button className="quiet" disabled={busy} onClick={()=>local.current?.click()}>{busy?"Opening…":"Open a file"}</button>}
    {!inMemory&&<button className="glow" onClick={()=>{setTab('Studio');video.current?.click();}}>Add a memory</button>}
   </div>
  </header>
  <input hidden type="file" ref={local} accept=".exclip,.ply,.safetensors" onChange={e=>{const f=e.target.files?.[0];if(f)safe(async()=>{const d=await decode(f);setRevealThumb(undefined);setRevealed(false);setTab('Player');setReveal(r=>r+1);setClip(d.scene);setAudioUrl(d.audio);setJob(null);setPlaying(false);seek(0);});e.target.value='';}}/>
  <input hidden type="file" ref={video} accept=".mp4,.mov" onChange={e=>{const f=e.target.files?.[0];if(f)safe(async()=>{const form=new FormData();form.append('file',f);const j=await api(`/upload?fps=${fps}&height=${height}`,{method:'POST',body:form});await select(j);});e.target.value='';}}/>
  {error&&<div className="toast" role="alert"><p>{error}</p><button className="quiet" onClick={()=>setError('')}>Dismiss</button></div>}

  {tab==='Dashboard'&&<main className="room">
   <section className="intro">
    <h1>Step back inside.</h1>
    <p>Every video you add becomes a place you can stand in again. Choose a memory to walk into it.</p>
   </section>
   {memories.length===0?<div className="nothing"><p>No memories yet. Add a video and it will appear here as a lit window.</p><button className="glow" onClick={()=>{setTab('Studio');video.current?.click();}}>Add a memory</button><button className="quiet" disabled={busy} onClick={()=>safe(async()=>{await enter(await api('/demo',{method:'POST'}));})}>Try the sample scene</button></div>
   :<div className="windows" role="list">{memories.map((j,i)=><button role="listitem" key={j.id} className="window" style={{'--i':i} as React.CSSProperties} onClick={()=>safe(()=>enter(j))} aria-label={`Enter ${pretty(j.name)}`} title={pretty(j.name)}>
     <span className="pane"><img src={thumbOf(j)} alt="" loading="lazy" onError={e=>{(e.target as HTMLImageElement).style.visibility='hidden';}}/></span>
     <span className="caption"><b>{pretty(j.name)}</b><small>{[secs(j.manifest?.duration),(j as any).analysis?`${Object.values((j as any).analysis as Record<string,number>).reduce((a,b)=>a+b,0)} objects in 3D`:null].filter(Boolean).join(', ')}</small></span>
    </button>)}</div>}
   {developing.length>0&&<section className="developing"><h2>Still developing</h2><ul>{developing.map(j=><li key={j.id}><button onClick={()=>safe(()=>select(j))}><span>{pretty(j.name)}</span><small>{j.status==='failed'?'Stopped before finishing. Open to see why.':j.stage}</small>{['running','queued'].includes(j.status)&&<i style={{'--p':j.progress} as React.CSSProperties}/>}</button></li>)}</ul></section>}
  </main>}

  {inMemory&&<main className="theatre">
   <div className="stage">
    <div className="viewport">
     {job?.cameraReview&&cameraReview?<CameraReview src={base+"camera-review.mp4"} time={clock} playing={playing}/>:<Viewer clip={clip} time={clock} quality={quality} onStats={setStats} reset={reset} view={view}/>}
    </div>
   </div>
   <div className="portal-title" aria-live="polite"><span>{name}</span></div>
   <Reveal run={reveal} thumb={revealThumb} onDone={()=>{setRevealed(true);if(!playingRef.current&&(!audioUrl||navigator.userActivation?.hasBeenActive))window.dispatchEvent(new Event('clip-toggle'));}}/>
   <div className={`card ${revealed?'shown':''}`}><h2>{name}</h2>{clip&&<p>{secs(clip.duration)} of {clip.analysis?`recorded moment · ${clip.analysis.objects.length} objects understood`:'recorded moment'}</p>}</div>
   <div className="dock" role="toolbar" aria-label="Playback">
    <button className="play" disabled={!clip} onClick={()=>void toggle()} aria-label={playing?'Pause':'Play'}>{playing?<svg viewBox="0 0 20 20" aria-hidden><rect x="5" y="4" width="3.4" height="12" rx="1"/><rect x="11.6" y="4" width="3.4" height="12" rx="1"/></svg>:<svg viewBox="0 0 20 20" aria-hidden><path d="M6 3.8v12.4c0 .6.7 1 1.2.7l9.4-6.2a.8.8 0 0 0 0-1.4L7.2 3.1c-.5-.3-1.2.1-1.2.7z"/></svg>}</button>
    <span className="time">{clock2(position)}</span>
    <input className="scrub" aria-label="Seek" type="range" min="0" max={clip?.duration||1} step="any" value={position} style={{'--p':clip?position/clip.duration:0} as React.CSSProperties} onChange={e=>seek(+e.target.value)}/>
    <span className="time dim">{clock2(clip?.duration||0)}</span>
    <span className="sep"/>
    <button className={`tog ${musicOn?'on':''}`} aria-pressed={musicOn} onClick={()=>setMusicOn(m=>!m)} title="Background music (M)">Music</button>
    <button className={`tog ${loop?'on':''}`} aria-pressed={loop} onClick={()=>setLoop(l=>!l)} title="Loop (L)">Loop</button>
    {comparisonIds.length===2&&<span className="seg" role="group" aria-label="Reconstruction comparison">{comparisonIds.map((id,index)=><button key={id} disabled={busy||!jobs.some(j=>j.id===id&&j.scene)} className={job?.id===id?'on':''} aria-pressed={job?.id===id} onClick={()=>compareTo(id)}>{comparisonLabels[index]||(index===0?'Current':'Multiframe')}</button>)}</span>}
    {job?.cameraReview&&<span className="seg" role="group" aria-label="Camera study"><button aria-pressed={cameraReview} className={cameraReview?"on":""} onClick={()=>setCameraReview(true)}>Camera views</button><button aria-pressed={!cameraReview} className={!cameraReview?"on":""} onClick={()=>setCameraReview(false)}>Depth splats</button></span>}
    <span className="seg" role="group" aria-label="View"><button className={view==='normal'?'on':''} aria-pressed={view==='normal'} onClick={()=>setView('normal')}>Normal</button><button className={view==='analysis'?'on':''} aria-pressed={view==='analysis'} disabled={!hasAnalysis} title={hasAnalysis?'Every understood object in 3D (V)':'This memory has no analysis layer. Make it with “Make memory from video.command”.'} onClick={()=>setView('analysis')}>Analysis</button></span>
    <button className={`tog ${pixel?'on':''}`} aria-pressed={pixel} disabled={!clip?.native} onClick={()=>setPixel(p=>!p)} title="Square pixels, edges breaking into drifting flecks, dark teal grade (P)">Pixelated</button>
    <button className={`tog settings-toggle ${sheet?'on':''}`} aria-expanded={sheet} onClick={()=>setSheet(s=>!s)}>Settings</button>
    <button className="tog" onClick={()=>setReset(r=>r+1)} title="Return to where the video was filmed">Recenter</button>
    <button className="tog" onClick={fullscreen} title="Full screen (F)">{full?'Exit full screen':'Full screen'}</button>
    {xr.supported&&<button className="tog vr" onClick={()=>{const x=(window as any).__memoXR;if(!x)return;if(xr.presenting)x.exit();else x.enter().catch((e:any)=>setError('Could not start VR: '+(e?.message||e)));}} title="View this memory in a VR headset (Meta Quest browser). Left stick walks, right stick turns and flies, trigger plays/pauses">{xr.presenting?'Exit VR':'Enter VR'}</button>}
   </div>
   {pixel&&<aside className={`pxpanel ${pixelPanel?'':'closed'}`} aria-label="Pixelated settings">
    <h3><button className="pxhead" aria-expanded={pixelPanel} onClick={()=>setPixelPanel(o=>!o)}>Pixelated <span aria-hidden>{pixelPanel?'▾':'▸'}</span></button>
     {pixelPanel&&<button className="pxreset" onClick={()=>setPixelTune({...PIXEL_DEFAULTS})}>Reset</button>}</h3>
    {pixelPanel&&PIXEL_CONTROLS.map(c=><label key={c.key}><span>{c.label}</span><i>{c.fmt(pixelTune[c.key])}</i>
     <input type="range" min={c.min} max={c.max} step={c.step} value={pixelTune[c.key]} onChange={e=>{const v=+e.target.value;setPixelTune(t=>({...t,[c.key]:v}));}}/></label>)}
   </aside>}
   {tab==='Player'&&markLayers&&surface==='mesh'&&clip?.mesh?.plate&&<aside className="layer-key" aria-label="Render layers">
    <span><i style={{background:'#14b8ff'}}/>Source video surface</span>
    {plateOn&&<span><i style={{background:'#ff5c0f'}}/>{clip.mesh.plate.paint_masks?'Painted pixels':'Inpainted background'} ({({lama:'LaMa',propainter:'ProPainter'} as Record<string,string>)[clip.mesh.plate.model]??clip.mesh.plate.model})</span>}
    {clip.mesh.edge_extension!==false&&<span><i style={{background:'#a661ff'}}/>Edge extension</span>}
   </aside>}
   {view==='analysis'&&clip?.analysis&&<aside className="analysis" aria-label="Objects in view">
    <h3>In view <small>{seen.length} of {clip.analysis.objects.length} tracked</small></h3>
    <div className="cats">{Object.entries(clip.analysis.categories).filter(([c])=>clip.analysis!.objects.some(o=>o.category===c)).map(([c,col])=><button key={c} className={hidden.has(c)?'off':''} aria-pressed={!hidden.has(c)} onClick={()=>toggleCat(c)}><i style={{background:col}}/>{c} <b>{seen.filter(o=>o.category===c).length}</b></button>)}</div>
    <ul>{seen.slice(0,14).map(o=><li key={o.id}><i style={{background:o.color}}/><span>{o.name}</span><small>{o.distance<10?o.distance.toFixed(1):Math.round(o.distance)} m{o.moving?` · ${o.speed.toFixed(1)} m/s`:''}</small></li>)}{seen.length>14&&<li className="more">+{seen.length-14} more</li>}</ul>
    <p>Boxes are monocular estimates; distance and speed are relative to the camera.</p>
   </aside>}
   {askMusic&&tab==='Player'&&<div className="music-ask" role="dialog" aria-label="Ambient music">
    <p>Play ambient music with this memory?</p>
    <div className="buttons"><button className="glow" onClick={()=>answerMusic(true)}>Yes, play music</button><button onClick={()=>answerMusic(false)}>No thanks</button></div>
    <label className="check"><input type="checkbox" checked={rememberMusic} onChange={e=>setRememberMusic(e.target.checked)}/> Remember my choice</label>
   </div>}
   {sheet&&<div className="sheet" role="dialog" aria-label="Playback settings">
    <div className="rows">
     <label className="check"><input type="checkbox" checked={!musicRemembered} onChange={e=>{const ask=e.target.checked;setMusicRemembered(!ask);if(ask)localStorage.removeItem('memo-music-remember');else localStorage.setItem('memo-music-remember',musicOn?'on':'off');}}/> Ask about music when opening a memory</label>
     <label>Original sound<input aria-label="Original sound volume" type="range" min="0" max="1" step=".01" value={volume} onChange={e=>setVolume(+e.target.value)}/></label>
     {clip?.mesh&&clip.loadNativeFrame&&<label>Surface<select aria-label="Surface" value={surface} onChange={e=>setSurface(e.target.value as 'mesh'|'splats')}><option value="mesh">Depth mesh (video texture)</option><option value="splats">SHARP splats</option></select></label>}
     {clip?.mesh?.plate&&surface==='mesh'&&<label className="check"><input type="checkbox" checked={plateOn} onChange={e=>setPlateOn(e.target.checked)}/> Inpainted background behind people</label>}
     {clip?.mesh?.plate&&surface==='mesh'&&<label className="check"><input type="checkbox" checked={markLayers} onChange={e=>setMarkLayers(e.target.checked)}/> Color render layers</label>}
     {clip?.mesh?.plate?.paint_masks&&surface==='mesh'&&<label className="check"><input type="checkbox" checked={paintEffect} onChange={e=>setPaintEffect(e.target.checked)}/> Holographic fill</label>}
     {(clip?.mesh?.bits===14)&&surface==='mesh'&&<label>Water relief<input aria-label="Water relief" type="range" min="0" max="2" step=".1" value={relief} onChange={e=>setRelief(+e.target.value)}/></label>}
     {((clip?.native as any)?.fill||(clip?.native as any)?.imagined?.model==='propainter')&&(!clip?.mesh||surface==='splats'||(clip.native as any).fill?.meshFallback!==false)&&<label className="check"><input type="checkbox" checked={fillOn} onChange={e=>{setFillOn(e.target.checked);(window as any).__memoFill=e.target.checked;}}/> {(clip?.native as any)?.imagined?.model==='propainter'?'ProPainter background fill':'Fill hidden areas when moving'}</label>}
     <label>Detail<select value={quality} onChange={e=>setQuality(e.target.value)}>{['Compact','Standard','High','Maximum'].map(q=><option key={q}>{q}</option>)}</select></label>
     {clip?.camera_views&&<label>Viewpoint<select aria-label="Camera view" defaultValue={new URLSearchParams(location.search).get('view')||'original'} onChange={e=>window.dispatchEvent(new CustomEvent('clip-camera',{detail:e.target.value}))}>{clip.camera_views.map(v=><option key={v.id} value={v.id}>{v.label}</option>)}</select></label>}
     {clip?.native?.completion&&<label className="check"><input type="checkbox" checked={clip.completion_enabled!==false} onChange={e=>setClip({...clip,completion_enabled:e.target.checked})}/> Show AI-filled edges</label>}
    </div>
    <p className="keys">Drag to look around · W A S D to walk · Q E down and up · V switch Normal / Analysis · P Pixelated · Space to pause · M music · Esc to leave</p>
    <p className="stats">{stats}</p>
   </div>}
  </main>}

  {tab==='Studio'&&<main className="page">
   <h1>{job?pretty(job.name):'Add a memory'}</h1>
   <p className="lede">An MP4 or MOV up to a minute long. The video stays on this computer.</p>
   <div className="form"><label>Frames per second to sample<input type="number" min="1" max="30" value={fps} onChange={e=>setFps(+e.target.value)}/></label><label>Working height<select value={height} onChange={e=>setHeight(+e.target.value)}>{[240,480,720,1080].map(h=><option key={h}>{h}</option>)}</select></label><button className="glow" onClick={()=>video.current?.click()}>Choose a video</button></div>
   {job&&<section className="work">
    {job.manifest&&<img className="thumb" src={base+'thumbnail.jpg'} alt=""/>}
    <div>
     <div className="meter"><i style={{'--p':job.progress} as React.CSSProperties}/></div><p>{job.stage}</p>{job.error&&<pre className="err">{job.error}</pre>}
     <div className="buttons">
      <button className="glow" disabled={['queued','running'].includes(job.status)||!job.manifest} onClick={()=>safe(async()=>{setJob(await api(`/jobs/${job.id}/memory`,{method:'POST'}));})}>Build memory (3D splats + analysis)</button>
      {job.scene&&<button onClick={()=>safe(loadScene)}>Enter this memory</button>}
     </div>
     {job.manifest&&<p className="meta">{job.manifest.frames.length} frames sampled from {job.manifest.duration.toFixed(1)} s of video. <a href={base+'manifest.json'} target="_blank">Processing details</a>{job.preview&&<> · <a href={base+'gaussian-preview.mp4'} download>Download preview video</a></>}</p>}
    </div>
   </section>}
   <p className="fine-print">Each video frame becomes its own 3D splat (Apple SHARP), and SAM 3 understands every frame so each person, car, building, plant, cloud or stretch of water gets a tracked 3D box in the Analysis view. About 8 s per frame on an Apple silicon Mac. “Make memory from video.command” does the same from Finder.</p>
  </main>}

  {tab==='Inspector'&&<main className="page wide">
   <h1>Look around the edges</h1>
   <p className="lede">{job?.coverage?.native_gpu?'Saved checks at the start, middle and end, each with the viewpoint shifted 4 cm sideways.':'Six test views shifted around the original camera. White areas had nothing to show from that angle.'}</p>
   <div className="form"><label hidden={!!job?.coverage?.native_gpu}>Shift in metres<input type="number" value={distance} min=".01" max="1" step=".05" onChange={e=>setDistance(+e.target.value)}/></label><button className="glow" disabled={!job?.scene||['queued','running'].includes(job?.status||'')} onClick={()=>safe(async()=>{setJob(await api(`/jobs/${job!.id}/coverage?distance=${distance}`,{method:'POST'}));})}>{job?.coverage?.native_gpu?'Load saved checks':'Render the six views'}</button></div>
   {!job&&<p className="fine-print">Open a memory first, then come back here.</p>}
   <div className="views">{job?.coverage?.views.map((v:any)=><figure key={v.name}><div><img src={base+`coverage/${v.name}.png`} alt={`${v.name} view`}/><img src={base+`coverage/${v.name}-unobserved.png`} alt={`${v.name} gaps`}/></div><figcaption><b>{v.name}</b> {(v.alpha_coverage*100).toFixed(1)}% filled</figcaption><label>Add an image for this view<input type="file" accept="image/png,image/jpeg" onChange={e=>{const f=e.target.files?.[0];if(f)safe(async()=>{const form=new FormData();form.append('file',f);await api(`/jobs/${job!.id}/hypothesis?view=${v.name}`,{method:'POST',body:form});alert('Saved as a low-confidence suggestion. It is not merged into the scene.');});}}/></label></figure>)}</div>
  </main>}

  {tab==='Export'&&<main className="page">
   <h1>Keep it</h1>
   <p className="lede">{job?`Save “${pretty(job.name)}” as one .exclip file you can open again later.`:'Open a memory first, then come back here to save it.'}</p>
   <div className="form"><label>Detail<select value={quality} onChange={e=>setQuality(e.target.value)}>{['Compact','Standard','High','Maximum'].map(q=><option key={q}>{q}</option>)}</select></label><button className="glow" disabled={!job?.scene} onClick={()=>safe(async()=>{const r=await api(`/jobs/${job!.id}/export?quality=${quality}`,{method:'POST'});setSize(r.bytes);const a=document.createElement('a');a.href=r.url;a.download=pretty(job!.name)+'.exclip';a.click();})}>Save .exclip</button></div>
   {size&&<p className="meta">Saved, {(size/1048576).toFixed(1)} MB.</p>}
   <p className="fine-print">{clip?.provenance}</p>
  </main>}

  {busy&&!inMemory&&<div className="busy" aria-live="polite">Working</div>}
  <audio ref={audio} src={audioUrl} preload="auto" onError={()=>{if(audioUrl){setError('This memory has no playable sound. The picture still plays.');setAudioUrl(undefined);}}}/>
  <audio ref={music} src="/audio/ambient.mp3" loop preload="auto"/>
 </div>;
}createRoot(document.getElementById('root')!).render(<App/>);
