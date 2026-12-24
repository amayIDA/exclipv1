const {chromium}=require('playwright-core')
;(async()=>{const b=await chromium.launch({channel:'chrome',args:['--enable-gpu','--use-angle=d3d11']})
try{
 const p=await b.newPage({viewport:{width:1320,height:960}})
 p.on('pageerror',e=>console.log(e.message));p.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,520))})
 await p.goto('http://127.0.0.1:5190/living/0/')
 await p.waitForFunction(()=>document.querySelector('#play').textContent==='Pause',null,{timeout:7000})
 await p.click('#play');await p.addStyleTag({content:'#stage{width:960px!important;height:540px!important;max-width:none!important;flex:none!important}.pane b,.canvas>div:has([data-memo-detail]){display:none!important}'})
 const canvas=p.locator('#stage canvas')
 for(const [i,x,y] of [[30,.7,0],[247,0,.75],[154,-.7,0],[30,0,0]]){
 await p.evaluate(i=>{document.querySelector('#original').click();let s=document.querySelector('#scrub');s.value=i;s.dispatchEvent(new Event('input'))},i)
 await p.waitForFunction(i=>Number(document.querySelector('#stage canvas').dataset.frame)===i,i)
 await p.waitForTimeout(1050)
 if(x||y)await p.evaluate(([x,y])=>{document.querySelector('#manual').click();const cam=__memoDebug.getCamera();cam.position[0]+=x;cam.position[1]+=y;__memoDebug.setCamera(cam.position,cam.target)},[x,y])
 for(const on of [true,false]){
 await p.evaluate(on=>{let el=document.querySelector('[data-dissolve]');if(el.getAttribute('aria-pressed')!==String(on))el.click()},on)
 await p.waitForTimeout(500)
 await canvas.screenshot({path:'out/Camper-Inspection/depth'+(x||y?i:0)+on+'.png'})
 }
 console.log(i,x,y)
 }
}finally{await b.close()}})()


