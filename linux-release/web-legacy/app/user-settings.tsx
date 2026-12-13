'use client';
import {useEffect,useState} from 'react';
type User={id:string;username:string;avatar:string|null;blocked:number;owner:number};
export default function UserSettings(){
 const [users,setUsers]=useState<User[]|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[resetLink,setResetLink]=useState<{id:string;url:string}|null>(null),[copied,setCopied]=useState(false);
 async function load(){const response=await fetch('/api/users',{cache:'no-store'});if(response.status===403){setUsers(null);setResetLink(null);return;}if(!response.ok)throw Error('Could not load users.');setUsers(((await response.json()) as {users:User[]}).users);}
 useEffect(()=>{void load().catch(()=>{});const changed=()=>void load().catch(()=>{});window.addEventListener('orbit-account-change',changed);return()=>window.removeEventListener('orbit-account-change',changed);},[]);
 async function change(user:User,action:string){
  if(action==='delete'&&!confirm('Delete '+user.username+' and their uploaded files and playlists permanently?'))return;
  setBusy(true);setError('');setResetLink(null);setCopied(false);
  try{
   const response=await fetch('/api/users',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:user.id,action})});
   if(!response.ok)throw Error(((await response.json().catch(()=>({}))) as {error?:string}).error||'Could not update this account.');
   if(action==='reset'){const data=await response.json() as {url:string};setResetLink({id:user.id,url:data.url});return;}
   await load();
   window.dispatchEvent(new Event('orbit-library-change'));
  }catch(e){setError(e instanceof Error?e.message:'Account change failed.');}
  finally{setBusy(false);}
 }
 if(!users)return null;
 return <details className="launch-setting user-settings"><summary>Users</summary><p>Blocking signs a user out and prevents sign-in. Public music remains available to visitors.</p>{users.map(user=><div className="managed-user" key={user.id}><div>{user.avatar&&<img src={user.avatar} alt=""/>}<strong>{user.username}</strong><small>{user.owner?'Owner':user.blocked?'Blocked':'Allowed'}</small></div>{!user.owner&&<div><button className="button secondary" disabled={busy} onClick={()=>void change(user,user.blocked?'allow':'block')}>{user.blocked?'Allow access':'Block access'}</button><button className="button secondary" disabled={busy||!!user.blocked} onClick={()=>void change(user,'reset')}>Create reset link</button><button className="button secondary" disabled={busy} onClick={()=>void change(user,'delete')}>Delete account</button></div>}{resetLink?.id===user.id&&<div className="reset-link"><p>Single-use link. Expires in 30 minutes. Creating a new link replaces this one.</p><label className="form-label">Password-reset link<input readOnly type="text" value={resetLink.url} onFocus={e=>e.target.select()}/></label><button className="button secondary" onClick={()=>{void navigator.clipboard.writeText(resetLink.url).then(()=>setCopied(true)).catch(()=>setError('Select and copy the link above.'));}}>{copied?'Copied':'Copy link'}</button></div>}</div>)}{error&&<p role="alert">{error}</p>}</details>;
}
