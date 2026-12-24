import {openAsBlob} from 'node:fs'
import {pathToFileURL} from 'node:url'
const {decode}=await import(pathToFileURL(process.argv[2]).href)
const file=await openAsBlob(process.argv[3])
Object.defineProperty(file,'name',{value:'check.exclip'})
const {scene:s,audio}=await decode(file)
const w=await s.loadEnvironment()
if(w.length!==s.native.layers.count*8||!!s.audio!==!!audio)throw Error('Missing environment or audio')
if(s.native.frames.length!==s.native.capture_poses.length)throw Error('Missing camera poses')
for(const [i,f] of s.native.frames.entries()){
  const v=await s.loadNativeFrame(i)
  if(v.length!==8*f.count||Math.abs(f.timestamp-i/s.source_timing.nominal_fps)>1e-6)throw Error('Invalid frame '+i)
}
console.log('Memofoam verified',s.native.frames.length,'frames,',s.native.layers.count,'environment splats, audio',!!audio)
