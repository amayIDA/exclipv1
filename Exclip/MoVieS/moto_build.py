from pathlib import Path
out=Path('out/Motocross')
html=Path('out/Field-Study/Explore.html').read_text(encoding='utf8').replace('Field ride · Field study','Motocross · Track study').replace('Field study','Motocross').replace('720 × 540','1920 × 1080').replace('width="720" height="540"','width="1920" height="1080"').replace('aspect-ratio:4/3','aspect-ratio:16/9').replace('133.333cqh','177.777cqh').replace('max="1459"','max="59"')
html=html.replace('<audio id="audio" src="manual-data/audio.m4a" preload="auto"></audio>','').replace('<button id="wide">','<button id="speed" title="Change speed">1×</button><button id="loop" aria-pressed="true">Loop on</button><button id="wide">')
(out/'Explore.html').write_text(html,encoding='utf8')
js=Path('field.jsx').read_text(encoding='utf8').replace(', audio=el("audio")','').replace('720,540','1920,1080').replace('48.67 s','2.00 s').replace('),17);','),60);')
js=js[:js.index('function pause()')]+'''let raf=0, start=0, rate=1, loop=true;
function pause(){cancelAnimationFrame(raf);release();playing=false;play.textContent="Play"}
function tick(now){
  if(!playing)return;
  const index=Math.max(0,Math.floor((now-start)*rate*.03));
  if(index>=frames.length&&!loop){pause();seek(frames.length-1);return}
  seek(index%frames.length);
  raf=requestAnimationFrame(tick);
}
function toggle(){
  if(playing)return pause();
  if(+scrub.value===frames.length-1)seek(0);
  start=performance.now()-time.current*1000/rate;
  playing=true;play.textContent="Pause";raf=requestAnimationFrame(tick);
}
play.onclick=toggle;
el("speed").onclick=()=>{
  rate=rate===1 ? .5 : rate===.5 ? .25 : 1;
  start=performance.now()-time.current*1000/rate;
  el("speed").textContent=rate+"×";
};
el("loop").onclick=()=>{
  loop=!loop;el("loop").textContent=loop?"Loop on":"Loop off";el("loop").setAttribute("aria-pressed",String(loop));
};
'''+js[js.index('scrub.oninput='):]
js=js.replace('  scrub.value=i;', '''  if(!playing)showFrame(i);
}
function showFrame(i){
  scrub.value=i;''').replace('  ctx.clearRect','  showFrame(i);\n  ctx.clearRect')
js=js.replace('playing=false;play.textContent','playing=false;time.current=frames[+scrub.value].timestamp;play.textContent')

Path('moto.jsx').write_text(js,encoding='utf8')
s=Path('build_field.cjs').read_text(encoding='utf8').replace('field.jsx','moto.jsx').replace('Field-Study','Motocross')
s=s[:s.index('    const z=p.position')]+'''    const dir=new T.Vector3(.23,.08,1).normalize().applyQuaternion(new T.Quaternion().fromArray(p.quaternion));
    controls.target.fromArray(p.target);
    camera.position.copy(controls.target).addScaledVector(dir,Math.max(11,p.distance*1.1));controls.update();
'''+s[s.index('  (window as any).focusAt=')-5:]
s=s.replace('const fade=Math.round(32*T.MathUtils.clamp((.62-delta)/.51,0,1));','''const turn=camera.quaternion.angleTo(new T.Quaternion().fromArray(pose.quaternion));
          const move=delta/pose.distance;
          const fade=Math.round(64*T.MathUtils.smoothstep(1-Math.max(move/.29,turn/.37),0,1));''').replace('1-delta/.025','1-delta/.06')
s=s.replace('const alpha=T.DataUtils.toHalfFloat(fade/32);','''const strength=(fade/64)**2;
              const alpha=T.DataUtils.toHalfFloat(strength);
              if(fade>0 && !frame.falloff){
                const a=ext.extArrays[0],xyz=new Float32Array(a.buffer,a.byteOffset,a.length);
                const origin=new T.Vector3().fromArray(pose.position);
                const inv=new T.Quaternion().fromArray(pose.quaternion).invert();
                const pt=new T.Vector3();
                const weights=frame.falloff=new Uint8Array(frame.count-frame.edgeEnd);
                for(let j=frame.edgeEnd;j<frame.count;j++){
                  pt.set(xyz[j*4],-xyz[j*4+1],-xyz[j*4+2]).sub(origin).applyQuaternion(inv);
                  const border=Math.min(960-Math.abs(4816*pt.x/pt.z),540-Math.abs(4816*pt.y/pt.z));
                  weights[j-frame.edgeEnd]=Math.round(255*T.MathUtils.smoothstep(border,0,112));
                }
              }''')
s=s.replace('for(let j=frame.subjectCount*4+3;j<frame.count*4;j+=4)ext.extArrays[0][j]=j<frame.edgeEnd*4?edgeAlpha:alpha;', '''const borderMix=1-T.MathUtils.smoothstep(fade,55,64);
              const lut=Uint16Array.from({length:256},(_,k)=>T.DataUtils.toHalfFloat(strength*(1-borderMix*(1-k/255))));
              for(let j=frame.subjectCount;j<frame.edgeEnd;j++)ext.extArrays[0][j*4+3]=edgeAlpha;
              for(let j=frame.edgeEnd;j<frame.count;j++)ext.extArrays[0][j*4+3]=fade===0||fade===64?alpha:lut[frame.falloff[j-frame.edgeEnd]];''')
Path('build_moto.cjs').write_text(s,encoding='utf8')
s=Path('temp/checkfield.mjs').read_text().replace('Field-Study','Motocross').replace('1460','60').replace('||!audio','')
s=s[:s.index('if(s.native.capture_poses')]+s[s.index('const env='):]
Path('temp/checkmoto.mjs').write_text(s,encoding='utf8')

