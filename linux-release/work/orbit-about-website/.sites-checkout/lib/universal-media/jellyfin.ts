import {cleanMedia,PluginError,type BrowseRequest,type MediaPage,type MediaKind,type MediaRecord,
  type PlaybackSource,type ProviderAdapter} from './contracts';

const idFormat=/^[a-zA-Z0-9_-]{1,128}$/;
const tokenFormat=/^[a-zA-Z0-9._~-]{16,256}$/;
const kinds:Record<string, MediaKind>={
  Movie:'movie',Series:'series',Season:'season',Episode:'episode',Audio:'song',MusicAlbum:'album',
  MusicArtist:'artist',Playlist:'playlist',Folder:'folder',CollectionFolder:'folder',BoxSet:'folder',
  TvChannel:'channel',Recording:'recording',
};
type Json = Record<string,any>;
export interface JellyfinConnection { server:string; account:string; token:string; device:string; }

export function serverAddress(value:unknown):URL {
  const url=typeof value==='string'&&value.length<=400?URL.parse(value.trim()):null;
  if(!url||url.username||url.password||url.search||url.hash||
    !(url.protocol==='https:'||url.protocol==='http:'&&['127.0.0.1','[::1]'].includes(url.hostname))||
    !url.pathname.split('/').every(part=>/^[a-zA-Z0-9_.~-]*$/.test(part)))
    throw new PluginError('invalid','Use an HTTPS server address. HTTP is available for loopback servers.');
  url.pathname=url.pathname.replace(/\/+$/,'')+'/';
  return url;
}

export function providerId(value:unknown):string {
  if(typeof value!=='string'||!idFormat.test(value))throw new PluginError('invalid','This item identifier is unavailable.');
  return value;
}

function headers(device:string,token?:string) {
  if(!idFormat.test(device)||token&&!tokenFormat.test(token))
    throw new PluginError('authentication','Reconnect this Jellyfin account.');
  return 'MediaBrowser Client="Orbit", Device="Orbit", DeviceId="'+device+'", Version="1.0.0"'+(token?', Token="'+token+'"':'');
}

function status(response:Response){
  if(response.ok)return;
  void response.body?.cancel().catch(()=>{});
  if(response.status===401||response.status===403)throw new PluginError('authentication','Jellyfin rejected the account or its access to this item.');
  if(response.status===429)throw new PluginError('rate-limit','Jellyfin is rate limiting requests. Try again shortly.');
  if(response.status===404)throw new PluginError('unavailable','This item is unavailable on the Jellyfin server.');
  throw new PluginError('offline','The Jellyfin server returned an error.');
}

async function boundedJson(response:Response,max=2*1024*1024):Promise<Json>{
  status(response);
  const reader=response.body?.getReader();
  if(!reader)throw new PluginError('response','Jellyfin returned an incomplete response.');
  const decoder=new TextDecoder();
  let bytes=0, json='';
  try{
    for(;;){
      const part=await reader.read();
      if(part.done)break;
      bytes+=part.value.length;
      if(bytes>max)throw new PluginError('response','Jellyfin returned a page that is too large.');
      json+=decoder.decode(part.value,{stream:true});
    }
    const result:unknown=JSON.parse(json+decoder.decode());
    if(!result||typeof result!=='object'||Array.isArray(result))throw Error();
    return result as Json;
  }catch(error){
    if(error instanceof PluginError||error instanceof Error&&['AbortError','TimeoutError'].includes(error.name))throw error;
    throw new PluginError('response','Jellyfin returned an invalid response.');
  }finally{await reader.cancel().catch(()=>{});}
}

function address(server:URL,path:string,query:Record<string,string|number|boolean|undefined>={}){
  const url=new URL(path,server);
  if(url.origin!==server.origin||!url.pathname.startsWith(server.pathname)||url.username||url.password||url.hash)
    throw new PluginError('response','Jellyfin returned an address outside the configured server.');
  for(const [key,value] of Object.entries(query))if(value!==undefined)url.searchParams.set(key,String(value));
  return url;
}

