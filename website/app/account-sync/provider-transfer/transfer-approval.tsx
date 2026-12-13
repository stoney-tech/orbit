'use client';

import {useEffect,useState,type FormEvent} from 'react';
import Account,{type AccountUser} from '../../account';
import '../../connect/connection.css';

export default function TransferApproval() {
  const [user,setUser] = useState<AccountUser|null>(null);
  const [code,setCode] = useState('');
  const [confirmed,setConfirmed] = useState(false);
  const [status,setStatus] = useState('');
  const [busy,setBusy] = useState(false);
  const [approved,setApproved] = useState(false);
  const validCode = /^[A-HJ-NP-Z2-9]{10}$/.test(code);

  useEffect(() => {
    const supplied = new URLSearchParams(window.location.hash.slice(1)).get('code') || '';
    setCode(supplied.toUpperCase().slice(0,10));
    if (window.location.hash) history.replaceState(null,'',window.location.pathname);
  },[]);

  async function approve(event: FormEvent) {
    event.preventDefault();
    if (!user || !validCode || !confirmed || busy || approved) return;
    setBusy(true);
    setStatus('');
    try {
      const response = await fetch('/api/account/provider-transfer',{
        method:'POST', cache:'no-store', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'approve',code,confirm:true}),
      });
      const result = await response.json() as {approved?:boolean;error?:string};
      if (!response.ok || !result.approved) {
        setStatus(result.error || 'Orbit could not approve this transfer.');
        return;
      }
      setApproved(true);
      setCode('');
      setStatus('Transfer approved. Return to Orbit Android to finish.');
    } catch {
      setStatus('Orbit could not reach the transfer service. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return <main className="orbit-theme connection-page">
    <header><a href="/app">Orbit</a><Account onChange={setUser}/></header>
    <h1>Transfer provider credentials</h1>
    {!user && <p>Sign in with the Orbit account where your provider keys are saved.</p>}
    {user && !approved && <section>
      <p>Copy this account’s saved TorBox, IMDb and TMDB keys to your Android device.</p>
      <form onSubmit={approve}>
        <label>Code shown in Orbit Android <input value={code} maxLength={10} autoComplete="off"
          autoCapitalize="characters" spellCheck={false} onChange={event => {
            setConfirmed(false);
            setCode(event.target.value.toUpperCase());
          }} required/></label>
        <label><input type="checkbox" checked={confirmed}
          onChange={event => setConfirmed(event.target.checked)}/> This is my device, and I approve copying these keys.</label>
        <button type="submit" disabled={!validCode || !confirmed || busy}>Approve transfer</button>
      </form>
    </section>}
    <p role="status">{status}</p>
  </main>;
}
