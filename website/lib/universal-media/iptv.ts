import {createHash} from 'node:crypto';
import {PluginError,type MediaRecord,type BrowseRequest,type ProviderAdapter,type MediaPage,type PlaybackSource} from './contracts';
import {readXmltv} from './xmltv';

const playlistLimit=768*1024;
const channelLimit=1500;
const key=(...values:string[])=>createHash('sha256').update(values.join('\u0000')).digest('hex').slice(0,32);

export function playlistAddress(raw:unknown,base?:URL):URL {
  const address=typeof raw==='string'&&raw.trim().length<=2000&&!/[\u0000-\u0020\u007f]/.test(raw.trim())?
    URL.parse(raw.trim(),base):null;
  if(!address||address.username||address.password||address.hash||
    !(address.protocol==='https:'||address.protocol==='http:'&&['127.0.0.1','[::1]'].includes(address.hostname)))
    throw new PluginError('invalid','Use an HTTPS playlist or channel address. HTTP is available for loopback sources.');
  return address;
}

function label(source:string,fallback:string){
  const value=source.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,160);
  return value||fallback;
}
type Channel = {id:string; name:string; group:string; url:URL; guideId?:string;};
export function readM3u(source:string,base:URL,displayName:string):Channel[]{
  if(new TextEncoder().encode(source).length>playlistLimit)throw new PluginError('response','The IPTV playlist is too large.');
  const lines=source.replace(/^\uFEFF/,'').split(/\r?\n/);
  if(!/^#EXTM3U(?:\s|$)/i.test(lines[0]?.trim()))
    throw new PluginError('response','The IPTV provider did not return an M3U playlist.');
  // A media or master HLS playlist describes one stream, not separate channels.
  if(lines.some(line=>line.startsWith('#EXT-X-')))
    return [{id:key(base.href),name:displayName,group:'Live channels',url:base}];
  const results=new Map<string,Channel>();
  let title='',group='',guideId='';
  for(const raw of lines.slice(1)){
    const line=raw.trim();
    if(!line)continue;
    if(line.startsWith('#EXTINF:')){
      group=/\bgroup-title="([^"]{0,200})"/i.exec(line)?.[1]??'';
      guideId=/\btvg-id="([^"]{1,160})"/i.exec(line)?.[1]??'';
      // Attribute values can contain commas. Start the channel label after the final attribute.
      const end=line.lastIndexOf('"');
      const index=line.indexOf(',',end<0?0:end+1);
      title=index<0?'':line.slice(index+1);
    }else if(!line.startsWith('#')){
      try{
        const url=playlistAddress(line,base);
        const id=key(url.href);
        if(!results.has(id))results.set(id,{id,name:label(title,'Channel '+(results.size+1)),
          group:label(group,'Other channels'),url,guideId:guideId||undefined});
        if(results.size>=channelLimit)break;
      }catch(error){if(!(error instanceof PluginError))throw error;}
      title='';group='';guideId='';
    }
  }
  if(!results.size)throw new PluginError('response','The playlist does not contain compatible channel addresses.');
  return [...results.values()];
}

export class IptvAdapter implements ProviderAdapter {
  private readonly cache=new Map<string,{expires:number; channels:Channel[]}>();
  private readonly guides=new Map<string,{expires:number; data:Uint8Array}>();
  constructor(private readonly settings:(connection:string)=>{url:string;name:string;guide?:string},private readonly transport:typeof fetch=fetch){}
  shutdown(){this.cache.clear();this.guides.clear();}

