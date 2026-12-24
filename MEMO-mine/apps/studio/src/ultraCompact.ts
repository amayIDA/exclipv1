import decodeJPEG,{init as initJPEG} from '@jsquash/jpeg/decode.js';
import {jpegWasm} from './jpegWasm';
let jpegReady:Promise<void>|undefined;
async function readPixels(bytes:Uint8Array,w:number,h:number){
  // Only accept the expected 8-bit three-channel source JPEG.
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
  let found=false;
  for(let at=2;at+9<bytes.length&&bytes[at]===255;){
    const marker=bytes[at+1],size=view.getUint16(at+2);
    if(size<2||at+2+size>bytes.length)break;
    if(marker===192||marker===194){
      found=bytes[at+4]===8&&view.getUint16(at+5)===h&&view.getUint16(at+7)===w&&bytes[at+9]===3;
      break;
    }
    if(marker===218)break;
    at+=2+size;
  }
  if(!found)throw Error('Invalid Ultra JPEG dimensions');
  jpegReady??=initJPEG({locateFile:(file:string)=>file,wasmBinary:Uint8Array.from(atob(jpegWasm),c=>c.charCodeAt(0))} as any);
  await jpegReady;
  const image=await decodeJPEG(bytes.slice().buffer,{preserveOrientation:true});
  if(image.width!==w||image.height!==h)throw Error('Invalid Ultra JPEG');
  const out=new Uint8Array(w*h*3);
  for(let i=0;i<w*h;i++)for(let c=0;c<3;c++)out[i+c*w*h]=image.data[i*4+c];
  return out;
}
import {gunzipSync} from 'fflate';

