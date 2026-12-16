const desktopCatalogueKinds = [['all','All'],['tv','Series'],['movie','Movies']];
const desktopCatalogueCandidateLimit = 4096;
const desktopCatalogueBatchSize = 384;

function desktopCatalogueYear(item) {
 const releaseDate=typeof item.releaseDate==='string'?item.releaseDate.slice(0,4):null;
 const year=Number(item.year??releaseDate);
 return Number.isInteger(year) && year>=1800 && year<=2099 ? year : null;
}

function desktopCatalogueKey(item) {
 return item.type+':'+(item.imdbId||item.id);
}

function desktopCatalogueCandidate(item,kind,query) {
 if(kind!=='all'&&item.type!==kind)return false;
 if(query.season==null)return true;
 if(item.type!=='tv')return false;
 return (item.season==null||Number(item.season)===query.season)&&
  (item.episode==null||Number(item.episode)===query.episode);
}

function useDesktopCatalogueMatches(catalogue,term,query,kind,composing,hasExact) {
 const [checked,setChecked]=v.useState(null);
 const needed=!composing&&!hasExact&&!query.exactIdentifier&&catalogue.length>0&&query.providerTerm.length>=2&&query.providerTerm.length<=160;
 v.useEffect(()=>{
  if(!needed)return;
  const matches=[];
  const seen=new Set();
  const count=Math.min(catalogue.length,desktopCatalogueCandidateLimit);
  let index=0;
  let timer=setTimeout(scan,150);
  function scan() {
   const next=Math.min(index+desktopCatalogueBatchSize,count);
   const batch=[];
   for(;index<next;index++){
    const item=catalogue[index];
    if(!desktopCatalogueCandidate(item,kind,query))continue;
    const key=desktopCatalogueKey(item);
    if(seen.has(key))continue;
    seen.add(key);
    batch.push({key,title:item.title,year:desktopCatalogueYear(item),series:item.type==='tv',
     season:item.season==null?null:Number(item.season),episode:item.episode==null?null:Number(item.episode),
     value:item,aliases:[item.originalTitle,item.series].filter(Boolean)});
   }
   matches.push(...DesktopCatalogueSpelling.rank(query,batch));
   if(index<count){timer=setTimeout(scan,0);return;}
   matches.sort((left,right)=>left.distance-right.distance);
   setChecked({catalogue,term,kind,matches});
  }
  return ()=>clearTimeout(timer);
 },[catalogue,term,kind,query,needed]);
 const matches=needed&&checked?.catalogue===catalogue&&checked.term===term&&checked.kind===kind
  ?checked.matches:null;
 return {matches:matches??[],pending:needed&&matches===null};
}

function desktopCatalogueDirect(catalogue,kind,query,normalize,deduplicate) {
 const term=normalize(query.title);
 const literal=query.titleMayIncludeYear?normalize(query.providerTerm):'';
 if(!term&&!literal)return {titles:[],hasExact:false};
 const rows=[];
 for(const item of catalogue){
  if(!desktopCatalogueCandidate(item,kind,query))continue;
  const title=normalize(item.series||item.title);
  const titles=[item.title,item.originalTitle,item.series].filter(Boolean).map(normalize);
  const fields=[...titles,...[item.director,item.imdbId,...item.cast??[],...item.genres??[]].filter(Boolean).map(normalize)];
  const dateMatches=query.year==null||desktopCatalogueYear(item)===query.year;
  const match=dateMatches&&term&&fields.some(field=>field.includes(term));
  const literalMatch=literal&&titles.includes(literal);
  if(!match&&!literalMatch)continue;
  const exactPrimary=match&&title===term||literalMatch&&title===literal;
  const exactAlias=match&&titles.includes(term)||literalMatch&&titles.includes(literal);
  const prefix=match&&title.startsWith(term)||literalMatch&&title.startsWith(literal);
  const coordinates=query.season==null||Number(item.season)===query.season&&Number(item.episode)===query.episode;
  const score=coordinates&&exactPrimary?3:coordinates&&exactAlias?2:prefix?1:0;
  rows.push({item,score});
 }
 rows.sort((left,right)=>right.score-left.score);
 return {titles:deduplicate(rows.map(row=>row.item)).slice(0,100),hasExact:rows.some(row=>row.score>=2)};
}

