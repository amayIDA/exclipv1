from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
import sys,re,subprocess,json,zipfile
root=Path(__file__).resolve().parent
living='--living' in sys.argv
v4=living or '--v4' in sys.argv
v3='--v3' in sys.argv
port=5190 if living else 5189 if v4 else 5188 if v3 else 5187
tmp=root/('temp/living' if living else 'temp/compact4' if v4 else 'temp/compact3' if v3 else 'temp/compact')
tmp.mkdir(parents=True,exist_ok=True)
v=root/'viewer'
player=(v/'player.jsx').read_text(encoding='utf8')
player=player[:player.index('window.manualChunk=')]+player[player.index('function modeLabel'):]
player=player.replace("new Audio('manual-data/'+clip.audio)","new Audio(window.audioURL)")
(tmp/'webplayer.jsx').write_text(player,encoding='utf8')
build=(v/'build.cjs').read_text(encoding='utf8').replace("path.join(__dirname,'player.jsx')","path.join(__dirname,'webplayer.jsx')").replace("../../../MEMO-mine","../../../../MEMO-mine")
build+="\nesbuild.buildSync({entryPoints:[path.join(root,'src/codec.ts')],bundle:true,platform:'browser',globalName:'studio',outfile:path.join(__dirname,'web.js')});"
(tmp/'build.cjs').write_text(build,encoding='utf8')
subprocess.run(['node',str(tmp/'build.cjs'),str(tmp)],check=True)
names=['Camper','Campfire','Lakeshore','Motocross']
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*a):pass
 def do_GET(self):
  if self.headers.get('Host') not in (f'127.0.0.1:{port}',f'localhost:{port}'):return self.send_error(403)
  if self.path=='/favicon.ico':
   self.send_response(204);self.end_headers();return
  match=re.fullmatch(r'/(current|smaller|v3|v4|living)/([0-3])/(|clip|forest.wav|fire.wav|living.js|web.js|viewer.js|universal.js|source/[0-9]+\.jpg)',self.path)
  if not match:return self.send_error(404)
  mode,num,key=match.groups()
  choices={}
  for m,d in ([('living','Ultra-Compact4')] if living else [('v4','Ultra-Compact4')] if v4 else [('v3','Ultra-Compact3')] if v3 else [('current','Ultra-Compact'),('smaller','Ultra-Compact2')]):
   for path in sorted((root/'out'/d).glob('Ultra-EXCLIP-*/Part-001/*.exclip')):
    i=next((i for i,k in enumerate(['-01-','-03-','-09-','input_video']) if k in path.stem),None)
    if i is not None:choices[m,str(i)]=path
  f=choices.get((mode,num))
  if not f:return self.send_error(404)
  size=f.stat().st_size
  mime='text/javascript'
  if key=='clip':
   r=re.fullmatch('bytes=([0-9]+)-([0-9]+)',self.headers.get('Range',''))
   if not r:return self.send_error(416)
   a,b=map(int,r.groups())
   if not (0<=a<=b<size) or b-a>268435456:return self.send_error(416)
   with f.open('rb') as fp:fp.seek(a);data=fp.read(b-a+1)
   mime='application/octet-stream'
  elif key.startswith('source/'):
   data=(root/'out'/f.parents[1].name/'Part-001'/key).read_bytes();mime='image/jpeg'
  elif key in ('forest.wav','fire.wav') and living:
   data=(root/'temp/ambience'/key).read_bytes();mime='audio/wav'
  elif key:data=((v if key in ('living.js','universal.js') else tmp)/key).read_bytes()
  else:
   mime='text/html; charset=utf-8'
   with zipfile.ZipFile(f) as z:s=json.loads(z.read('scene.json'))
   n=s['native'];w,h=n['rasterization']['reference_size']
   items=''.join(f'<option value="/{m}/{i}/" {"selected" if (m,i)==(mode,num) else ""}>{names[int(i)]} · {p.stat().st_size/1e6:.1f} MB</option>' for (m,i),p in choices.items())
   html=(v/'index.html').read_text(encoding='utf8')
   for k,val in dict(NAME=names[int(num)],W=w,H=h,ASPECT=w/h*100,FPS=s['source_timing']['nominal_fps'],LAST=len(n['frames'])-1,PARTS='<select id="parts" aria-label="Choose EXCLIP">'+items+'</select>').items():html=html.replace('@'+k+'@',str(val))
   html=html.split('<script src="manual-data/scene.js"')[0]+'''<script src="web.js"></script><script>
function makeFile(url){
return {name:'view.exclip',size:SIZE,slice:(a,b=SIZE)=>({arrayBuffer:async()=>{
const r=await fetch(url,{headers:{Range:'bytes='+a+'-'+(b-1)}});if(r.status!==206)throw Error('Read failed');return r.arrayBuffer()}})}
}
async function start(){
const url=new URL('clip',location.href).href;
const {scene,audio}=await studio.decode(makeFile(url))
if(scene.native.container.layout==='ultra-v4'&&window.Worker){
  // Separate reader caches keep color prediction off the camera and draw loop.
  const source="importScripts("+JSON.stringify(new URL('web.js',location.href).href)+");"+
    makeFile.toString()+";const ready=studio.decode(makeFile("+JSON.stringify(url)+"));"+
    "onmessage=async({data:{id,i}})=>{try{const frame=await (await ready).scene.loadNativeFrame(i);"+
    "const bytes=frame.slice();postMessage({id,bytes},[bytes.buffer])}catch(e){postMessage({id,error:e.message})}}";
  const workerURL=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
  const original=scene.loadNativeFrame;
  let id=0;
  function reader(){
    const worker=new Worker(workerURL),pending=new Map();
    let failed=false;
    worker.onmessage=({data})=>{
      const entry=pending.get(data.id);
      if(!entry)return;
      pending.delete(data.id);
      entry.resolve(data.error?original(entry.i):data.bytes)
    };
    worker.onerror=()=>{
      failed=true;
      for(const entry of pending.values())entry.resolve(original(entry.i));
      pending.clear();worker.terminate()
    };
    return i=>failed?original(i):new Promise(resolve=>{
      pending.set(++id,{i,resolve});worker.postMessage({id,i})
    })
  }
  const workers=[reader(),reader()];
  URL.revokeObjectURL(workerURL);
  scene.loadNativeFrame=studio.frameCache(i=>workers[i%2](i),20);
}
window.manualScene=scene;window.bookmarks=scene.native.capture_poses;window.audioURL=audio;
const [width,height]=scene.native.rasterization.reference_size;
window.calibration={width,height,focal:scene.native.capture_intrinsics[0]}
for(const src of ['viewer.js','universal.js'])await new Promise((ok,no)=>{let s=document.createElement('script');s.src=src;s.onload=ok;s.onerror=no;document.body.append(s)})
document.querySelector('#compare').click()
}
start().catch(e=>document.querySelector('#status').textContent=e.message)
</script></body></html>'''.replace('SIZE',str(size))
   if living:
    layers=[dict(file='forest.wav',gain=1.5),dict(file='fire.wav',point=[.92,-.77,-3.02],gain=.6)] if num=='0' else []
    html=html.replace('window.manualScene=scene;', 'window.livingDefault=true;window.memoryAmbience='+json.dumps(layers)+';window.manualScene=scene;').replace("'viewer.js','universal.js'","'viewer.js','universal.js','living.js'").replace(' · 3D comparison',' · Living Memory')
   data=html.encode()
  self.send_response(206 if key=='clip' else 200)
  if key=='clip':self.send_header('Content-Range',f'bytes {a}-{b}/{size}')
  self.send_header('Content-Type',mime);self.send_header('Content-Length',str(len(data)));self.send_header('Cache-Control','no-store');self.end_headers()
  try:self.wfile.write(data)
  except ConnectionError:pass
ThreadingHTTPServer(('127.0.0.1',port),Handler).serve_forever()

