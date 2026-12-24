import {openAsBlob} from 'node:fs'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
const {decode}=await import(pathToFileURL(process.argv[2]).href)
async function load(path){
 const file=await openAsBlob(path)
 Object.defineProperty(file,'name',{value:'test.exclip'})
 return decode(file)
}
const [a,b]=await Promise.all(process.argv.slice(3).map(load))
const info=s=>JSON.parse(JSON.stringify(s))
const meta=info(b.scene)
delete meta.native.container
assert.deepStrictEqual(info(a.scene),meta)
if(a.audio||b.audio){
 const audio=await Promise.all([a,b].map(async r=>Buffer.from(await (await fetch(r.audio)).arrayBuffer())))
 assert(audio[0].equals(audio[1]))
}
async function compare(label,fn){
 const [left,right]=await Promise.all([a,b].map(async r=>{
  const v=await fn(r.scene)
  return Buffer.from(v.buffer,v.byteOffset,v.byteLength)
 }))
 assert(left.equals(right),'Mismatch at '+label)
}
await compare('world',s=>s.loadEnvironment())
const n=a.scene.native.frames.length
for(let i=0;i<n;i++)await compare(i,s=>s.loadNativeFrame(i))
console.log('Exact match for metadata, audio, environment and',n,'frames')
