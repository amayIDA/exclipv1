// Use Spark's official encoder, not a private copy of its packed representation.
import {utils} from '@sparkjsdev/spark';
import fs from 'node:fs';
import readline from 'node:readline';
import {gzipSync} from 'node:zlib';
for await(const line of readline.createInterface({input:process.stdin})){
 try{
 const {input,output}=JSON.parse(line),b=fs.readFileSync(input);
 const values=new Float32Array(b.buffer,b.byteOffset,b.byteLength/4),count=values.length/14;
 const packed=new Uint32Array(count*4);
 for(let i=0;i<count;i++){const o=i*14;utils.setPackedSplat(packed,i,values[o],values[o+1],values[o+2],values[o+3],values[o+4],values[o+5],values[o+7],values[o+8],values[o+9],values[o+6],values[o+13],values[o+10],values[o+11],values[o+12]);}
 const temporary=output+'.tmp';fs.writeFileSync(temporary,gzipSync(new Uint8Array(packed.buffer),{level:1}));
 for(let attempt=0;attempt<40;attempt++){
  try{fs.renameSync(temporary,output);break;}catch(e){if(attempt===39)throw e;await new Promise(r=>setTimeout(r,25));}
 }
 console.log(JSON.stringify({count,bytes:fs.statSync(output).size}));
 }catch(e){console.log(JSON.stringify({error:String(e)}));}
}
