'use client';
import {useEffect,useState} from 'react';

export default function PasswordReset(){
 const [token,setToken]=useState(''),[password,setPassword]=useState(''),[confirmation,setConfirmation]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[complete,setComplete]=useState(false);
 useEffect(()=>{
  const value=new URLSearchParams(location.hash.slice(1)).get('reset');
  if(!value)return;
  setToken(value);
  history.replaceState(null,'',location.pathname+location.search);
 },[]);
 async function submit(){
  if(password!==confirmation){setError('The passwords do not match.');return;}
  setBusy(true);setError('');
  try{
   const response=await fetch('/api/password-reset',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,password})});
   if(!response.ok)throw Error(((await response.json()) as {error?:string}).error||'Password reset failed.');
   setPassword('');setConfirmation('');setComplete(true);setToken('done');
  }catch(e){setError(e instanceof Error?e.message:'Could not connect.');}
  finally{setBusy(false);}
 }
 if(!token)return null;
 return <div className="overlay password-reset-overlay"><section className="dialog account-dialog" role="dialog" aria-modal="true" aria-label="Reset password"><h2>{complete?'Password updated':'Choose a new password'}</h2>{complete?<><p className="muted">Sign in with your new password.</p><button className="button primary" onClick={()=>location.replace('/')}>Continue to Orbit</button></>:<form onSubmit={e=>{e.preventDefault();void submit();}}><label className="form-label">New password<input type="password" autoComplete="new-password" autoCapitalize="none" required minLength={12} maxLength={128} value={password} onChange={e=>setPassword(e.target.value)}/></label><label className="form-label">Confirm password<input type="password" autoComplete="new-password" required minLength={12} maxLength={128} value={confirmation} onChange={e=>setConfirmation(e.target.value)}/></label><p className="muted">Use 12–128 characters.</p><button className="button primary" disabled={busy} type="submit">{busy?'Saving…':'Save password'}</button><button className="button secondary" disabled={busy} type="button" onClick={()=>setToken('')}>Cancel</button></form>}{error&&<p role="alert">{error}</p>}</section></div>;
}
