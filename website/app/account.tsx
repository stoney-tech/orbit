'use client';
import {useEffect,useRef,useState} from 'react';
import {Download,Eye,EyeOff,Film,History,LogOut,Palette,RefreshCw,Settings,Upload,UserRound,X} from 'lucide-react';
import {createPortal} from 'react-dom';
import ActionMenu from './action-menu';
import BrowserSessionLink from './settings/browser-session-link';
import './account-menu.css';
export type AccountUser={id:string;username:string;avatar:string|null;canDownload?:boolean};
type AccountProps={onChange?:(user:AccountUser|null)=>void;onSettings?:()=>void;onUpload?:()=>void;
 onHistory?:()=>void;onDownloads?:()=>void;onVideoLibrary?:()=>void;manage?:boolean;compact?:boolean};
function ProfileAvatar({user}:{user:AccountUser|null}) {
 return <span className="orbit-profile-avatar" aria-hidden="true">{user?.avatar ? <img src={user.avatar} alt=""/> :
  user ? user.username.slice(0,1).toUpperCase() : <UserRound size={18}/>}</span>;
}
export default function Account({onChange,onSettings,onUpload,onHistory,onDownloads,onVideoLibrary,manage=false,compact=false}:AccountProps){
 const menuAnchor=useRef<HTMLButtonElement>(null);
 const [popover,setPopover]=useState(false),[mode,setMode]=useState(''),[newPassword,setNewPassword]=useState('');
 const [user,setUser]=useState<AccountUser|null>(null),[open,setOpen]=useState(false),[register,setRegister]=useState(false),[username,setUsername]=useState(''),[password,setPassword]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');const [showPassword,setShowPassword]=useState(false),[confirmation,setConfirmation]=useState('');const photo=useRef<HTMLInputElement>(null);const invite=useRef('');
 function changed(next:AccountUser|null){setUser(next);onChange?.(next);window.dispatchEvent(new CustomEvent('orbit-account-change',{detail:next}));}
 useEffect(()=>{const setup=new URLSearchParams(location.hash.slice(1)).get('setup');if(setup){invite.current=setup;setUsername('Stoney');setRegister(true);setOpen(true);setTimeout(()=>window.dispatchEvent(new Event('orbit-show-account')),0);}fetch('/api/account',{cache:'no-store'}).then(r=>r.json() as Promise<{user:AccountUser|null}>).then(data=>{setUser(data.user);onChange?.(data.user);}).catch(()=>{});const listener=(event:Event)=>setUser((event as CustomEvent).detail);window.addEventListener('orbit-account-change',listener);return()=>window.removeEventListener('orbit-account-change',listener);},[]);
 async function submit(action:string){if(action!=='logout'){if(!/^[A-Za-z0-9_]{3,24}$/.test(username.trim())){setError('Use a username of 3–24 letters, numbers or underscores.');return;}if(password.length<12||password.length>128){setError('Your password needs 12–128 characters. You have entered '+password.length+'.');return;}if(action==='register'&&password!==confirmation){setError('The two passwords do not match.');return;}}setBusy(true);setError('');try{const response=await fetch('/api/account',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,username,password,invite:invite.current||undefined})});const data=await response.json() as {user:AccountUser|null;error?:string};if(!response.ok)throw Error(data.error||'Account request failed.');changed(data.user);setPassword('');setConfirmation('');if(action==='register'&&invite.current){invite.current='';history.replaceState(null,'',location.pathname+location.search);}setOpen(false);}catch(e){setError(e instanceof Error?e.message:'Could not connect.');}finally{setBusy(false);}}
 async function manageAccount(action:string){
  if(action==='delete'&&!confirm('Delete your account, uploaded files and playlists permanently?'))return;
  setBusy(true);setError('');
  try{
   const response=await fetch('/api/account',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,password,newPassword})});
   if(!response.ok)throw Error(((await response.json()) as {error?:string}).error||'Account request failed.');
   changed(null);setPassword('');setNewPassword('');setMode('');setOpen(false);
  }catch(e){setError(e instanceof Error?e.message:'Account request failed.');}
  finally{setBusy(false);}
 }
 async function uploadPhoto(file:File){setBusy(true);setError('');try{if(!user||!file.type.startsWith('image/')||file.size>15*1024*1024)throw Error('Choose an image smaller than 15 MB.');const url=URL.createObjectURL(file);let blob:Blob|null;try{const image=new Image();image.src=url;await image.decode();const canvas=document.createElement('canvas');canvas.width=canvas.height=256;const side=Math.min(image.width,image.height);canvas.getContext('2d')!.drawImage(image,(image.width-side)/2,(image.height-side)/2,side,side,0,0,256,256);blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.85));}finally{URL.revokeObjectURL(url);}if(!blob)throw Error('Could not read this image.');const response=await fetch('/api/profile/'+user.id,{method:'PUT',headers:{'Content-Type':'image/jpeg'},body:blob});if(!response.ok)throw Error('Photo upload failed.');changed({...user,avatar:(await response.json() as {avatar:string}).avatar});}catch(e){setError(e instanceof Error?e.message:'Photo upload failed.');}finally{setBusy(false);}}
 function run(action:()=>void) {setPopover(false);action();}
 return <>
  <div className="orbit-popover-anchor">
   <button type="button" ref={menuAnchor} aria-label={user?.username ?? 'Sign in'} aria-expanded={popover || open}
    className={`account-button button secondary${compact ? ' account-button--compact' : ''}`}
    onClick={()=>user&&!manage?setPopover(v=>!v):setOpen(true)}>
    <ProfileAvatar user={user}/><span className="account-button-label">{user?.username ?? 'Sign in'}</span>
   </button>
   {popover&&user&&<ActionMenu anchor={menuAnchor.current} onClose={()=>setPopover(false)}>
    <div className="orbit-profile-head">
     <ProfileAvatar user={user}/><div><strong>{user.username}</strong><small>Orbit account</small></div>
    </div>
    <div className="orbit-profile-actions">
     {onHistory&&<button type="button" onClick={()=>run(onHistory)}><History size={19} aria-hidden="true"/>Watch history</button>}
     {onVideoLibrary&&<button type="button" aria-haspopup="dialog" onClick={()=>run(onVideoLibrary)}><Film size={19} aria-hidden="true"/>Video library</button>}
     {onDownloads ? <button type="button" onClick={()=>run(onDownloads)}><Download size={19} aria-hidden="true"/>Downloads</button> :
      <BrowserSessionLink href="/stream?view=downloads" onClick={()=>setPopover(false)}><Download size={19} aria-hidden="true"/>Downloads</BrowserSessionLink>}
     <BrowserSessionLink href="/settings#appearance" onClick={()=>setPopover(false)}><Palette size={19} aria-hidden="true"/>Appearance</BrowserSessionLink>
     {onSettings ? <button type="button" onClick={()=>run(onSettings)}><Settings size={19} aria-hidden="true"/>Settings</button> :
      <BrowserSessionLink href="/settings" onClick={()=>setPopover(false)}><Settings size={19} aria-hidden="true"/>Settings</BrowserSessionLink>}
     {onUpload&&<button type="button" onClick={()=>run(onUpload)}><Upload size={19} aria-hidden="true"/>Upload music</button>}
    </div>
    <div className="orbit-profile-actions orbit-profile-account-actions">
     <button type="button" onClick={()=>run(()=>setOpen(true))}><UserRound size={19} aria-hidden="true"/>Manage account</button>
     <BrowserSessionLink href="/account-sync" onClick={()=>setPopover(false)}><RefreshCw size={19} aria-hidden="true"/>Account sync</BrowserSessionLink>
     <button type="button" disabled={busy} onClick={()=>run(()=>{void submit('logout');})}><LogOut size={19} aria-hidden="true"/>Log out</button>
    </div>
   </ActionMenu>}
  </div>
  {open&&createPortal(<div className="overlay"><section className="dialog account-dialog" role="dialog" aria-modal="true" aria-label="Orbit account"><div className="dialog-heading"><h2>{user?'Your account':register?'Create your account':'Welcome back'}</h2><button className="icon-button" aria-label="Close account" onClick={()=>{setOpen(false);setPassword('');setNewPassword('');setMode('');setError('');}}><X/></button></div>{user?<><p className="muted">Signed in as {user.username}.</p><input ref={photo} type="file" hidden accept="image/*" onChange={e=>{const file=e.target.files?.[0];if(file)void uploadPhoto(file);e.target.value='';}}/><button className="button secondary" disabled={busy} onClick={()=>photo.current?.click()}>Change profile photo</button><a className="button secondary" href="/api/account/export">Download all cloud files</a><button className="button secondary" onClick={()=>setMode('password')}>Change password</button><button className="button secondary" onClick={()=>setMode('delete')}>Delete account</button>{mode&&<form onSubmit={e=>{e.preventDefault();void manageAccount(mode);}}><label className="form-label">Current password<input type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)}/></label>{mode==='password'&&<label className="form-label">New password<input type="password" autoComplete="new-password" minLength={12} maxLength={128} required value={newPassword} onChange={e=>setNewPassword(e.target.value)}/></label>}<button type="submit" className="button primary" disabled={busy}>{mode==='delete'?'Confirm account deletion':'Save password and sign out'}</button></form>}</>:<form noValidate onSubmit={e=>{e.preventDefault();void submit(register?'register':'login');}}><label className="form-label">Username<input autoComplete="username" required minLength={3} maxLength={24} pattern="[A-Za-z0-9_]+" value={username} onChange={e=>setUsername(e.target.value)}/></label><label className="form-label">Password · 12–128 characters<input type={showPassword?'text':'password'} autoComplete={register?'new-password':'current-password'} required minLength={12} maxLength={128} value={password} aria-describedby="orbit-password-length" autoCapitalize="none" spellCheck={false} onChange={e=>{setPassword(e.target.value);setError('');}}/><span id="orbit-password-length" aria-live="polite">{password.length} characters entered{password.length<12?` · ${12-password.length} more needed`:' · Minimum met'}</span></label><button type="button" className="button secondary" aria-pressed={showPassword} onClick={()=>setShowPassword(v=>!v)}>{showPassword?<EyeOff size={16}/>:<Eye size={16}/>} {showPassword?'Hide password':'Show password'}</button>{register&&<label className="form-label">Confirm password<input type={showPassword?'text':'password'} autoComplete="new-password" value={confirmation} onChange={e=>{setConfirmation(e.target.value);setError('');}}/></label>}{register&&<p className="muted">Use at least 12 characters for your password.</p>}<button className="button primary" disabled={busy} type="submit">{busy?'Connecting…':register?'Create account':'Sign in'}</button><button className="button secondary" type="button" disabled={busy} onClick={()=>{setRegister(v=>!v);setError('');}}>{register?'I have an account':'Create account'}</button></form>}{!user&&(onSettings?<button type="button" className="button secondary" onClick={()=>{setOpen(false);onSettings();}}>Settings</button>:<BrowserSessionLink href="/settings" className="button secondary" onClick={()=>setOpen(false)}>Settings</BrowserSessionLink>)}{!user&&<p className="muted">Save your password somewhere safe. If you forget it, ask the Orbit owner for a password-reset link.</p>}{error&&<p className="media-error" role="alert">{error}</p>}</section></div>,document.querySelector('.orbit-theme')||document.body)}</>;
}
