'use client';

import {useEffect,useState} from 'react';
import {readBrowserMediaProviders,observeBrowserMediaProviders} from '../../lib/browser-media-providers';
import {defaultHomeLayout,newHomeRow,saveHomeLayout,storedHomeLayout,type HomeRow} from '../../lib/stream-home-rows';

export default function StreamHomeSettings() {
 const [layout,setLayout] = useState(defaultHomeLayout);
 const [providers,setProviders] = useState<ReturnType<typeof readBrowserMediaProviders>>([]);
 const [status,setStatus] = useState('');
 const [availableGenres,setAvailableGenres] = useState<{id:number;name:string;type:'movie'|'tv'}[]>([]);
 useEffect(() => {
  setLayout(storedHomeLayout());
  const update = () => setProviders(readBrowserMediaProviders());
  update();
  const stop = observeBrowserMediaProviders(update);
  const controller = new AbortController();
  void fetch('/api/stream/catalog?feed=genres',{signal:controller.signal}).then(async response => {
   if (!response.ok) return;
   const value = await response.json() as {genres?:typeof availableGenres};
   if (!controller.signal.aborted && Array.isArray(value.genres)) setAvailableGenres(value.genres);
  }).catch(() => {});
  return () => {stop();controller.abort();};
 },[]);

 function edit(id:string,values:Partial<HomeRow>) {
  setLayout(previous => ({...previous,rows:previous.rows.map(row => row.id === id ? {...row,...values} : row)}));
  setStatus('');
 }

 function move(index:number,change:number) {
  setLayout(previous => {
   const rows = [...previous.rows];
   const target = index + change;
   if (target < 0 || target >= rows.length) return previous;
   [rows[index],rows[target]] = [rows[target],rows[index]];
   return {...previous,rows};
  });
  setStatus('');
 }

 return <section className="launch-setting web-catalog-provider">
  <h2>Stream homepage</h2>
  <p>Set the rows for this browser. Rows draw titles from your connected catalogues.</p>
  <form onSubmit={event => {
   event.preventDefault();
   try {setLayout(saveHomeLayout(layout));setStatus('Homepage saved.');}
   catch {setStatus('Could not save the homepage on this browser.');}
  }}>
   <label><input type="checkbox" checked={layout.automatic} onChange={event => {
    setLayout({...layout,automatic:event.target.checked});setStatus('');
   }}/> Show automatic catalogue rows</label>
   <fieldset className="stream-home-row-settings">
    <legend>Recommendations</legend>
    <label><input type="checkbox" checked={layout.hideCompleted !== false} onChange={event => {
     setLayout({...layout,hideCompleted:event.target.checked});setStatus('');
    }}/> Hide completed movies</label>
    {availableGenres.length > 0 && <label>Favorite genres <select multiple size={5} value={(layout.preferredGenres ?? []).map(String)}
     onChange={event => {
      setLayout({...layout,preferredGenres:[...event.target.selectedOptions].map(option => Number(option.value)).slice(0,12)});setStatus('');
     }}>
     {[...new Map(availableGenres.map(genre => [genre.id,genre.name]))].sort((a,b) => a[1].localeCompare(b[1]))
      .map(([id,name]) => <option key={id} value={id}>{name}</option>)}
    </select></label>}
    <button type="button" onClick={() => {setLayout({...layout,preferredGenres:[],hideCompleted:true});setStatus('');}}>Reset recommendation preferences</button>
   </fieldset>
   {layout.rows.map((row,index) => <fieldset className="stream-home-row-settings" key={row.id}>
    <legend>{row.title || 'Homepage row'}</legend>
    <label>Name <input value={row.title} maxLength={80} required onChange={event => edit(row.id,{title:event.target.value})}/></label>
    <label><input type="checkbox" checked={row.enabled} onChange={event => edit(row.id,{enabled:event.target.checked})}/> Show row</label>
    <label>Catalogue <select value={row.provider} onChange={event => edit(row.id,{provider:event.target.value,genreId:null})}>
     <option value="all">All connected catalogues</option><option value="tmdb">TMDB</option>
     {providers.map(provider => <option key={provider.id} value={'manual:' + provider.id}>{provider.name}</option>)}
     {row.provider.startsWith('manual:') && !providers.some(provider => 'manual:' + provider.id === row.provider) &&
      <option value={row.provider}>Unavailable catalogue</option>}
    </select></label>
    <label>Media type <select value={row.type} onChange={event => edit(row.id,{type:event.target.value as HomeRow['type'],genreId:null})}>
     <option value="all">Movies and series</option><option value="movie">Movies</option><option value="tv">Series</option>
    </select></label>
    <label>Release year <input type="number" min={1000} max={9999} value={row.year ?? ''} onChange={event => edit(row.id,{year:event.target.valueAsNumber || null})}/></label>
    {row.provider === 'tmdb' && (availableGenres.length > 0 || row.genreId !== null) && (() => {
     const options = new Map(availableGenres.filter(genre => row.type === 'all' || genre.type === row.type)
      .map(genre => [genre.id,genre.name]));
     return <label>Genre <select value={row.genreId ?? ''} onChange={event => edit(row.id,{genreId:Number(event.target.value) || null})}>
      <option value="">All genres</option>
      {[...options].sort((a,b) => a[1].localeCompare(b[1])).map(([id,name]) => <option key={id} value={id}>{name}</option>)}
      {row.genreId !== null && !options.has(row.genreId) && <option value={row.genreId}>Saved genre</option>}
     </select></label>;
    })()}
    <label>Sort <select value={row.sort} onChange={event => edit(row.id,{sort:event.target.value as HomeRow['sort']})}>
     <option value="provider">Catalogue order</option><option value="title">Title</option><option value="newest">Newest first</option><option value="rating">Highest rating</option>
    </select></label>
    <label>Artwork <select value={row.layout} onChange={event => edit(row.id,{layout:event.target.value as HomeRow['layout']})}>
     <option value="poster">Poster</option><option value="landscape">Landscape</option>
    </select></label>
    <label>Maximum titles <input type="number" min={1} max={30} value={row.limit} required onChange={event => edit(row.id,{limit:event.target.valueAsNumber || 1})}/></label>
    <div className="web-catalog-provider-actions">
     <button type="button" disabled={index === 0} onClick={() => move(index,-1)}>Move up</button>
     <button type="button" disabled={index === layout.rows.length-1} onClick={() => move(index,1)}>Move down</button>
     <button type="button" onClick={() => {setLayout({...layout,rows:layout.rows.filter(entry => entry.id !== row.id)});setStatus('');}}>Remove row</button>
    </div>
   </fieldset>)}
   <div className="web-catalog-provider-actions">
    <button type="button" disabled={layout.rows.length >= 12} onClick={() => {setLayout({...layout,rows:[...layout.rows,newHomeRow()]});setStatus('');}}>Add homepage row</button>
    <button type="submit">Save homepage</button>
   </div>
  </form>
  <p role="status">{status}</p>
 </section>;
}