// Ultra v1 stores colors separately from geometry. An optional geometry table
// is shared across frames. No previous frame is needed for random access.
async function inflate(bytes:Uint8Array,max:number){
  if(bytes.length<18)throw Error('Truncated Ultra data');
  const size=new DataView(bytes.buffer,bytes.byteOffset+bytes.length-4,4).getUint32(0,true);
  if(size>max)throw Error('Oversized Ultra data');
  const raw=new Uint8Array(size);
  if(typeof DecompressionStream==='undefined'){
    if(gunzipSync(bytes,{out:raw}).length!==size)throw Error('Invalid Ultra size');
  }else{
    const reader=new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    let offset=0;
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      if(offset+value.length>size){await reader.cancel();throw Error('Invalid Ultra stream')}
      raw.set(value,offset);offset+=value.length;
    }
    if(offset!==size)throw Error('Incomplete Ultra stream');
  }
  return raw;
}
// Ultra v3 uses fixed-point image prediction. It never calls the browser JPEG
// decoder. The signed corrections in each frame restore the exact half bits.
function halfCode(raw:number){
  if(raw<=0)return 0;
  if(raw>=4177920)return 15360;
  const level=Math.max(0,31-Math.clz32(Math.floor(raw/255)));
  const v=raw*1024/(255<<level),lo=Math.floor(v);
  return level*1024+lo+Number(v-lo>.5||(v-lo===.5&&(lo&1)!==0));
}
function prefix(bytes:Uint8Array,pixels:number){
  for(let b=0;b<3;b++)for(let i=b*pixels+1;i<(b+1)*pixels;i++)bytes[i]+=bytes[i-1];
  return bytes;
}
function predictColors(bytes:Uint8Array,w:number,h:number,ref?:Uint8Array,raw=false){
  const size=w*h;
  if(!raw){
  if(ref){for(let i=0;i<bytes.length;i++)bytes[i]+=ref[i]}
  else prefix(bytes,size);
  for(let i=0;i<size;i++){
    bytes[i]+=bytes[size+i];bytes[2*size+i]+=bytes[size+i];
  }
  }
  const row=new Int32Array(3*size),result=new Uint16Array(3*size);
  for(let i=0;i<row.length;i++){
    const x=i%w;
    const a=x<2?i+2-2*x:i-2,b=x===0?i+1:i-1;
    const d=x===w-1?i-1:i+1,e=x>=w-2?i+2*(w-2-x):i+2;
    row[i]=1935*(bytes[a]+bytes[e])+15425*(bytes[b]+bytes[d])+30816*bytes[i];
  }
  for(let r=0;r<h*3;r++){
    const y=r%h;
    const a=(y<2?2-2*y:-2)*w,b=(y===0?1:-1)*w;
    const d=(y===h-1?-1:1)*w,e=(y>=h-2?2*(h-2-y):2)*w;
    for(let i=r*w;i<(r+1)*w;i++){
      const blur=1935*(row[i+a]+row[i+e])+15425*(row[i+b]+row[i+d])+30816*row[i];
      result[i]=halfCode(Math.floor((bytes[i]*38*4294967296-13*blur)/6553600+.5));
    }
  }
  return result;
}
export function ultraLoader(read:(path:string)=>Promise<Uint8Array>,count=0,v2=false,wh?:number[],v4=false){
  if(!Number.isInteger(count)||count<0||count>2000000)throw Error('Invalid Ultra table size');
  let table:Promise<Uint8Array>|undefined;
  const [w,h]=wh??[0,0],pixels=w*h;
  if(wh&&(!Number.isInteger(w)||!Number.isInteger(h)||w<3||h<3||pixels>10000000))
    throw Error('Invalid Ultra predictor size');
  const refs=new Map<number,Promise<Uint8Array>>();
  function reference(i:number){
    const start=i-i%32;
    if(!refs.has(start)){
      if(refs.size>=3)refs.delete(refs.keys().next().value!);
      refs.set(start,read('native/ref'+start+'.gz').then(b=>inflate(b,pixels*3)).then(data=>{
        if(data.length!==pixels*3)throw Error('Invalid Ultra color table');
        return prefix(data,pixels);
      }));
    }
    return refs.get(start)!;
  }
  return async(file:string,n:number,frame=0)=>{
    if(!Number.isInteger(n)||n<1||n>2000000)throw Error('Invalid Ultra count');
    if(count&&!table)table=read('native/geometry.gz').then(bytes=>inflate(bytes,26*count));
    const limit=112+n*(count?36:32)+2*Math.ceil(n/32)+(wh?3*pixels+4*n:0);
    const [data,dict,ref]=await Promise.all([read(file).then(bytes=>inflate(bytes,limit)),table,wh&&count?reference(frame):undefined]);
    if(count&&dict?.length!==26*count)throw Error('Incomplete Ultra table');
    const header=v4?112:v2?8:4;
    if(data.length<header||data[0]!==85||data[1]!==88||data[2]!==48||data[3]!== (v4?52:wh?51:v2?50:49))
      throw Error('Invalid Ultra layout');
    const m=v2?new DataView(data.buffer).getUint32(4,true):(data.length-header-(count?10:6)*n)/26;
    const info=new DataView(data.buffer),jpeg=v4&&info.getUint32(12,true)===1;
    const rays=v4?new Float64Array(data.buffer,16,12):undefined;
    const rgbSize=v4?info.getUint32(8,true):3*pixels;
    if(rgbSize>3*pixels||(!jpeg&&rgbSize!==3*pixels))throw Error('Invalid color size');
    const addr=header+rgbSize,colors=wh?addr+4*m:header,offset=colors+(count?10:6)*n;
    const base=offset+(v2&&!v4?2*Math.ceil(m/32):0);
    if(!Number.isInteger(m)||m<0||m>n||base+26*m!==data.length)throw Error('Invalid geometry size');
    const unzig=(v:number)=>(v>>>1)^-(v&1);
    const grid=(v:number)=>v===-1073741824?-0:v/16384;

    const plane=data.subarray(header,addr);
    const prediction=wh?predictColors(jpeg?await readPixels(plane,w,h):plane,w,h,ref,jpeg):undefined;
    let pixel=0;
    let red=0,green=0,blue=0;
    const words=new Uint32Array(n*8),out=new Uint8Array(words.buffer);
    const floats=new Float32Array(words.buffer);
    const shorts=new Uint16Array(words.buffer);
    let index=0,j=0,x=0,y=0,z=0;
    for(let i=0;i<n;i++){
      const p=i*16,q=p+16*n;
      if(dict){
        const t=colors+6*n+i;
        index=(index+(data[t]|data[t+n]<<8|data[t+2*n]<<16|data[t+3*n]<<24))>>>0;
        if(index>count)throw Error('Invalid Ultra geometry reference');
      }
      if(prediction){
        if(!index){
          const t=addr+j;
          pixel=(pixel+(data[t]|data[t+m]<<8|data[t+2*m]<<16|data[t+3*m]<<24))>>>0;
        }
        const pos=index?index-1:pixel;
        if(pos>=pixels)throw Error('Invalid Ultra pixel');
        for(let ch=0;ch<3;ch++){
          const t=colors+ch*2*n+i;
          shorts[q/2+ch]=prediction[pos+ch*pixels]+(data[t]|data[t+n]<<8);
        }
      }else if(v2){
        const t=header+i;
        red=(red+unzig(data[t]|data[t+n]<<8))&65535;
        green=(green+unzig(data[t+2*n]|data[t+3*n]<<8))&65535;
        blue=(blue+unzig(data[t+4*n]|data[t+5*n]<<8))&65535;
        shorts[q/2]=red+green;shorts[q/2+1]=green;shorts[q/2+2]=blue+green;
      }else for(let b=0;b<6;b++)out[q+b]=data[4+b*n+i];
      if(dict){
        if(index){
          const k=(index-1)*26;
          for(let b=0;b<16;b++)out[p+b]=dict[k+b];
          for(let b=0;b<10;b++)out[q+6+b]=dict[k+16+b];
          continue;
        }
      }
      if(j>=m)throw Error('Missing Ultra geometry');
      for(let b=0;b<16;b++)out[p+b]=data[base+b*m+j];
      for(let b=16;b<26;b++)out[q+b-10]=data[base+b*m+j];
      const a=i*4,s=q/2+3;
      if(rays){
        const u=pixel%w,v=Math.floor(pixel/w);
        z=(z+unzig(words[a+2]))|0;
        const d=(z-rays[11])/(rays[6]*u+rays[7]*v+rays[8]);
        x=(unzig(words[a])+Math.floor(rays[9]+(rays[0]*u+rays[1]*v+rays[2])*d+.5))|0;
        y=(unzig(words[a+1])+Math.floor(rays[10]+(rays[3]*u+rays[4]*v+rays[5])*d+.5))|0;
        floats[a]=grid(x);floats[a+1]=grid(y);floats[a+2]=grid(z);

      }else if(v2){
        const k=offset+(j>>5)*2,dz=unzig(words[a+2]);
        x=(x+unzig(words[a])+Math.floor(((data[k]<<24>>24)*dz+64)/128))|0;
        y=(y+unzig(words[a+1])+Math.floor(((data[k+1]<<24>>24)*dz+64)/128))|0;
        z=(z+dz)|0;
        floats[a]=grid(x);floats[a+1]=grid(y);floats[a+2]=grid(z);
      }else{
      x=words[a]=(x+words[a])>>>0;
      y=words[a+1]=(y+words[a+1])>>>0;
      z=words[a+2]=(z+words[a+2])>>>0;
      }
      shorts[s+1]+=shorts[s];shorts[s+2]+=shorts[s];
      j++;
    }
    if(j!==m)throw Error('Extra Ultra geometry');
    return words;
  }
}


