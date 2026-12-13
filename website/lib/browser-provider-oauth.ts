/** Public-client subset of the RFC 8628 device authorization grant. */
const maxJsonBytes = 16_384;
const maxSessionSeconds = 1800;
const maxTokenSeconds = 86400;
const requestTimeout = 8000;
const grant = 'urn:ietf:params:oauth:grant-type:device_code';

export type DeviceGrantSettings = {
 origin:string;
 devicePath:string;
 tokenPath:string;
 verificationOrigin?:string;
 clientId:string;
 scope?:string;
};
export type DeviceAuthorization = {url:string;code:string;expiresAt:number};
export type DeviceAccess = {token:string;expiresAt?:number};
type PollClock = {
 fetch:typeof fetch;
 now:()=>number;
 sleep:(milliseconds:number,signal:AbortSignal)=>Promise<void>;
};

function externalOrigin(value:string) {
 const url = /^https:\/\/[a-z0-9.-]{3,253}$/.test(value) ? URL.parse(value) : null;
 if (!url || value !== url.origin || !/^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/i.test(url.hostname) ||
     /\.(?:localhost|local|internal|test|invalid|example|onion|lan|home|arpa)$/i.test(url.hostname)) {
  throw Error('Use a public HTTPS origin without a path, query, credentials, or port.');
 }
 return url.origin;
}

function endpoint(path:string,origin:string) {
 if (path.length > 500 || !/^\/(?:[A-Za-z0-9_~.-]+\/)*[A-Za-z0-9_~.-]+\/?$/.test(path) ||
     path.split('/').some(part => part === '.' || part === '..')) {
  throw Error('Use a documented relative OAuth endpoint path.');
 }
 return new URL(path,origin).href;
}

function checkSettings(settings:DeviceGrantSettings,approvedOrigin:string) {
 const origin = externalOrigin(settings.origin);
 if (origin !== approvedOrigin) throw Error('Approve the OAuth issuer and endpoints first.');
 if (typeof window !== 'undefined' && window.location.origin === origin) throw Error('Use an external OAuth issuer.');
 const verificationOrigin = settings.verificationOrigin ? externalOrigin(settings.verificationOrigin) : origin;
 const client = settings.clientId.trim();
 if (!/^[A-Za-z0-9._~-]{1,256}$/.test(client)) throw Error('Enter a valid public OAuth client ID.');
 const scope = settings.scope?.trim();
 if (scope && (scope.length > 400 || !/^[\x21\x23-\x5b\x5d-\x7e]+(?: [\x21\x23-\x5b\x5d-\x7e]+)*$/.test(scope))) {
  throw Error('Enter documented OAuth scopes separated by spaces.');
 }
 return {device:endpoint(settings.devicePath,origin),token:endpoint(settings.tokenPath,origin),verificationOrigin,client,scope};
}

function waiting(milliseconds:number,signal:AbortSignal) {
 return new Promise<void>((resolve,reject) => {
  signal.throwIfAborted();
  function abort() {clearTimeout(timer);reject(signal.reason);}
  const timer = setTimeout(() => {
   signal.removeEventListener('abort',abort);
   resolve();
  },milliseconds);
  signal.addEventListener('abort',abort,{once:true});
 });
}

class DeviceTimeout extends Error {}

async function oauthRequest(
 url:string,params:URLSearchParams,millisecondsLeft:number,cancellation:AbortSignal,fetcher:typeof fetch,
) {
 cancellation.throwIfAborted();
 const timeout = AbortSignal.timeout(Math.max(1,Math.min(millisecondsLeft,requestTimeout)));
 const signal = AbortSignal.any([timeout,cancellation]);
 let response:Response;
 try {
  response = await fetcher(url,{method:'POST',body:params,mode:'cors',credentials:'omit',redirect:'error',
   cache:'no-store',headers:{Accept:'application/json'},referrerPolicy:'no-referrer',signal});
 } catch {
  cancellation.throwIfAborted();
  if (timeout.aborted) throw new DeviceTimeout('The OAuth provider did not respond in time.');
  throw Error('Could not connect to the OAuth issuer. Check HTTPS and browser CORS support.');
 }
 try {
  if (response.status === 429) {
   const value = response.headers.get('Retry-After');
   const seconds = value && /^\d{1,5}$/.test(value) ? Number(value) : 0;
   await response.body?.cancel().catch(() => {});
   return {ok:false,body:{error:'slow_down'} as Record<string,unknown>,retryAfter:seconds};
  }
  if (!/^application\/(?:json|[^;\s]+\+json)(?:\s*;|$)/i.test(response.headers.get('Content-Type') ?? '') ||
      !response.body || Number(response.headers.get('Content-Length')) > maxJsonBytes) {
   await response.body?.cancel().catch(() => {});
   throw Error('The OAuth issuer returned an invalid or oversized response.');
  }
  const reader = response.body.getReader();
  let text = '';
  let size = 0;
  const decoder = new TextDecoder('utf-8',{fatal:true});
  try {
   for (;;) {
    const next = await reader.read();
    if (next.done) break;
    size += next.value.byteLength;
    if (size > maxJsonBytes) throw Error();
    text += decoder.decode(next.value,{stream:true});
   }
   const parsed:unknown = JSON.parse(text+decoder.decode());
   if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error();
   return {ok:response.ok,body:parsed as Record<string,unknown>,retryAfter:0};
  } catch {
   await reader.cancel().catch(() => {});
   cancellation.throwIfAborted();
   if (timeout.aborted) throw new DeviceTimeout('The OAuth provider did not respond in time.');
   throw Error('The OAuth issuer returned an invalid or oversized response.');
  } finally {
   reader.releaseLock();
  }
 } finally {
  cancellation.throwIfAborted();
 }
}

