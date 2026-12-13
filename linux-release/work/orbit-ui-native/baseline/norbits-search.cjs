const {BrowserWindow,session}=require('electron');
const {setTimeout:delay}=require('node:timers/promises');
const {randomUUID}=require('node:crypto');

const providers=[
 {name:'Movy',url:'https://www.movy.sx/'},
 {name:'Cinejoy',url:'https://cinejoy.pk/'},
 {name:'ShuttleTV',url:'https://shuttletv.pk/'}
];
const normalize=value=>value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const host=value=>new URL(value).hostname.replace(/^www\./,'');
function sameSite(value,root){
 try{
  const url=new URL(value);
  return url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&host(url)===host(root);
 }catch{return false;}
}

// Adapt the archive's public search selectors to Orbit's existing Chromium runtime.
function collect(provider,query){
 const visible=element=>element.getClientRects().length>0;
 const text=element=>element?.innerText?.trim()??'';
 const lines=element=>text(element).split('\n').filter(Boolean);
 const normalized=value=>value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 const exact=value=>normalized(value)===normalized(query);
 if(provider==='Movy'){
  const field=[...document.querySelectorAll('input[aria-label="Search"],input[placeholder*="Search movies" i]')].find(visible);
  if(!field){
   [...document.querySelectorAll('button[aria-label="Search"],button[title="Search"]')].find(visible)?.click();
   return [];
  }
  if(field.value!==query){
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,query);
   field.dispatchEvent(new Event('input',{bubbles:true}));
   return [];
  }
  return [...document.querySelectorAll('.header-search-cluster .mv-panel button[aria-expanded]:has(p)')].filter(visible).slice(0,30).flatMap(card=>{
   const title=text(card.querySelector('p'));
   if(!exact(title))return [];
   if(card.getAttribute('aria-expanded')==='false')card.click();
   const link=[...card.parentElement.querySelectorAll('a[href]')].find(a=>text(a).toLowerCase()==='see more');
   return link?[{title,url:link.href,metadata:lines(card).slice(1).join(' ')}]:[];
  });
 }
 if(provider==='Custom'){
  const field=[...document.querySelectorAll('input[type=search],input[name=q],input[placeholder*="search" i],input[aria-label*="search" i]')].find(visible);
  if(field&&field.value!==query){
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,query);
   field.dispatchEvent(new Event('input',{bubbles:true}));
   field.form?.requestSubmit();
   if(!field.form)field.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true}));
   return [];
  }
  return [...document.querySelectorAll('a[href]')].filter(visible).slice(0,150).map(link=>{
   const title=(link.getAttribute('title')||link.getAttribute('aria-label')||lines(link)[0]||link.querySelector('img[alt]')?.alt||'').trim();
   return {title,url:link.href,metadata:lines(link).slice(1).join(' ')};
  });
 }
 if(provider==='ShuttleTV'){
  const cards=[...document.querySelectorAll('div.group.cursor-pointer:has(img[alt])')].filter(visible);
  const card=cards.find(card=>exact(card.querySelector('img').alt));
  if(!card)return [];
  const title=card.querySelector('img').alt;
  const metadata=text(card);
  card.click();
  const url=new URL(location.href);
  return [{title,url:url.searchParams.has('media')?url.href:null,metadata}];
 }
 return [...document.querySelectorAll('a:is([href^="/movie/"],[href^="/tv/"],[href^="/series/"])')].filter(visible).slice(0,60)
  .map(link=>({title:lines(link)[0]||link.querySelector('img[alt]')?.alt,url:link.href,metadata:lines(link).slice(1).join(' ')}));
}

async function searchProvider(provider,query,year,type,blocker){
 const target=new URL(provider.name==='Movy'||provider.name==='Custom'?provider.url:'/search',provider.url);
 if(!['Movy','Custom'].includes(provider.name))target.searchParams.set('q',query);
 const partition=session.fromPartition('orbit-site-search-'+randomUUID(),{cache:false});
 partition.setPermissionRequestHandler((_page,_permission,respond)=>respond(false));
 partition.setPermissionCheckHandler(()=>false);
 if(blocker){
  partition.webRequest.onBeforeRequest(blocker.onBeforeRequest);
  partition.webRequest.onHeadersReceived(blocker.onHeadersReceived);
 }
 const window=new BrowserWindow({show:false,webPreferences:{session:partition,contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false}});
 const contents=window.webContents;
 contents.setWindowOpenHandler(()=>({action:'deny'}));
 for(const event of ['will-navigate','will-redirect'])contents.on(event,(e,url)=>{if(!sameSite(url,provider.url))e.preventDefault();});
 const timeout=setTimeout(()=>{if(!window.isDestroyed())window.destroy();},14000);
 try{
  await contents.loadURL(target.href);
  if(!sameSite(contents.getURL(),provider.url)||/just a moment|access denied|not a bot/i.test(contents.getTitle()))return [];
  const script='('+collect.toString()+')('+JSON.stringify(provider.name)+','+JSON.stringify(query)+')';
  for(let i=0;i<15;i++){
   const matches=await contents.executeJavaScript(script);
   if(!sameSite(contents.getURL(),provider.url))return [];
   if(provider.name==='ShuttleTV'&&matches[0]&&!matches[0].url){
    for(let attempt=0;attempt<5;attempt++){
     await delay(150);
     if(!sameSite(contents.getURL(),provider.url))return [];
     const address=new URL(contents.getURL());
     if(address.searchParams.has('media')){matches[0].url=address.href;break;}
    }
   }
   const exact=matches.filter(match=>{
    if(typeof match.title!=='string'||normalize(match.title)!==normalize(query)||!sameSite(match.url,provider.url))return false;
    const listedYear=match.metadata?.match(/\b(?:19|20)\d{2}\b/)?.[0];
    if(year&&listedYear&&Number(listedYear)!==year)return false;
    const route=new URL(match.url).pathname;
    if(type==='tv'&&(/^\/movie\//.test(route)||/\bmovie\b/i.test(match.metadata)))return false;
    if(type==='movie'&&(/^\/(?:tv|series)\//.test(route)||/\b(?:series|tv show)\b/i.test(match.metadata)))return false;
    return true;
   });
   if(exact.length)return exact.slice(0,12).map(match=>({url:match.url,site:provider.name==='Custom'?host(provider.url):provider.name,title:match.title}));
   await delay(450);
  }
  return [];
 }catch{return [];}
 finally{
  clearTimeout(timeout);
  if(blocker){
   partition.webRequest.onBeforeRequest(null);
   partition.webRequest.onHeadersReceived(null);
  }
  if(!window.isDestroyed())window.destroy();
 }
}

module.exports=function createNorbitsSearch(setupBlocking){
 let pending;
 return function search({query,year,type,sites=[]}){
  if(typeof query!=='string'||!query.trim()||query.length>200)throw Error('Enter a movie or TV title.');
  if(!Array.isArray(sites)||sites.length>12)throw Error('Select up to 12 sites.');
  const chosen=[...providers];
  for(const site of sites){
   if(typeof site!=='string'||!sameSite(site,site))continue;
   if(!chosen.some(entry=>host(entry.url)===host(site)))chosen.push({name:'Custom',url:site});
  }
  if(pending)throw Error('A site search is already running.');
  pending=setupBlocking().then(blocker=>Promise.all(chosen.slice(0,12).map(provider=>searchProvider(provider,query.trim(),year,type,blocker))))
   .then(results=>[...new Map(results.flat().map(result=>[result.url,result])).values()].slice(0,12))
   .finally(()=>{pending=undefined;});
  return pending;
 };
};
