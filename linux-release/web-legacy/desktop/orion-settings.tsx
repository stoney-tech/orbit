import {useEffect,useState} from 'react';
import {native} from './bridge';
type OrionStatus={connected:boolean;hasUserKey:boolean;hasAppKey:boolean;hasToken:boolean};
export default function OrionSettings(){
 const [info,setInfo]=useState<OrionStatus|null>(null),[appKey,setAppKey]=useState(''),[userKey,setUserKey]=useState(''),[token,setToken]=useState(''),[status,setStatus]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{void native().entertainment('orion-status').then(setInfo).catch(e=>setStatus(e.message));},[]);
 async function connect(event:React.FormEvent){event.preventDefault();setBusy(true);setStatus('');try{const v=await native().entertainment('orion-connect',{appKey:appKey.trim(),userKey:userKey.trim(),token:token.trim()});setInfo(v);setAppKey('');setUserKey('');setToken('');setStatus(v.connected?'Orion connected.':'Credential saved; add the remaining key.');}catch(e){setStatus((e as Error).message.replace(/^Error invoking remote method '[^']+': Error:\s*/,''));}finally{setBusy(false);}}
 async function disconnect(){setBusy(true);try{setInfo(await native().entertainment('orion-disconnect'));setStatus('Orion disconnected.');}catch(e){setStatus((e as Error).message);}finally{setBusy(false);}}
 return <section className="launch-setting"><h2>Orion</h2><p>Choose Orion as the primary search provider in Settings → Providers. Orion searches use your account’s daily link allowance.</p>{info?.connected?<><p>Connected</p><button disabled={busy} onClick={()=>void disconnect()}>Disconnect Orion</button></>:<form onSubmit={connect}>
 <label>Orion app key <input type="password" autoComplete="off" value={appKey} onChange={e=>setAppKey(e.target.value)} placeholder={info?.hasAppKey?'Saved':'App key for Orbit'}/></label>
 <label>Orion user key <input type="password" autoComplete="off" value={userKey} onChange={e=>setUserKey(e.target.value)} placeholder={info?.hasUserKey?'Saved':'Your Orion user key'}/></label>
 <label>Or use an Orion authorization token <input type="password" autoComplete="off" value={token} onChange={e=>setToken(e.target.value)}/></label>
 <button disabled={busy||(!appKey&&!userKey&&!token)}>Save Orion credentials</button></form>}<p>Credentials stay in your desktop keyring.</p><p role="status">{status}</p></section>;
}
