import {useState} from 'react';
import {native} from './bridge';

const siteKey='orbit-center-sources';
const feedKey='orbit-stream-feeds';
const feedLimit=12;
const adapterTokens=/\{(imdbId|season|episode)\}/g;
type SiteAdapter={endpoint:string;items?:string;fields:{imdbId:string;url:string;kind?:string;page?:string;season?:string;episode?:string}};
export type StreamSite=string|{url:string;adapter:SiteAdapter};
type UserSite={name:string;url:string;feed?:string;adapter?:SiteAdapter};

function website(value:string,httpsOnly=false){
 const address=new URL(value.trim());
 if((httpsOnly?address.protocol!=='https:':!['http:','https:'].includes(address.protocol))||address.username||address.password)
  throw Error(httpsOnly?'Enter an HTTPS feed URL.':'Enter an HTTP or HTTPS website URL.');
 return address;
}
function parseAdapter(value:unknown,origin:string):SiteAdapter{
 if(!value||typeof value!=='object')throw Error('Enter a JSON playback adapter.');
 const data=value as Partial<SiteAdapter>;
 const endpoint=data.endpoint;
 if(typeof endpoint!=='string'||endpoint.length>1200||!endpoint.includes('{imdbId}'))throw Error('The adapter endpoint needs an {imdbId} placeholder.');
 const filtered=endpoint.replace(adapterTokens,'sample');
 if(/[{}]/.test(filtered)||website(filtered,true).origin!==origin)throw Error('The adapter needs a same-origin HTTPS endpoint.');
 const path=/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){0,7}$/;
 const fields=data.fields;
 if(!fields||typeof fields!=='object'||typeof fields.imdbId!=='string'||typeof fields.url!=='string')throw Error('Map the IMDb ID and URL response fields.');
 const mapped:SiteAdapter['fields']={imdbId:fields.imdbId,url:fields.url};
 for(const key of ['kind','page','season','episode'] as const)if(fields[key]!==undefined)mapped[key]=fields[key];
 for(const field of [...Object.values(mapped),data.items??'imdbId'])if(typeof field!=='string'||field.length>120||!path.test(field))throw Error('Use dot-separated JSON field paths.');
 return {endpoint,items:data.items,fields:mapped};
}

function readSites():UserSite[]{
 try{
  const items=JSON.parse(localStorage.getItem(siteKey)??'[]');
  if(!Array.isArray(items))return [];
  return items.flatMap(item=>{
   if(typeof item?.url!=='string')return [];
   try{
    const url=website(item.url).href;
    let adapter:SiteAdapter|undefined;
    try{if(item.adapter)adapter=parseAdapter(item.adapter,new URL(url).origin);}catch{}
    return [{url,adapter,name:typeof item.name==='string'&&item.name?item.name:website(url).hostname,feed:typeof item.feed==='string'?website(item.feed,true).href:undefined}];
   }catch{return [];}
  });
 }catch{return [];}
}
function readStandaloneFeeds():string[]{
 try{
  const items=JSON.parse(localStorage.getItem(feedKey)??'[]');
  return Array.isArray(items)?items.flatMap(item=>{try{return [website(item,true).href];}catch{return [];}}):[];
 }catch{return [];}
}
function combinedFeeds(sites:UserSite[],standalone:string[]){
 return [...new Set([...sites.flatMap(site=>site.feed?[site.feed]:[]),...standalone])];
}

export function readStreamFeeds(){
 const sites=readSites();
 const automatic=sites.flatMap(site=>{
  const address=new URL(site.url);
  return !site.feed&&address.protocol==='https:'?[new URL('/.well-known/orbit-streams.json',address).href]:[];
 });
 return [...new Set([...combinedFeeds(sites,readStandaloneFeeds()),...automatic])].slice(0,feedLimit);
}

