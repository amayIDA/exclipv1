// Decode through Spark's official implementation for research-stage interchange.
import {utils} from '@sparkjsdev/spark';
import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
const [input,output]=process.argv.slice(2);if(!input||!output)throw Error('Pass packed input and float32 output');
const bytes=gunzipSync(fs.readFileSync(input));if(bytes.length%16)throw Error('Invalid packed size');
const packed=new Uint32Array(bytes.buffer,bytes.byteOffset,bytes.length/4),values=new Float32Array(bytes.length/16*14);
for(let i=0;i<values.length/14;i++){
 const p=utils.unpackSplat(packed,i),o=i*14;
 values.set([...p.center.toArray(),...p.scales.toArray(),p.quaternion.w,p.quaternion.x,p.quaternion.y,p.quaternion.z,...p.color.toArray(),p.opacity],o);
}
fs.writeFileSync(output,new Uint8Array(values.buffer));
console.log(JSON.stringify({count:values.length/14}));
