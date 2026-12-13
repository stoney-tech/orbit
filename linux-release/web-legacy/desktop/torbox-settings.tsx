import {useEffect,useState} from 'react';
import {native} from './bridge';
export default function TorBoxSettings(){
 const [connected,setConnected]=useState(false),[token,setToken]=useState(''),[status,setStatus]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{void native().entertainment('torbox-status').then(setConnected).catch(e=>setStatus(e.message));},[]);
 async function run(action:string){setBusy(true);setStatus('');try{const result=await native().entertainment(action,action==='torbox-connect'?{token:token.trim()}:undefined);setConnected(result);setToken('');setStatus(result?'TorBox connected.':'TorBox disconnected.');}catch(e){setStatus((e as Error).message);}finally{setBusy(false);}}
 return <section className="launch-setting"><h2>TorBox</h2><p>Play cached TorBox releases with mpv. If no matching release is cached, Orbit will let you know.</p>{connected?<button disabled={busy} onClick={()=>void run('torbox-disconnect')}>Disconnect TorBox</button>:<form onSubmit={e=>{e.preventDefault();void run('torbox-connect');}}><label>TorBox API key <input type="password" autoComplete="off" required value={token} onChange={e=>setToken(e.target.value)}/></label><button disabled={busy}>Connect TorBox</button></form>}<p>Your key is stored in the desktop keyring. A VPN is still required for playback.</p><p role="status">{status}</p></section>;
}
