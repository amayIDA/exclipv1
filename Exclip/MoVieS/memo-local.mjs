// Local-file playback profile. Transform only in memory, leaving Studio's sources intact.
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=fileURLToPath(new URL('../../MEMO-mine/apps/studio/',import.meta.url));
const require=createRequire(resolve(root,'package.json'));
const {createServer}=await import(pathToFileURL(require.resolve('vite/package.json').replace('package.json','dist/node/index.js')));
const server=await createServer({root,configFile:false,server:{host:'127.0.0.1',port:5176,strictPort:true},
  plugins:[{name:'local-file-playback',enforce:'pre',transform(code,id){
    if(id.endsWith('/src/main.tsx')){
      // No jobs backend is needed for opening a local file.
      return code.replace("useEffect(()=>{const poll=()=>api('/jobs')","useEffect(()=>{if(location.search.includes('localfile'))return;const poll=()=>api('/jobs')");
    }
    if(id.endsWith('/src/MemoryViewer.tsx')){
      // Fit both axes, including in narrow windows.
      return code.replace('camera.zoom=1.08','camera.zoom=1')
        .replace('camera.aspect=el.clientWidth/el.clientHeight;camera.updateProjectionMatrix();',
          'camera.aspect=el.clientWidth/el.clientHeight;if(aspect>0)camera.zoom=Math.min(1,camera.aspect/aspect);camera.updateProjectionMatrix();');
    }
    if(id.endsWith('/src/shuffle.ts')){
      // Independently compressed frames can decompress concurrently during prefetch.
      return code.replace('const job = chain.then', 'if(key===0)return decodeOne(index,null).then(raw=>{if(raw.length!==count*16)throw Error("Invalid splat frame");return new Uint32Array(raw.buffer)}); const job = chain.then');
    }
  }}]});
await server.listen();
server.printUrls();