function DesktopCatalogueSearchResults({term,catalogue,kind,onKind,composing,refreshing,retryCatalogue,onLibrary,
 select,normalize,deduplicate,renderPoster,renderInfo}) {
 const query=v.useMemo(()=>DesktopCatalogueSpelling.parse(term),[term]);
 const entered=Boolean(query.providerTerm);
 const direct=v.useMemo(()=>composing?{titles:[],hasExact:false}:desktopCatalogueDirect(catalogue,kind,query,normalize,deduplicate),
  [catalogue,kind,query,composing,normalize,deduplicate]);
 const {matches,pending}=useDesktopCatalogueMatches(catalogue,term,query,kind,composing,direct.hasExact);
 const exact=matches.filter(match=>match.exact).map(match=>match.value);
 const suggested=DesktopCatalogueSpelling.suggestions(matches);
 const seen=new Set(suggested.map(desktopCatalogueKey));
 const results=[];
 for(const item of [...exact,...direct.titles]){
  const key=desktopCatalogueKey(item);
  if(seen.has(key))continue;
  seen.add(key);
  results.push(item);
  if(results.length===100)break;
 }
 const button=item=>{
  const label=item.series||item.title;
  const spelling= suggested.length===1 ? 'Did you mean '+label.replace(/[?]+$/,'')+'?' : label;
  const episode=query.episode==null?null:'S'+String(query.season).padStart(2,'0')+'E'+String(query.episode).padStart(2,'0');
  const meta=[desktopCatalogueYear(item),item.type==='tv'?'Series':'Movie',episode].filter(Boolean).join(' · ');
  return F.jsxs('button',{type:'button',className:'catalogue-suggestion','data-media-id':item.id,
   'aria-label':suggested.length===1?spelling:label+' · '+meta,
   onClick:event=>select(item,event.currentTarget,query),children:[
    item.poster&&F.jsx('img',{src:item.poster,alt:'',loading:'lazy',referrerPolicy:'no-referrer',
     onError:event=>{event.currentTarget.hidden=true}}),
    F.jsxs('span',{children:[F.jsx('strong',{children:spelling}),F.jsx('small',{children:meta})]}),
   ]},desktopCatalogueKey(item));
 };
 const spelling=suggested.length===1
  ?F.jsx('div',{className:'catalogue-spelling',children:button(suggested[0])})
  :suggested.length>1&&F.jsxs('section',{className:'catalogue-spelling','aria-label':'Suggested titles',children:[
   F.jsx('h2',{children:'Suggested titles'}),suggested.map(button),
  ]});
 const anchor=document.getElementById('catalogue-spelling-anchor');
 const placedSpelling=spelling&&anchor&&typeof St!=='undefined'&&typeof St.createPortal==='function'
  ?St.createPortal(spelling,anchor):spelling;
 return F.jsxs('section',{'aria-label':'Search results',className:'catalog-search-results',children:[
  placedSpelling,
  F.jsx('div',{className:'catalogue-search-kinds',role:'group','aria-label':'Title type',children:
   desktopCatalogueKinds.map(([value,label])=>F.jsx('button',{type:'button','aria-pressed':kind===value,
    onClick:()=>onKind(value),children:label},value))}),
  (results.length>0||!suggested.length)&&F.jsx('h2',{children:entered?'Results':'Movies and series'}),
  !catalogue.length?F.jsxs('div',{className:'catalog-empty',children:[
   F.jsx('p',{children:refreshing?'Loading catalogue…':'Load the catalog before searching for titles.'}),
   F.jsx('button',{type:'button',disabled:refreshing,onClick:retryCatalogue,
    children:refreshing?'Loading catalog…':'Load catalog'}),
   onLibrary&&F.jsx('button',{type:'button',onClick:onLibrary,children:'Add local videos'}),
  ]}):!entered?F.jsx('p',{children:'Enter a title, person or genre to search.'}):
   results.length?F.jsx('div',{className:'catalog-search-grid',children:results.map(item=>F.jsxs('button',
    {'data-media-id':item.id,className:'center-poster',onClick:event=>select(item,event.currentTarget,query),
     children:[F.jsx('span',{className:'catalog-poster-image',children:renderPoster(item)}),renderInfo(item)]},
     desktopCatalogueKey(item)))}):
   pending||refreshing?F.jsx('p',{role:'status',children:refreshing?'Loading catalogue…':'Checking for similar titles…'}):
   !composing&&!suggested.length&&F.jsx('p',{role:'status',children:'No matching titles.'}),
 ]});
}
