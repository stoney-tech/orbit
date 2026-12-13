import {cleanMedia,PluginError,type BrowseRequest,type Manifest,type MediaRecord,type ProviderAdapter} from './contracts';
import {serverAddress} from './jellyfin';

export const kodiManifest:Manifest={
  id:'orbit.kodi',name:'Kodi Bridge',description:'Browse a Kodi library and start playback on that Kodi device.',
  author:'Orbit',website:'https://kodi.tv',license:'LicenseRef-Orbit',version:'1.0.0',minimumOrbitVersion:'1.5.0',
  apiVersion:1,platforms:['linux'],category:'media-server',icon:'server',
  capabilities:['test','browse','search','remote-play'],permissions:['configured-server','plugin-credentials','remote-control'],
  dependencies:[],configuration:[
    {key:'name',label:'Connection name',kind:'text',required:false},
    {key:'server',label:'Kodi address',kind:'url',required:true},
    {key:'username',label:'Username',kind:'text',required:false},
    {key:'password',label:'Password',kind:'secret',required:false},
  ],updates:{channel:'application'},integrity:{kind:'bundled'},
};
export interface KodiConnection {name:string;server:string;username?:string;password?:string;}
type KodiRequest={method:string;params?:Record<string,unknown>};
type KodiResult=Record<string,unknown>;

export function kodiConnection(name:unknown,server:unknown,user:unknown,password:unknown):KodiConnection{
  const address=serverAddress(server);
  if(typeof user!=='string'||typeof password!=='string'||user.length>150||password.length>500||
    /[\u0000-\u001f:\u007f]/.test(user)||/[\u0000-\u001f\u007f]/.test(password)||password&&!user)
    throw new PluginError('invalid','Enter a compatible Kodi username and password.');
  const label=typeof name==='string'?name.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,80):'';
  return {name:label||address.hostname,server:address.href,username:user,password};
}

function safeIds(value:unknown){
  const ids=value&&typeof value==='object'?value as Record<string,unknown>:{};
  return {imdb:ids.imdb,tmdb:ids.tmdb,tvdb:ids.tvdb};
}
function normal(row:unknown,kind:'movie'|'series'|'season'|'episode',series?:number):MediaRecord|undefined{
  if(!row||typeof row!=='object')return;
  const data=row as Record<string,unknown>;
  const field=kind==='movie'?'movieid':kind==='episode'?'episodeid':kind==='series'?'tvshowid':'season';
  const id=data[field];
  if(typeof id!=='number'||!Number.isSafeInteger(id)||id<0)return;
  const resume=data.resume&&typeof data.resume==='object'?data.resume as Record<string,unknown>:{};
  const position=typeof resume.position==='number'&&Number.isFinite(resume.position)?Math.round(resume.position*1000):undefined;
  const key=kind==='season'?'season:'+series+':'+id:kind+':'+id;
  return cleanMedia({key,kind,title:data.title??data.label,description:data.plot,year:data.year,
    positionMs:position,ids:safeIds(data.uniqueid),playable:kind==='episode'||kind==='movie',
    parentKey:typeof data.tvshowid==='number'?'series:'+data.tvshowid:undefined,season:data.season,episode:data.episode});
}

export class KodiAdapter implements ProviderAdapter {
  constructor(private readonly settings:(id:string)=>KodiConnection,private readonly transport:typeof fetch=fetch){}

  private async rpc(connection:string,requests:KodiRequest[],signal:AbortSignal):Promise<unknown[]>{
    const {server,username,password}=this.settings(connection);
    const target=new URL('jsonrpc',serverAddress(server));
    const headers:Record<string,string>={Accept:'application/json','Content-Type':'application/json'};
    if(username)headers.Authorization='Basic '+Buffer.from(username+':'+(password??''),'utf8').toString('base64');
    const outgoing=requests.map(({method,params},index)=>({jsonrpc:'2.0',id:index+1,method,params}));
    const response=await this.transport(target,{method:'POST',headers,redirect:'error',signal,
      body:JSON.stringify(outgoing.length===1?outgoing[0]:outgoing)});
    if(!response.ok||!response.body){
      await response.body?.cancel().catch(()=>{});
      if(response.status===401||response.status===403)throw new PluginError('authentication','Kodi rejected the connection credentials.');
      throw new PluginError('offline','Orbit could not reach the Kodi JSON-RPC service.');
    }
    const reader=response.body.getReader(),decoder=new TextDecoder();
    let total=0,text='';
    try{
      for(;;){
        const part=await reader.read();
        if(part.done)break;
        if((total+=part.value.length)>2*1024*1024)throw new PluginError('response','Kodi returned a page that is too large.');
        text+=decoder.decode(part.value,{stream:true});
      }
    }finally{await reader.cancel().catch(()=>{});}
    let result:unknown;
    try{result=JSON.parse(text+decoder.decode());}
    catch{throw new PluginError('response','Kodi returned an invalid JSON-RPC response.');}
    const rows=Array.isArray(result)?result:[result];
    if(rows.length!==outgoing.length)throw new PluginError('response','Kodi returned an incomplete JSON-RPC response.');
    return outgoing.map(({id})=>{
      const match=rows.find(row=>row?.id===id&&row?.jsonrpc==='2.0');
      if(!match||match.error||!Object.hasOwn(match,'result'))
        throw new PluginError('unavailable','Kodi could not complete this library or playback request.');
      return match.result;
    });
  }