function positiveSeconds(value:unknown) {
 return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

export async function authorizeBrowserProvider(
 settings:DeviceGrantSettings,
 approvals:{issuer:string;verification?:string},
 signal:AbortSignal,
 onAuthorization:(authorization:DeviceAuthorization)=>void,
 clock:PollClock = {fetch:globalThis.fetch,now:Date.now,sleep:waiting},
):Promise<DeviceAccess> {
 const config = checkSettings(settings,approvals.issuer);
 if (config.verificationOrigin !== (approvals.verification ?? approvals.issuer)) {
  throw Error('Approve the exact verification origin first.');
 }
 const start = new URLSearchParams({client_id:config.client});
 if (config.scope) start.set('scope',config.scope);
 const authorization = await oauthRequest(config.device,start,requestTimeout,signal,clock.fetch);
 if (!authorization.ok) throw Error('The issuer refused the device authorization request. Check your client configuration.');
 const {device_code,user_code,verification_uri,expires_in,interval} = authorization.body;
 const url = typeof verification_uri === 'string' && verification_uri.length <= 2048 ? URL.parse(verification_uri) : null;
 const lifetime = positiveSeconds(expires_in);
 const delay = interval === undefined ? 5 : positiveSeconds(interval);
 if (!url || url.origin !== config.verificationOrigin || url.username || url.password || url.hash ||
     typeof device_code !== 'string' || !/^[\x21-\x7e]{1,4096}$/.test(device_code) ||
     typeof user_code !== 'string' || !/^[A-Za-z0-9][ A-Za-z0-9-]{2,63}$/.test(user_code) ||
     !lifetime || !delay) throw Error('The issuer returned an invalid device code or verification URL.');
 const expiresAt = clock.now() + Math.min(lifetime,maxSessionSeconds)*1000;
 let pollingSeconds = delay;
 signal.throwIfAborted();
 onAuthorization({url:url.href,code:user_code,expiresAt});
 const poll = new URLSearchParams({grant_type:grant,device_code,client_id:config.client});
 while (clock.now() < expiresAt) {
  await clock.sleep(Math.min(expiresAt-clock.now(),pollingSeconds*1000),signal);
  signal.throwIfAborted();
  if (clock.now() >= expiresAt) break;
  let result;
  try {result = await oauthRequest(config.token,poll,expiresAt-clock.now(),signal,clock.fetch);}
  catch (error) {
   if (!(error instanceof DeviceTimeout)) throw error;
   pollingSeconds *= 2;
   continue;
  }
  if (clock.now() >= expiresAt) break;
  if (result.ok && !('error' in result.body)) {
   const {access_token,token_type,expires_in:seconds} = result.body;
   if (typeof access_token !== 'string' || !/^[A-Za-z0-9._~+/=-]{8,4096}$/.test(access_token) ||
       typeof token_type !== 'string' || token_type.toLowerCase() !== 'bearer') {
    throw Error('The issuer did not supply a supported bearer token.');
   }
   const expires = positiveSeconds(seconds);
   if (seconds !== undefined && !expires) throw Error('The bearer token expiry was invalid.');
   return {token:access_token,expiresAt:expires ? clock.now() + Math.min(expires,maxTokenSeconds)*1000 : undefined};
  }
  if (result.body.error === 'authorization_pending') continue;
  if (result.body.error === 'slow_down') {
   pollingSeconds = Math.max(pollingSeconds+5,result.retryAfter);
   continue;
  }
  if (result.body.error === 'access_denied') throw Error('Authorization was declined at the provider.');
  if (result.body.error === 'expired_token') break;
  throw Error('The issuer could not complete device authorization.');
 }
 throw Error('The authorization code expired. Request a new code to try again.');
}