  private async channels(connection:string,signal:AbortSignal){
    const cached=this.cache.get(connection);
    if(cached&&cached.expires>Date.now())return cached.channels;
    const {url,name}=this.settings(connection);
    const address=playlistAddress(url);
    const result=await this.transport(address,{signal,redirect:'error',headers:{Accept:'application/vnd.apple.mpegurl,audio/x-mpegurl,text/plain'}});
    if(!result.ok||!result.body){
      await result.body?.cancel().catch(()=>{});
      throw new PluginError('offline','Orbit could not load the IPTV playlist.');
    }
    const reader=result.body.getReader(), decoder=new TextDecoder();
    let bytes=0, source='';
    try{
      for(;;){
        const part=await reader.read();
        if(part.done)break;
        bytes+=part.value.length;
        if(bytes>playlistLimit)throw new PluginError('response','The IPTV playlist is too large.');
        source+=decoder.decode(part.value,{stream:true});
      }
      const channels=readM3u(source+decoder.decode(),address,name);
      this.cache.set(connection,{channels,expires:Date.now()+60_000});
      while(this.cache.size>8)this.cache.delete(this.cache.keys().next().value!);
      return channels;
    }finally{await reader.cancel().catch(()=>{});}
  }

  async browse(query:BrowseRequest,signal:AbortSignal):Promise<MediaPage>{
    const {library,offset=0,limit=30}=query;
    const channels=await this.channels(query.connection??'',signal);
    const groups=[...new Set(channels.map(channel=>channel.group))].sort((a,b)=>a.localeCompare(b));
    const items:MediaRecord[]=library?
      channels.filter(channel=>library==='all'||key(channel.group)===library).map(channel=>this.channel(channel)):
      [{key:'all',title:'All channels',kind:'folder'},...groups.map(group=>({key:key(group),title:group,kind:'folder' as const}))];
    return {items:items.slice(offset,offset+limit),next:offset+limit<items.length?offset+limit:undefined};
  }

  async search(query:BrowseRequest,signal:AbortSignal):Promise<MediaPage>{
    const text=query.text?.toLocaleLowerCase()??'';
    const channels=await this.channels(query.connection??'',signal);
    return {items:channels.filter(channel=>[channel.name,channel.group].some(value=>value.toLocaleLowerCase().includes(text)))
      .slice(0,query.limit??30).map(channel=>this.channel(channel))};
  }

  async resolve(connection:string,id:string,_options:object,signal:AbortSignal):Promise<PlaybackSource>{
    const channel=(await this.channels(connection,signal)).find(value=>value.id===id);
    if(!channel)throw new PluginError('unavailable','This channel is unavailable in the playlist.');
    return {url:channel.url,label:'IPTV · '+channel.name,method:'DirectPlay'};
  }

  async metadata(connection:string,id:string,signal:AbortSignal):Promise<MediaRecord>{
    const channel=(await this.channels(connection,signal)).find(value=>value.id===id);
    if(!channel)throw new PluginError('unavailable','This channel is unavailable in the playlist.');
    const record=this.channel(channel);
    const {guide}=this.settings(connection);
    if(!guide||!channel.guideId)return record;
    const data=await this.guide(connection,guide,signal);
    return {...record,programs:await readXmltv(data,channel.guideId,Date.now(),signal)};
  }

  private async guide(connection:string,source:string,signal:AbortSignal){
    const saved=this.guides.get(connection);
    if(saved&&saved.expires>Date.now())return saved.data;
    const response=await this.transport(playlistAddress(source),{signal,redirect:'error',headers:{Accept:'application/xml,text/xml'}});
    if(!response.ok||!response.body){
      await response.body?.cancel().catch(()=>{});
      throw new PluginError('offline','Orbit could not reach the XMLTV guide.');
    }
    const reader=response.body.getReader();
    const buffer=new Uint8Array(8*1024*1024);
    let length=0;
    try{
      for(;;){
        const part=await reader.read();
        if(part.done)break;
        if(part.value.length>buffer.length-length)throw new PluginError('response','The XMLTV guide is too large.');
        buffer.set(part.value,length);length+=part.value.length;
      }
    }finally{await reader.cancel().catch(()=>{});}
    const data=buffer.slice(0,length);
    this.guides.set(connection,{expires:Date.now()+5*60_000,data});
    while(this.guides.size>2)this.guides.delete(this.guides.keys().next().value!);
    return data;
  }

  private channel(channel:Channel):MediaRecord{
    return {key:channel.id,title:channel.name,kind:'channel',description:channel.group,playable:true};
  }
}