  async test(connection:string,signal:AbortSignal){
    const [value]=await this.rpc(connection,[{method:'JSONRPC.Ping'}],signal);
    if(value!=='pong')throw new PluginError('response','Kodi returned an unexpected connection response.');
  }

  async browse(query:BrowseRequest,signal:AbortSignal){
    const path=query.library;
    if(!path)return {items:[{key:'movies',title:'Movies',kind:'folder' as const},
      {key:'series',title:'TV Shows',kind:'folder' as const}]};
    const offset=query.offset??0, limit=query.limit??30;
    const limits={start:offset,end:offset+limit}, sort={method:'label'};
    const movieFields=['title','plot','year','resume','uniqueid'];
    const episodeFields=['title','plot','season','episode','resume','uniqueid','tvshowid'];
    let request:KodiRequest, list:string,kind:'movie'|'series'|'season'|'episode',parent:number|undefined;
    if(path==='movies'||path==='series'){
      kind=path==='movies'?'movie':'series';
      list=kind==='movie'?'movies':'tvshows';
      request={method:'VideoLibrary.'+(kind==='movie'?'GetMovies':'GetTVShows'),
        params:{limits,sort,properties:kind==='movie'?movieFields:['title','plot','year','uniqueid']}};
    }else{
      const match=/^(series|season):(\d{1,9})(?::(\d{1,4}))?$/.exec(path);
      if(!match)throw new PluginError('invalid','Choose a Kodi library, series or season.');
      parent=Number(match[2]);
      kind=match[1]==='series'?'season':'episode';
      list=kind==='season'?'seasons':'episodes';
      request={method:kind==='season'?'VideoLibrary.GetSeasons':'VideoLibrary.GetEpisodes',params:{
        limits,sort,tvshowid:parent,properties:kind==='season'?['season']:episodeFields,
        ...(kind==='episode'?{season:Number(match[3])}:{}),
      }};
    }
    const [value]=await this.rpc(query.connection??'',[request],signal);
    const data=value as KodiResult, rows=data?.[list];
    if(rows!==undefined&&(!Array.isArray(rows)||rows.length>limit))
      throw new PluginError('response','Kodi returned an invalid library page.');
    const total=(data?.limits as {total?:number})?.total;
    return {items:Array.isArray(rows)?rows.flatMap(row=>normal(row,kind,parent)??[]):[],
      next:typeof total==='number'&&offset+limit<total?offset+limit:undefined};
  }

  async search(query:BrowseRequest,signal:AbortSignal){
    const text=query.text?.trim();
    if(!text||text.length>160)throw new PluginError('invalid','Enter a Kodi library search term.');
    const limit=query.limit??30;
    const filter={field:'title',operator:'contains',value:text};
    const rows=await this.rpc(query.connection??'',[
      {method:'VideoLibrary.GetMovies',params:{limits:{start:0,end:limit},filter,properties:['title','plot','year','resume','uniqueid']}},
      {method:'VideoLibrary.GetTVShows',params:{limits:{start:0,end:limit},filter,properties:['title','plot','year','uniqueid']}},
    ],signal);
    const extract=(value:unknown,list:string,kind:'movie'|'series')=>{
      const items=(value as KodiResult)?.[list];
      if(items===undefined)return [];
      if(!Array.isArray(items)||items.length>limit)throw new PluginError('response','Kodi returned an invalid search page.');
      return items.flatMap(row=>normal(row,kind)??[]);
    };
    return {items:[...extract(rows[0],'movies','movie'),...extract(rows[1],'tvshows','series')].slice(0,limit)};
  }

  async remotePlay(connection:string,key:string,signal:AbortSignal){
    const match=/^(movie|episode):([1-9]\d{0,8})$/.exec(key);
    if(!match)throw new PluginError('invalid','Choose a movie or episode from Kodi.');
    const item={[match[1]+'id']:Number(match[2])};
    const [result]=await this.rpc(connection,[{method:'Player.Open',params:{item,options:{resume:true}}}],signal);
    if(result!=='OK')throw new PluginError('unavailable','Kodi did not accept the playback request.');
  }
}
