'use client';

import {useEffect,useRef,useState,type FormEvent} from 'react';
import {authorizeBrowserProvider,type DeviceAccess,type DeviceAuthorization} from '../../lib/browser-provider-oauth';

export default function ProviderDeviceAuthorization({providerOrigin,requiresQuery,acceptsQuery,locked,onAuthorized}:{
 providerOrigin:string;
 requiresQuery:boolean;
 acceptsQuery:boolean;
 locked:boolean;
 onAuthorized:(access:DeviceAccess,query:string|undefined,signal:AbortSignal)=>Promise<void>;
}) {
 const [approved,setApproved] = useState(false);
 const [active,setActive] = useState(false);
 const [authorization,setAuthorization] = useState<DeviceAuthorization>();
 const [message,setMessage] = useState('');
 const pending = useRef<AbortController>(null);

 useEffect(() => () => {pending.current?.abort();},[]);

 async function begin(event:FormEvent<HTMLFormElement>) {
  event.preventDefault();
  if (!approved || locked || pending.current) return;
  const data = new FormData(event.currentTarget);
  const field = (name:string) => String(data.get(name) ?? '').trim();
  const origin = field('issuer');
  const verification = field('verification');
  const query = field('oauth-query') || undefined;
  const controller = new AbortController();
  const {signal} = controller;
  pending.current = controller;
  setActive(true);
  setAuthorization(undefined);
  setMessage('Requesting a verification code…');
  try {
   const access = await authorizeBrowserProvider({
    origin,verificationOrigin:verification || undefined,devicePath:field('device'),
    tokenPath:field('token'),clientId:field('client'),scope:field('scope') || undefined,
   },{issuer:origin,verification:verification || undefined},signal,device => {
    setAuthorization(device);
    setMessage('Waiting for approval at the OAuth provider.');
   });
   if (!signal.aborted) {
    setAuthorization(undefined);
    setMessage('Authorization approved. Testing the catalogue mapping…');
    await onAuthorized(access,query,signal);
    if (!signal.aborted) setMessage('Device authorization finished. Review the catalogue test result above.');
   }
  } catch (error) {
   if (!signal.aborted) setMessage(error instanceof Error ? error.message : 'Device authorization could not complete.');
  } finally {
   if (pending.current === controller) {
    pending.current = null;
    setActive(false);
    setAuthorization(undefined);
   }
  }
 }

 function cancel() {
  pending.current?.abort();
  pending.current = null;
  setActive(false);
  setAuthorization(undefined);
  setMessage('Device authorization stopped.');
 }

 return <details className="orbit-provider-oauth">
  <summary>Use OAuth device authorization</summary>
  <p>Use the provider’s documented device grant endpoints and a public client ID. Complete sign-in at the provider using its verification code.</p>
  <form onSubmit={begin}>
   <fieldset disabled={active || locked} onChange={() => setApproved(false)}>
    <label>OAuth issuer origin <input name="issuer" type="url" defaultValue={providerOrigin} maxLength={260} required/></label>
    <label>Device authorization path <input name="device" placeholder="/oauth/device" maxLength={500} required/></label>
    <label>Token path <input name="token" placeholder="/oauth/token" maxLength={500} required/></label>
    <label>Verification origin if different <input name="verification" type="url" placeholder="https://login.provider.com" maxLength={260}/></label>
    <label>Public client ID <input name="client" maxLength={256} required autoComplete="off"/></label>
    <label>OAuth scopes <input name="scope" placeholder="catalog.read" maxLength={400}/></label>
    {acceptsQuery && <label>OAuth sample search <input name="oauth-query" type="search" maxLength={160} required={requiresQuery}/></label>}
   </fieldset>
   <label><input type="checkbox" checked={approved} disabled={active || locked} onChange={event => setApproved(event.target.checked)}/>
    Approve the issuer endpoints and verification origin entered above for this tab</label>
   <div className="web-catalog-provider-actions">
    <button type="submit" disabled={!approved || active || locked}>Get verification code</button>
    {active && <button type="button" onClick={cancel}>Cancel authorization</button>}
   </div>
  </form>
  {authorization && <div className="orbit-oauth-challenge">
   <p>Verification code <strong>{authorization.code}</strong></p>
   <p><a href={authorization.url} target="_blank" rel="noopener noreferrer">Verify at {new URL(authorization.url).hostname} (opens in a new tab)</a></p>
   <p>Code expires at {new Date(authorization.expiresAt).toLocaleTimeString()}</p>
  </div>}
  <p role="status">{message}</p>
 </details>;
}
