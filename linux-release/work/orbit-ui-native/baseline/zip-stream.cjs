const fs=require('node:fs/promises'),path=require('node:path');
const table=Uint32Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
function crc32(crc,bytes){for(const b of bytes)crc=table[(crc^b)&255]^(crc>>>8);return crc>>>0;}
// ZIP32 STORE + data descriptors: audio bytes are copied unchanged, one bounded chunk at a time.
async function buildZip(entries,target,{progress=()=>{},cancelled=()=>false}={}){
 if(!entries.length||entries.length>1000)throw Error('Select between 1 and 1000 songs');
 const out=await fs.open(target,'wx'),central=[],names=new Set();let offset=0,total=0;
 const write=async data=>{if(cancelled())throw Error('ZIP cancelled');let at=0;while(at<data.length){const r=await out.write(data,at,data.length-at);at+=r.bytesWritten;}offset+=data.length;if(offset>2*1024**3)throw Error('ZIP downloads are limited to 2 GB');};
 try{for(let i=0;i<entries.length;i++){
  const entry=entries[i],input=await fs.open(entry.path,'r');try{const stat=await input.stat();if(!stat.isFile()||stat.size>0xffffffff)throw Error('Unsupported file size');
   const original=path.basename(entry.path).replace(/[\x00-\x1f<>:"/\\|?*]/g,'_');let name=original,index=2;while(names.has(name.toLowerCase())){const ext=path.extname(original);name=path.basename(original,ext)+' ('+(index++)+')'+ext;}names.add(name.toLowerCase());const encoded=Buffer.from(name),start=offset,date=new Date(stat.mtime),year=Math.max(1980,Math.min(2107,date.getFullYear())),day=((year-1980)<<9)|((date.getMonth()+1)<<5)|date.getDate(),time=(date.getHours()<<11)|(date.getMinutes()<<5)|(date.getSeconds()>>1);
   const header=Buffer.alloc(30);header.writeUInt32LE(0x04034b50);header.writeUInt16LE(20,4);header.writeUInt16LE(0x808,6);header.writeUInt16LE(time,10);header.writeUInt16LE(day,12);header.writeUInt16LE(encoded.length,26);await write(header);await write(encoded);let crc=0xffffffff,size=0;
   for await(const chunk of input.createReadStream({highWaterMark:65536,autoClose:false})){crc=crc32(crc,chunk);size+=chunk.length;await write(chunk);progress({entry:i+1,entries:entries.length,bytes:total+size});}
   if(size!==stat.size)throw Error('A music file changed during export; retry');crc=(crc^0xffffffff)>>>0;total+=size;
   const descriptor=Buffer.alloc(16);descriptor.writeUInt32LE(0x08074b50);descriptor.writeUInt32LE(crc,4);descriptor.writeUInt32LE(size,8);descriptor.writeUInt32LE(size,12);await write(descriptor);
   const record=Buffer.alloc(46);record.writeUInt32LE(0x02014b50);record.writeUInt16LE(20,4);record.writeUInt16LE(20,6);record.writeUInt16LE(0x808,8);record.writeUInt16LE(time,12);record.writeUInt16LE(day,14);record.writeUInt32LE(crc,16);record.writeUInt32LE(size,20);record.writeUInt32LE(size,24);record.writeUInt16LE(encoded.length,28);record.writeUInt32LE(start,42);central.push(record,encoded);
  }finally{await input.close();}}
  const start=offset;for(const record of central)await write(record);const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(offset-start,12);end.writeUInt32LE(start,16);await write(end);await out.close();return {size:offset,count:entries.length};
 }catch(error){await out.close().catch(()=>{});await fs.unlink(target).catch(()=>{});throw error;}
}
module.exports={buildZip,crc32};