export async function signInJellyfin(server:unknown,user:unknown,password:unknown,device:string,signal:AbortSignal,
  transport:typeof fetch=fetch):Promise<JellyfinConnection>{
  const base=serverAddress(server);
  if(typeof user!=='string'||!user.trim()||user.length>150||typeof password!=='string'||password.length>500)
    throw new PluginError('invalid','Enter a Jellyfin username and password.');
  const response=await transport(address(base,'Users/AuthenticateByName'),{method:'POST',redirect:'error',signal,
    headers:{Authorization:headers(device),'Content-Type':'application/json',Accept:'application/json'},
    body:JSON.stringify({Username:user.trim(),Pw:password})});
  const data=await boundedJson(response,128*1024);
  if(typeof data.AccessToken!=='string'||!tokenFormat.test(data.AccessToken)||!data.User?.Id)
    throw new PluginError('response','Jellyfin did not return a usable account.');
  return {server:base.href,account:providerId(data.User.Id),token:data.AccessToken,device};
}

function duration(value:unknown){return typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?Math.floor(value/10_000):undefined;}
export function jellyfinRecord(item:Json):MediaRecord|undefined {
  if(!item||typeof item.Id!=='string'||!idFormat.test(item.Id))return;
  const kind=kinds[item.Type];
  if(!kind)return;
  const ids=item.ProviderIds??{};
  return cleanMedia({key:item.Id,title:item.Name,kind,year:item.ProductionYear,description:item.Overview,
    runtimeMs:duration(item.RunTimeTicks),positionMs:duration(item.UserData?.PlaybackPositionTicks),
    playable:['movie','episode','song','recording','channel'].includes(kind),
    ids:{imdb:ids.Imdb,tmdb:ids.Tmdb,tvdb:ids.Tvdb,musicbrainz:ids.MusicBrainzTrack??ids.MusicBrainzAlbum??ids.MusicBrainzArtist},
    parentKey:item.SeriesId??item.ParentId,season:item.ParentIndexNumber,episode:item.IndexNumber,
    artist:Array.isArray(item.Artists)?item.Artists.filter((a:unknown)=>typeof a==='string').slice(0,4).join(', '):item.AlbumArtist});
}

const fields='Overview,ProviderIds,ParentId';
const desktopProfile={
  Name:'Orbit MPV',MaxStreamingBitrate:120_000_000,MusicStreamingTranscodingBitrate:384_000,
  DirectPlayProfiles:[
    {Container:'mkv,mp4,m4v,mov,webm,avi,ts,mpegts',Type:'Video',VideoCodec:'h264,hevc,av1,vp8,vp9,mpeg2video,mpeg4',
      AudioCodec:'aac,ac3,eac3,opus,mp3,mp2,flac,dts,truehd,vorbis,pcm_s16le'},
    {Container:'mp3,mp4,m4a,flac,wav,ogg,opus,webm',Type:'Audio',AudioCodec:'mp3,aac,alac,flac,opus,vorbis,pcm_s16le'},
  ],
  TranscodingProfiles:[
    {Container:'mp4',Type:'Video',Protocol:'http',Context:'Streaming',VideoCodec:'h264',AudioCodec:'aac',MaxAudioChannels:'2'},
  ],
};

export class JellyfinAdapter implements ProviderAdapter {
  constructor(private readonly connection:(id:string)=>JellyfinConnection,private readonly transport:typeof fetch=fetch){}

