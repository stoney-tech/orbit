export type ZipSelection={type:'track'|'album'|'playlist';id?:string;name?:string};
type RPC=<T>(op:string,args?:Record<string,unknown>,timeout?:number)=>Promise<T>;
export async function downloadZip(send:RPC,selections:ZipSelection[],progress:(bytes:number,total:number)=>void,signal:AbortSignal){
 if(!navigator.storage?.getDirectory)throw Error('This browser cannot stream a ZIP to device storage. Use individual song downloads or a current Safari/Chrome browser.');
 const root=await navigator.storage.getDirectory(),name='orbit-zip-'+crypto.randomUUID()+'.zip';let id='',writer:FileSystemWritableFileStream|null=null;
 try{const handle=await root.getFileHandle(name,{create:true});writer=await handle.createWritable();const info=await send<{id:string;size:number;filename:string}>('zip-start',{selections},300000);id=info.id;if(signal.aborted)throw Error('ZIP cancelled');if(!Number.isSafeInteger(info.size)||info.size<1||info.size>2*1024**3)throw Error('Invalid ZIP size');
 const estimate=await navigator.storage.estimate();if(estimate.quota&&estimate.usage!==undefined&&estimate.quota-estimate.usage<info.size)throw Error('Not enough browser storage for this ZIP.');
 for(let offset=0;offset<info.size;){if(signal.aborted)throw Error('ZIP cancelled');const chunk=await send<{offset:number;base64:string}>('zip-chunk',{id,offset},30000);if(chunk.offset!==offset||typeof chunk.base64!=='string'||chunk.base64.length>22000)throw Error('Invalid ZIP segment');const bytes=Uint8Array.from(atob(chunk.base64),c=>c.charCodeAt(0));if(bytes.length!==Math.min(16384,info.size-offset))throw Error('Incomplete ZIP segment');await writer.write(bytes);offset+=bytes.length;progress(offset,info.size);}
 await writer.close();writer=null;if(signal.aborted)throw Error('ZIP cancelled');return {file:await handle.getFile(),filename:'Orbit Music.zip',cleanup:()=>root.removeEntry(name)};
 }catch(error){await writer?.abort().catch(()=>{});await root.removeEntry(name).catch(()=>{});throw error;}finally{if(id)await send('zip-close',{id}).catch(()=>{});}
}
