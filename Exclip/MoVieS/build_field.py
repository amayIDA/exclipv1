from pathlib import Path
out=Path('out/Field-Study')
html=Path('out/Full-Manual/Explore.html').read_text(encoding='utf8')
html=html.replace('Full journey','Field study').replace('Field ride &nbsp;', 'Field study &nbsp;')
html=html.replace('</style>',"""#views{flex:1;min-height:0;display:flex;gap:2px;background:#27332e}
.pane{flex:1;min-width:0;display:flex;position:relative;align-items:center;justify-content:center;background:#070a09;overflow:hidden}
.pane b{position:absolute;left:14px;top:14px;background:#101514dc;color:#fff;border-radius:6px;font-size:12px;letter-spacing:1px;padding:7px 11px;z-index:1;pointer-events:none}
#stage,#photo{width:100%!important;height:auto;aspect-ratio:4/3;max-height:100%;object-fit:contain;flex:none;max-width:133.333cqh}
.pane{container-type:size}
#compare[aria-pressed=true]{background:#b6f8c9;color:#102619}
#views.single #left{display:none}
@media(max-width:800px){#views{flex-direction:column}header,footer,nav{gap:6px}button{padding:6px 9px}footer small{display:none}}
</style>""").replace('</button></div><span id="status">','</button><button id="compare" aria-pressed="true">Compare source</button></div><span id="status">')
html=html.replace('<main id="stage"></main>','''<section id="views"><div class="pane" id="left"><b>SOURCE VIDEO</b><canvas width="720" height="540" id="photo"></canvas></div><div class="pane"><b>3D RECONSTRUCTION</b><main id="stage"></main></div></section>''')
(out/'Explore.html').write_text(html,encoding='utf8')
js=Path('ride.jsx').read_text(encoding='utf8')
js=js.replace('function seek(i){','''const photos=new Map();
function sourceImage(i){
  if(!photos.has(i)){
    const img=new Image();
    img.src="source/"+i+".jpg";
    photos.set(i,img.decode().then(()=>img).catch(()=>null));
    if(photos.size>12)photos.delete(photos.keys().next().value);
  }
  return photos.get(i);
}
const ctx=el('photo').getContext('2d');
window.photoFor=sourceImage;
window.presentSource=(i,img)=>{
  ctx.clearRect(0,0,720,540);
  if(img)ctx.drawImage(img,0,0);
  else {ctx.fillStyle="white";ctx.fillText("Source frame unavailable",20,60)}
  el('status').textContent=modeLabel()+"  ·  frame "+(i+1)+"/"+frames.length;
};
el('compare').onclick=()=>{
  const single=el('views').classList.toggle('single');
  el('compare').setAttribute('aria-pressed',String(!single));
};
cameraMode(true);
function seek(i){
  if(i>=0&&i<frames.length)sourceImage(i);
''')
js=js[:js.index('onStats={msg=>')]+"onStats={msg=>{if(msg.includes('Could not'))el('status').textContent=msg}}/>);"
js=js.replace('seek(0);\ncreateRoot','seek((Number(new URLSearchParams(location.hash.slice(1)).get("frame"))||1)-1);\ncreateRoot')
Path('field.jsx').write_text(js,encoding='utf8')
s=Path('build_ride.cjs').read_text(encoding='utf8').replace('ride.jsx','field.jsx').replace('Full-Manual','Field-Study')
s=s.replace('let sortingRide=false','let lastFade=-1,lastEdge=-1;let sortingRide=false')
s=s.replace('const changed=presented!==displayed', '''// Detail splats are valid around their source viewpoint only.
          const pose=ride.bookmarks[displayed];
          const delta=camera.position.distanceTo(new T.Vector3().fromArray(pose.position));
          const fade=Math.round(32*T.MathUtils.clamp((.62-delta)/.51,0,1));
          const edge=Math.round(16*T.MathUtils.clamp(1-delta/.025,0,1));
          const changed=lastEdge!==edge||lastFade!==fade||presented!==displayed''')
s=s.replace('sortingRide=true;', '''sortingRide=true;
            const ext=mesh.extSplats;
            const frame=native.frames[displayed] as any;
            if(ext && frame.subjectCount && (lastEdge!==edge||presented!==displayed||lastFade!==fade||lastMesh!==mesh)){
              const alpha=T.DataUtils.toHalfFloat(fade/32);
              const edgeAlpha=T.DataUtils.toHalfFloat(edge/16);
              for(let j=frame.subjectCount*4+3;j<frame.count*4;j+=4)ext.extArrays[0][j]=j<frame.edgeEnd*4?edgeAlpha:alpha;
              ext.textures[0].needsUpdate=true;
              mesh.updateVersion();
            }''')
s=s.replace('void spark.update({scene,camera:sortedCamera}).then(()=>{','void Promise.all([spark.update({scene,camera:sortedCamera}),ride.photoFor(index)]).then(([,img])=>{')
s=s.replace('presented=index;', 'ride.presentSource(index,img);lastEdge=edge;lastFade=fade;presented=index;')
Path('build_field.cjs').write_text(s,encoding='utf8')