  private async json(server:JellyfinConnection,path:string,signal:AbortSignal,
    query:Record<string,number|string|boolean|undefined>={},body?:Json):Promise<Json>{
    const response=await this.transport(address(serverAddress(server.server),path,query),
      {redirect:'error',signal,method:body?'POST':'GET',headers:{Authorization:headers(server.device,server.token),
        Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    return boundedJson(response);
  }

  async test(connection:string,signal:AbortSignal){
    const server=this.connection(connection);
    await this.json(server,'Users/'+providerId(server.account),signal);
  }

  async browse(query:BrowseRequest,signal:AbortSignal){return this.page(query,signal,false);}
  async search(query:BrowseRequest,signal:AbortSignal){return this.page(query,signal,true);}

  private async page(query:BrowseRequest,signal:AbortSignal,search:boolean):Promise<MediaPage>{
    const server=this.connection(query.connection??'');
    const {account:userId}=server;
    const offset=query.offset??0, limit=query.limit??30, parent=query.library;
    if(!search&&!parent){
      const roots=await this.json(server,'UserViews',signal,{userId,includeExternalContent:false});
      const folders:MediaRecord[]=[
        {key:'@resume',title:'Continue Watching',kind:'folder'},{key:'@favorites',title:'Favorites',kind:'folder'},
        {key:'@new',title:'Recently Added',kind:'folder'},
      ];
      if(!Array.isArray(roots.Items))throw new PluginError('response','Jellyfin did not return its libraries.');
      const all=folders.concat(roots.Items.slice(0,200).flatMap((item:Json)=>jellyfinRecord(item)??[]));
      return {items:all.slice(offset,offset+limit),next:offset+limit<all.length?offset+limit:undefined};
    }
    const filters={userId,fields,startIndex:offset,limit,enableUserData:true,enableTotalRecordCount:true};
    const data=await this.json(server,parent==='@resume'?'Items/Resume':'Items',signal,{
      ...filters,parentId:parent&&!parent.startsWith('@')?providerId(parent):undefined,
      searchTerm:search?query.text?.trim():undefined,
      includeItemTypes:search?'Movie,Series,Episode,Audio,MusicAlbum,MusicArtist,Playlist,Recording':undefined,
      recursive:search||parent==='@favorites'||parent==='@new',
      isFavorite:parent==='@favorites'?true:undefined,
      sortBy:parent==='@new'?'DateCreated':search||parent==='@resume'?undefined:'SortName',
      sortOrder:parent==='@new'?'Descending':undefined,
    });
    if(!Array.isArray(data.Items)||data.Items.length>limit)throw new PluginError('response','Jellyfin returned an invalid library page.');
    const series=new Set<string>();
    const items:MediaRecord[]=data.Items.flatMap((entry:Json)=>{
      const record=jellyfinRecord(entry);
      if(!record)return [];
      if(parent==='@resume'){
        const key=record.kind==='episode'?record.parentKey??record.key:record.key;
        if(series.has(key))return [];
        series.add(key);
      }
      return [record];
    });
    return {items,next:data.Items.length===limit&&(typeof data.TotalRecordCount!=='number'||offset+limit<data.TotalRecordCount)?
      offset+limit:undefined};
  }

  async metadata(connection:string,key:string,signal:AbortSignal){
    const server=this.connection(connection);
    const record=jellyfinRecord(await this.json(server,'Items/'+providerId(key),signal,{userId:server.account}));
    if(!record)throw new PluginError('response','Jellyfin returned invalid title information.');
    return record;
  }

  async resolve(connection:string,key:string,options:Parameters<NonNullable<ProviderAdapter['resolve']>>[2],signal:AbortSignal):Promise<PlaybackSource>{
    const server=this.connection(connection), id=providerId(key);
    const record=await this.metadata(connection,id,signal);
    if(!record.playable)throw new PluginError('unsupported','Select an individual video or track.');
    const forced=options.method==='Transcode', resume=Math.max(0,options.positionMs??record.positionMs??0);
    const info=await this.json(server,'Items/'+id+'/PlaybackInfo',signal,{},{
      UserId:server.account,DeviceProfile:desktopProfile,MaxStreamingBitrate:desktopProfile.MaxStreamingBitrate,
      StartTimeTicks:Math.floor(resume*10_000),EnableDirectPlay:!forced,EnableDirectStream:!forced,
      EnableTranscoding:true,AllowVideoStreamCopy:!forced,AllowAudioStreamCopy:!forced,
    });
    const sources=Array.isArray(info.MediaSources)?info.MediaSources.filter((row:Json)=>row&&idFormat.test(row.Id??'')).slice(0,24):[];
    const direct=!forced&&sources.find((row:Json)=>row.SupportsDirectPlay===true);
    const stream=!forced&&!direct&&sources.find((row:Json)=>row.SupportsDirectStream===true&&row.TranscodingUrl);
    const chosen=direct||stream||sources.find((row:Json)=>row.SupportsTranscoding===true&&row.TranscodingUrl);
    if(!chosen)throw new PluginError('unsupported','Jellyfin did not offer a compatible playback source.');
    const method=direct?'DirectPlay':stream?'DirectStream':'Transcode';
    const session=typeof info.PlaySessionId==='string'&&idFormat.test(info.PlaySessionId)?info.PlaySessionId:undefined;
    const base=serverAddress(server.server);
    let url:URL;
    if(method==='DirectPlay'){
      url=address(base,(record.kind==='song'?'Audio/':'Videos/')+id+'/stream',
        {static:true,mediaSourceId:chosen.Id,playSessionId:session,deviceId:server.device});
    }else{
      const raw=String(chosen.TranscodingUrl);
      if(raw.length>4000||!/^\/(?:[a-zA-Z0-9_.~-]+\/)*videos\//i.test(raw))
        throw new PluginError('response','Jellyfin supplied an invalid stream address.');
      const relative=raw.startsWith(base.pathname)?raw:raw.slice(1);
      url=address(base,relative);
      if(/\.m3u8$/i.test(url.pathname))throw new PluginError('unsupported','This player requires a progressive Jellyfin stream.');
      for(const key of [...url.searchParams.keys()]){
        if(['apikey','token','accesstoken'].includes(key.toLowerCase().replaceAll('_','')))url.searchParams.delete(key);
      }
      if(url.pathname.includes(server.token)||[...url.searchParams].some(([key,value])=>key.includes(server.token)||value.includes(server.token)))
        throw new PluginError('response','Jellyfin included a credential in its stream address.');
    }
    const mediaFetch:typeof fetch=(input,init)=>{
      const value=new URL(String(input));
      if(value.href!==url.href)throw new PluginError('permission','This stream is limited to the configured media address.');
      const requestHeaders=new Headers(init?.headers);
      requestHeaders.set('Authorization',headers(server.device,server.token));
      return this.transport(value,{...init,headers:requestHeaders,redirect:'error'});
    };
    return {method,label:'Jellyfin · '+(method==='DirectPlay'?'Direct Play':method==='DirectStream'?'Direct Stream':'Transcoding'),
      url,fetch:mediaFetch,resumeMs:resume,session,sourceId:chosen.Id,durationMs:record.runtimeMs};
  }

  async progress(connection:string,key:string,source:PlaybackSource,event:'start'|'progress'|'stop',
    positionMs:number,paused:boolean,signal:AbortSignal){
    const server=this.connection(connection);
    const path='Sessions/Playing'+(event==='stop'?'/Stopped':event==='progress'?'/Progress':'');
    const result=await this.transport(address(serverAddress(server.server),path),{
      method:'POST',redirect:'error',signal,headers:{Authorization:headers(server.device,server.token),'Content-Type':'application/json'},
      body:JSON.stringify({ItemId:providerId(key),PlaySessionId:source.session,MediaSourceId:source.sourceId,
        PositionTicks:Math.max(0,Math.floor(positionMs*10_000)),IsPaused:paused,PlayMethod:source.method,CanSeek:true}),
    });
    status(result);
    await result.body?.cancel().catch(()=>{});
  }
}