export function readStreamSitePages(){
 const sites=readSites();
 const pages:Record<string,StreamSite>={};
 for(const feed of readStreamFeeds()){
  const address=new URL(feed);
  const site=sites.find(item=>item.feed===feed||(!item.feed&&new URL(item.url).origin===address.origin&&address.pathname==='/.well-known/orbit-streams.json'));
  if(site&&new URL(site.url).protocol==='https:')pages[feed]=site.adapter?{url:site.url,adapter:site.adapter}:site.url;
  else if(address.pathname==='/'&&!address.search)pages[feed]=address.href;
 }
 return pages;
}

export default function UserSites(){
 const [sites,setSites]=useState(readSites),[standalone,setStandalone]=useState(readStandaloneFeeds);
 const [editing,setEditing]=useState<string|null>(null);
 const [url,setUrl]=useState(''),[feed,setFeed]=useState(''),[adapterText,setAdapterText]=useState(''),[status,setStatus]=useState('');
 function persistSites(next:UserSite[]){localStorage.setItem(siteKey,JSON.stringify(next));setSites(next);}
 function add(){
  try{
   const address=website(url);
   const feedAddress=feed.trim()?website(feed,true).href:undefined;
   const adapter=adapterText.trim()?parseAdapter(JSON.parse(adapterText),address.origin):undefined;
   const next=[...sites.filter(site=>site.url!==address.href&&site.url!==editing),{name:address.hostname,url:address.href,feed:feedAddress,adapter}];
   if(combinedFeeds(next,standalone).length>feedLimit)throw Error('Orbit can search up to 12 feeds.');
   persistSites(next);
   setUrl('');setFeed('');setAdapterText('');setEditing(null);setStatus('Site saved.');
  }catch(error){setStatus((error as Error).message);}
 }
 async function open(target:string){
  setStatus('');
  try{await native().entertainment('browser',{url:target});}
  catch(error){setStatus((error as Error).message);}
 }
 return <section className="launch-setting" aria-label="User sites">
  <h2>User sites</h2>
  <form className="orbit-stream-form" onSubmit={event=>{event.preventDefault();add();}}>
   <label>Website URL <input type="url" required value={url} onChange={event=>setUrl(event.target.value)}/></label>
   <label>Stream feed URL (optional) <input type="url" value={feed} onChange={event=>setFeed(event.target.value)}/></label>
   <details className="site-adapter-config" open={!!adapterText}>
    <summary>JSON playback adapter (optional)</summary>
    <label>Adapter configuration <textarea rows={5} value={adapterText} onChange={event=>setAdapterText(event.target.value)} placeholder={'{"endpoint":"https://site.example/api/play?id={imdbId}","items":"results","fields":{"imdbId":"imdb","url":"stream.url"}}'}/></label>
   </details>
   <button>{editing?'Save changes':'Add site'}</button>
   {editing&&<button type="button" onClick={()=>{setEditing(null);setUrl('');setFeed('');setAdapterText('');setStatus('');}}>Cancel</button>}
  </form>
  <p role="status">{status}</p>
  {sites.map(site=><div className="orbit-stream-source" key={site.url}>
   <span>{site.name}{site.feed?' · Stream feed connected':''}{site.adapter?' · JSON adapter configured':''}</span>
   <button onClick={()=>void open(site.url)}>Open site</button>
   <button onClick={()=>{setEditing(site.url);setUrl(site.url);setFeed(site.feed??'');setAdapterText(site.adapter?JSON.stringify(site.adapter,null,2):'');setStatus('Edit the addresses above, then save the site.');}}>Edit</button>
   <button onClick={()=>persistSites(sites.filter(other=>other.url!==site.url))}>Remove site</button>
  </div>)}
  {standalone.map(feedUrl=><div className="orbit-stream-source" key={feedUrl}>
   <span>{new URL(feedUrl).hostname} · Stream feed</span>
   <button onClick={()=>{const next=standalone.filter(other=>other!==feedUrl);localStorage.setItem(feedKey,JSON.stringify(next));setStandalone(next);}}>Remove feed</button>
  </div>)}
 </section>;
}
