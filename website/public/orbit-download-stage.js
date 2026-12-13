// Runs in a dedicated worker so committed range data survives closing the tab.
let access;
let root;
let folder;
let filename;

const directoryName = 'orbit-download-parts-v1';
const missing = error => error instanceof DOMException && error.name === 'NotFoundError';

self.onmessage = async ({data:{id,op,name,offset,payload,count}}) => {
 try {
  let value;
  switch (op) {
   case 'open': {
    if (!/^[a-f\d]{64}$/.test(name)) throw Error('Invalid download staging name.');
    root = await navigator.storage.getDirectory();
    filename = name;
    try {
     folder = await root.getDirectoryHandle(directoryName);
     access = await (await folder.getFileHandle(name)).createSyncAccessHandle();
    } catch (error) {
     if (!missing(error)) throw error;
    }
    value = access?.getSize() ?? 0;
    break;
   }
   case 'reset':
    folder ??= await root.getDirectoryHandle(directoryName,{create:true});
    access ??= await (await folder.getFileHandle(filename,{create:true})).createSyncAccessHandle();
    access.truncate(0);
    access.flush();
    break;
   case 'write': {
    if (access.getSize() !== offset) throw Error('The saved download offset changed.');
    const data = new Uint8Array(payload);
    try {
     if (access.write(data,{at:offset}) !== data.byteLength) {
      throw Error('There was not enough browser space to save the download checkpoint.');
     }
     access.flush();
    } catch (error) {
     access.truncate(offset);
     access.flush();
     throw error;
    }
    break;
   }
   case 'read': {
    const bytes = new Uint8Array(count);
    if (access.read(bytes,{at:offset}) !== count) throw Error('The download checkpoint was incomplete.');
    self.postMessage({id,value:bytes.buffer},[bytes.buffer]);
    return;
   }
   case 'remove':
    access?.close();
    access = undefined;
    try {await folder?.removeEntry(filename);}
    catch (error) {if (!missing(error)) throw error;}
    break;
   case 'close':
    access?.close();
    access = undefined;
    break;
   default: throw Error('Unknown staging request.');
  }
  self.postMessage({id,value});
 } catch (error) {
  self.postMessage({id,error:error instanceof Error ? error.message : 'Could not access browser download staging.'});
 }
};
