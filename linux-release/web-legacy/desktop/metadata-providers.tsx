import {useEffect,useState} from 'react';
import {native} from './bridge';
import tmdbLogo from './assets/tmdb-logo.svg';

export default function MetadataProviders(){
 const [connected,setConnected]=useState(false),[token,setToken]=useState(''),[status,setStatus]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{
  void native().entertainment('metadata-providers').then(result=>setConnected(result.tmdb)).catch(error=>setStatus(error.message));
 },[]);
 async function run(action:string){
  setBusy(true);setStatus('');
  try{
   const result=await native().entertainment(action,action==='tmdb-connect'?{token:token.trim()}:undefined);
   if(action==='imdb-import-primary-images'){
    if(result!==null)setStatus(result+' IMDb poster references imported.');
   }else{
    setConnected(result);setToken('');setStatus(result?'TMDB connected.':'TMDB disconnected.');
   }
  }catch(error){setStatus((error as Error).message);}
  finally{setBusy(false);}
 }
 return <section className="launch-setting">
  <h2>Metadata providers</h2>
  <h3>IMDb posters</h3>
  <button disabled={busy} onClick={()=>void run('imdb-import-primary-images')}>Import IMDb Primary Images</button>
  <p>Use a licensed IMDb Title Primary Images JSON Lines export.</p>
  <p>TV posters from TVmaze. Public-domain movie posters from Wikimedia Commons where available.</p>
  <h3>TMDB titles and posters</h3>
  {connected?<button disabled={busy} onClick={()=>void run('tmdb-disconnect')}>Disconnect TMDB</button>:
   <form className="orbit-stream-form" onSubmit={event=>{event.preventDefault();void run('tmdb-connect');}}>
    <label>TMDB API key or read access token <input type="password" required autoComplete="off" value={token} onChange={event=>setToken(event.target.value)}/></label>
    <button disabled={busy}>Connect TMDB</button>
   </form>}
  <p role="status">{status}</p>
  <div aria-label="Metadata credits">
   <img src={tmdbLogo} width={110} style={{height:'auto'}} alt="TMDB"/>
   <p>This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
   <p>IMDb provides ratings and licensed primary images. TVmaze provides additional episode information and stills under CC BY-SA.</p>
  </div>
 </section>;
}
