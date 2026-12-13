import {createHash,createPublicKey,verify} from 'node:crypto';
import {compareVersions,PluginError,readManifest,type Manifest,type Permission} from './contracts';

const maxEnvelope=256*1024;
function invalid():never{throw new PluginError('invalid','The signed package is malformed.');}
function bytes(value:unknown,limit:number){
  if(typeof value!=='string'||value.length>limit*2||!/^[a-zA-Z0-9+/]+={0,2}$/.test(value))return invalid();
  const buffer=Buffer.from(value,'base64');
  if(buffer.length>limit||buffer.toString('base64')!==value)return invalid();
  return buffer;
}
function record(input:unknown,keys:string[]):Record<string,unknown>{
  if(!input||typeof input!=='object'||Array.isArray(input)||
    Object.keys(input).length!==keys.length||!keys.every(key=>Object.hasOwn(input,key)))return invalid();
  return input as Record<string,unknown>;
}
function parse(data:string):unknown{
  try{return JSON.parse(data);}catch{return invalid();}
}
export function signerFingerprint(publicKeyPem:string){
  const key=createPublicKey(publicKeyPem);
  if(key.asymmetricKeyType!=='ed25519')throw new PluginError('permission','Use an Ed25519 repository signing key.');
  return createHash('sha256').update(key.export({format:'der',type:'spki'})).digest('hex');
}

export function openSignedEnvelope(source:string,publicKeyPem:string,expectedFingerprint:string):unknown{
  if(Buffer.byteLength(source)>maxEnvelope)return invalid();
  if(!/^[a-f0-9]{64}$/.test(expectedFingerprint)||signerFingerprint(publicKeyPem)!==expectedFingerprint)
    throw new PluginError('permission','The signing key does not match the trusted fingerprint.');
  const {payload,signature}=record(parse(source),['payload','signature']);
  const content=bytes(payload,128*1024);
  const proof=bytes(signature,64);
  if(proof.length!==64||!verify(null,content,publicKeyPem,proof))throw new PluginError('permission','The plugin signature is invalid.');
  try{return parse(new TextDecoder('utf-8',{fatal:true}).decode(content));}
  catch{return invalid();}
}

export type PackageProfile = {adapter:'local-library';media:'video'|'music'};
export interface PluginPackage { format:1; manifest:Manifest; profile:PackageProfile; }

export function readPluginPackage(payload:unknown):PluginPackage{
  const row=record(payload,['format','manifest','profile']);
  if(row.format!==1)return invalid();
  const manifest=readManifest(row.manifest);
  if(manifest.integrity.kind!=='signed'||manifest.updates.channel!=='repository'||manifest.dependencies.length)
    return invalid();
  const profile=record(row.profile,['adapter','media']);
  if(profile.adapter!=='local-library'||(profile.media!=='video'&&profile.media!=='music')||
    manifest.category!=='library'||manifest.permissions.join(',')!=='local-library'||
    manifest.capabilities.some(value=>value!=='browse'&&value!=='search')||manifest.configuration.length)
    return invalid();
  return {format:1,manifest,profile:{adapter:'local-library',media:profile.media}};
}

export function updatePermissions(current:Manifest,next:Manifest):Permission[]{
  if(current.id!==next.id||compareVersions(next.version,current.version)<=0)
    throw new PluginError('invalid','Updates must keep the plugin ID and increase its version.');
  return next.permissions.filter(permission=>!current.permissions.includes(permission));
}
