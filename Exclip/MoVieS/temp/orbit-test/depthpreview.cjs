const {chromium}=require('playwright-core'),fs=require('fs')
;(async()=>{const b=await chromium.launch({channel:'chrome',args:['--enable-gpu','--use-angle=d3d11']})
try{const p=await b.newPage({viewport:{width:1440,height:960}})
p.on('pageerror',e=>console.log(e.message));p.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,300))})
await p.goto('http://127.0.0.1:5190/living/0/#frame=31&preview=side')
await p.waitForFunction(()=>document.querySelector('#play').textContent==='Pause');await p.evaluate(()=>{document.querySelector('#manual').click();const cam=__memoDebug.getCamera();cam.position[0]=.78;__memoDebug.setCamera(cam.position,cam.target)})
await p.waitForTimeout(500)
await p.exposeFunction('saveClip',data=>fs.writeFileSync('temp/depth-preview.webm',Buffer.from(data,'base64')))
await p.evaluate(async()=>{
const canvas=document.querySelector('#stage canvas'),out=document.createElement('canvas')
out.width=1280;out.height=720;const ctx=out.getContext('2d')
const stream=out.captureStream(30),rec=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp9',videoBitsPerSecond:10000000})
const chunks=[];rec.ondataavailable=e=>chunks.push(e.data)
const done=new Promise(ok=>rec.onstop=ok)
const cam=__memoDebug.getCamera()
const renderer=WebGL2RenderingContext.prototype,draw=renderer.drawElements
let count=0
renderer.drawElements=function(...args){const v=draw.apply(this,args);if(this.canvas===canvas&&args[1]===6){ctx.drawImage(canvas,0,0,1280,720);count++}return v}
await new Promise(r=>setTimeout(r,300))
if(!count)throw Error('No rendered frames')
rec.start()
const start=performance.now()
await new Promise(resolve=>{function tick(t){
let s=(t-start)/1000
if(s>7.5)return resolve()
const pos=cam.position.slice()
pos[0]=.78-.19*(1-Math.cos(2*Math.PI*s/7.5))
pos[1]=.055*Math.sin(s*.84)
__memoDebug.setCamera(pos,cam.target)
requestAnimationFrame(tick)
}requestAnimationFrame(tick)})
rec.stop();await done
const file=new Blob(chunks),r=new FileReader()
await new Promise(ok=>{r.onload=ok;r.readAsDataURL(file)})
await saveClip(r.result.split(',')[1])
})
}finally{await b.close()}})()


