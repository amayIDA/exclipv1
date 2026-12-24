import {inflateSync,strFromU8} from 'fflate';

// Indexed reads avoid copying a multi-GB native sequence into browser memory.
// Native archives use ordinary ZIP32 offsets and already-gzipped stored entries.
export async function openZip(file:File){
 const tailStart=Math.max(0,file.size-65557),tail=new Uint8Array(await file.slice(tailStart).arrayBuffer());
 const view=new DataView(tail.buffer);let end=-1;
 for(let i=tail.length-22;i>=0;i--)if(view.getUint32(i,true)===0x06054b50&&i+22+view.getUint16(i+20,true)===tail.length){end=i;break;}
 if(end<0)throw Error('Invalid ZIP footer');
 let entries=view.getUint16(end+10,true),size=view.getUint32(end+12,true),offset=view.getUint32(end+16,true);
 if(entries===65535||offset===0xffffffff||size===0xffffffff){
  if(end<20||view.getUint32(end-20,true)!==0x07064b50)throw Error('Missing ZIP64 locator');
  const record=Number(view.getBigUint64(end-12,true));
  const zip64=new DataView(await file.slice(record,record+56).arrayBuffer());
  if(zip64.byteLength!==56||zip64.getUint32(0,true)!==0x06064b50)throw Error('Invalid ZIP64 directory');
  entries=Number(zip64.getBigUint64(32,true));size=Number(zip64.getBigUint64(40,true));offset=Number(zip64.getBigUint64(48,true));
 }
 if(entries>10000||size>16*1024*1024||offset+size>tailStart+end)throw Error('Invalid ZIP directory');
 const bytes=new Uint8Array(await file.slice(offset,offset+size).arrayBuffer()),directory=new DataView(bytes.buffer);
 const index=new Map<string,{method:number;size:number;compressed:number;offset:number}>();let at=0,total=0;
 for(let i=0;i<entries;i++){
  if(at+46>bytes.length||directory.getUint32(at,true)!==0x02014b50)throw Error('Invalid ZIP entry');
  const flags=directory.getUint16(at+8,true),method=directory.getUint16(at+10,true),compressed=directory.getUint32(at+20,true),length=directory.getUint32(at+24,true),nameLength=directory.getUint16(at+28,true),extra=directory.getUint16(at+30,true),comment=directory.getUint16(at+32,true);let local=directory.getUint32(at+42,true);
  if(flags&1||![0,8].includes(method)||length>256*1024*1024||compressed>256*1024*1024||at+46+nameLength+extra+comment>bytes.length)throw Error('Unsupported or oversized ZIP entry');
  if(local===0xffffffff){
   let cursor=at+46+nameLength,found=false;const extraEnd=cursor+extra;
   while(cursor+4<=extraEnd){const tag=directory.getUint16(cursor,true),n=directory.getUint16(cursor+2,true);if(cursor+4+n>extraEnd)throw Error('Invalid ZIP64 extra field');if(tag===1&&n>=8){local=Number(directory.getBigUint64(cursor+4,true));found=true;break;}cursor+=4+n;}
   if(!found||!Number.isSafeInteger(local)||local>=file.size)throw Error('Invalid ZIP64 entry offset');
  }
  const name=strFromU8(bytes.subarray(at+46,at+46+nameLength));if(index.has(name))throw Error('Duplicate ZIP entry');
  total+=length;if(total>4*1024*1024*1024)throw Error('Archive size limit exceeded');
  index.set(name,{method,size:length,compressed,offset:local});at+=46+nameLength+extra+comment;
 }
 return {has:(name:string)=>index.has(name),read:async(name:string)=>{
  const entry=index.get(name);if(!entry)throw Error('Missing archive entry '+name);
  const header=new DataView(await file.slice(entry.offset,entry.offset+30).arrayBuffer());
  if(header.byteLength!==30||header.getUint32(0,true)!==0x04034b50)throw Error('Invalid entry header');
  const start=entry.offset+30+header.getUint16(26,true)+header.getUint16(28,true);
  if(start+entry.compressed>file.size)throw Error('Invalid entry bounds');
  const data=new Uint8Array(await file.slice(start,start+entry.compressed).arrayBuffer());
  const output=entry.method===0?data:inflateSync(data,{out:new Uint8Array(entry.size)});
  if(output.length!==entry.size)throw Error('Invalid entry length');return output;
 }};
}
