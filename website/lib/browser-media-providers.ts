import {BrowserProviderResponseError, providerRetryAt} from './browser-provider-response';
import {buildManualMediaRequest, normalizeManualMedia, parseManualMediaProvider, type ManualMediaProvider} from './manual-media-provider';
import {projectProviderXml} from './media-provider-xml';

const storageKey = 'orbit-browser-catalog-providers-v1';
const changeEvent = 'orbit-browser-catalog-change';
const healthEvent = 'orbit-browser-catalog-health';
const maxProfiles = 8;
const maxBytes = 1024 * 1024;

export type BrowserProviderHealth = {
 checkedAt:number;
 latencyMs:number;
 outcome:'connected'|'empty'|'failed';
 httpStatus?:number;
};

export const browserProviderCooldowns = new Map<string,number>();
const providerHealth = new Map<string,{profile:ManualMediaProvider;sequence:number;report:BrowserProviderHealth}>();
let requestSequence = 0;

export function browserProviderRetryAt(origin:string,now=Date.now()) {
 const until = browserProviderCooldowns.get(origin) ?? 0;
 return until > now ? until : undefined;
}

export function readBrowserProviderHealth(profile:ManualMediaProvider) {
 const saved = providerHealth.get(profile.id);
 if (saved && sameMapping(saved.profile,profile)) return saved.report;
}

export function observeBrowserProviderHealth(listener:()=>void) {
 window.addEventListener(healthEvent,listener);
 return () => window.removeEventListener(healthEvent,listener);
}

const notifyHealth = () => window.dispatchEvent(new Event(healthEvent));

function sameMapping(left:ManualMediaProvider,right:ManualMediaProvider) {
 const withoutSettings = (profile:ManualMediaProvider) => ({...profile,enabled:undefined,priority:undefined,refreshMinutes:undefined});
 return JSON.stringify(withoutSettings(left)) === JSON.stringify(withoutSettings(right));
}

function readSavedProviders(): ManualMediaProvider[] {
 try {
  const value: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
  if (!Array.isArray(value)) return [];
  const profiles = new Map<string,ManualMediaProvider>();
  for (const entry of value.slice(0,maxProfiles)) {
   try {
    const profile = parseManualMediaProvider(entry);
    if (profile.auth === 'none') profiles.set(profile.id,profile);
   } catch {
    // Older or malformed settings do not prevent other providers from working.
   }
  }
  return [...profiles.values()];
 } catch {
  return [];
 }
}

type SessionProvider = {profile:ManualMediaProvider;token:string;expiresAt?:number;timer?:ReturnType<typeof setTimeout>};
const sessionProviders = new Map<string,SessionProvider>();

function endProviderSession(id:string) {
 const session = sessionProviders.get(id);
 if (!session) return false;
 clearTimeout(session.timer);
 providerHealth.delete(id);
 return sessionProviders.delete(id);
}

export function readBrowserMediaProviders(): ManualMediaProvider[] {
 return [...readSavedProviders().filter(entry => !sessionProviders.has(entry.id)), ...Array.from(sessionProviders.values(), entry => entry.profile)];
}

export function storeBrowserMediaProvider(profile: ManualMediaProvider, approvedOrigin: string, bearerToken?: string, expiresAt?:number,
 initialReport?:BrowserProviderHealth) {
 const checked = parseManualMediaProvider(profile);
 if (checked.origin !== approvedOrigin) throw Error('Approve the exact provider origin first.');
 const saved = readSavedProviders();
 const durable = saved.find(entry => entry.id === checked.id);
 const session = sessionProviders.get(checked.id);
 const previous = session?.profile ?? durable;
 const report = previous && sameMapping(previous,checked) && (!session || session.token === bearerToken)
  ? providerHealth.get(checked.id)?.report : undefined;
 if (!durable && !session && saved.length + sessionProviders.size >= maxProfiles) {
  throw Error('Remove a provider before adding another.');
 }
 if (checked.auth === 'bearer') {
  if (durable && !session) throw Error('Remove the saved profile or give the session mapping a different ID.');
  if (!bearerToken) throw Error('Test the connection with a bearer token first.');
  const lifetime = expiresAt === undefined ? undefined : expiresAt - Date.now();
  if (lifetime !== undefined && (!Number.isFinite(lifetime) || lifetime <= 0 || lifetime > 86_400_000)) {
   throw Error('The OAuth token expiry is unsupported or has passed. Authorize it again.');
  }
  buildManualMediaRequest(checked,approvedOrigin,{bearerToken,query:checked.catalog === false ? 'validation' : undefined});
  endProviderSession(checked.id);
  const active:SessionProvider = {profile:checked,token:bearerToken,expiresAt};
  if (lifetime !== undefined) active.timer = setTimeout(() => {
   if (sessionProviders.get(checked.id) === active) {
    endProviderSession(checked.id);
    window.dispatchEvent(new Event(changeEvent));
   }
  },lifetime);
  sessionProviders.set(checked.id,active);
 } else {
  const next = saved.filter(entry => entry.id !== checked.id);
  localStorage.setItem(storageKey,JSON.stringify([...next,checked]));
  endProviderSession(checked.id);
 }
 providerHealth.delete(checked.id);
 const health = initialReport ?? report;
 if (health) providerHealth.set(checked.id,{profile:checked,sequence:++requestSequence,report:health});
 window.dispatchEvent(new Event(changeEvent));
}

export function setBrowserMediaProviderEnabled(profile: ManualMediaProvider, enabled: boolean) {
 const session = sessionProviders.get(profile.id);
 if (profile.auth === 'bearer' && session?.profile !== profile) throw Error('This provider session has ended.');
 storeBrowserMediaProvider({...profile,enabled},profile.origin,session?.token,session?.expiresAt);
}

export function removeBrowserMediaProvider(id: string) {
 if (!endProviderSession(id)) {
  localStorage.setItem(storageKey,JSON.stringify(readSavedProviders().filter(entry => entry.id !== id)));
 }
 providerHealth.delete(id);
 window.dispatchEvent(new Event(changeEvent));
}

/** Use only the transport and token approved together in the current tab. */
export async function fetchEnabledBrowserMediaProvider(
 profile: ManualMediaProvider,
 options: {query?:string;page?:number;signal?:AbortSignal},
) {
 const session = sessionProviders.get(profile.id);
 if (profile.auth === 'bearer') {
  if (!session || session.profile !== profile) throw Error('This provider session has ended.');
  if (session.expiresAt !== undefined && session.expiresAt <= Date.now()) {
   endProviderSession(profile.id);
   window.dispatchEvent(new Event(changeEvent));
   throw Error('The OAuth token expired. Authorize it again in Settings.');
  }
  return fetchBrowserMediaProvider(session.profile,session.profile.origin,{...options,bearerToken:session.token});
 }
 return fetchBrowserMediaProvider(profile,profile.origin,options);
}

export function observeBrowserMediaProviders(listener: () => void) {
 function onStorage(event: StorageEvent) {
  if (!event.key || event.key === storageKey) listener();
 }
 window.addEventListener(changeEvent,listener);
 window.addEventListener('storage',onStorage);
 return () => {
  window.removeEventListener(changeEvent,listener);
  window.removeEventListener('storage',onStorage);
 };
}

async function readBoundedProviderBody(response: Response) {
 if (!response.body) throw Error('The provider did not return a response body.');
 const length = Number(response.headers.get('Content-Length'));
 if (length > maxBytes) {
  await response.body.cancel();
  throw Error('The provider response exceeds 1 MB.');
 }
 const reader = response.body.getReader();
 const decoder = new TextDecoder('utf-8',{fatal:true});
 let bytes = 0;
 let text = '';
 try {
  while (true) {
   const {done,value} = await reader.read();
   if (done) break;
   bytes += value.byteLength;
   if (bytes > maxBytes) {
    await reader.cancel();
    throw Error('The provider response exceeds 1 MB.');
   }
   text += decoder.decode(value,{stream:true});
  }
  return text + decoder.decode();
 } catch (error) {
  await reader.cancel().catch(() => {});
  throw error;
 } finally {
  reader.releaseLock();
 }
}

/** Browser only. Providers must opt into CORS for Orbit's origin. */
export async function fetchBrowserMediaProvider(
 profile: ManualMediaProvider,
 approvedOrigin: string,
 options: {query?:string; page?:number; bearerToken?:string; signal?:AbortSignal;connectionTest?:boolean} = {},
) {
 if (typeof window === 'undefined') throw Error('Provider requests run in the browser.');
 if (profile.origin === window.location.origin) throw Error('Use an external provider origin.');
 const request = buildManualMediaRequest(profile,approvedOrigin,{...options,page:profile.pageParameter ? options.page ?? 1 : undefined});
 options.signal?.throwIfAborted();
 const retryAt = browserProviderRetryAt(profile.origin);
 if (retryAt !== undefined) throw new BrowserProviderResponseError('Wait for the provider to accept new requests.',429,retryAt);
 const timeout = AbortSignal.timeout(8000);
 const signal = options.signal ? AbortSignal.any([timeout,options.signal]) : timeout;
 const start = performance.now();
 const sequence = ++requestSequence;
 const session = sessionProviders.get(profile.id);
 const observe = (observation:BrowserProviderHealth) => {
  if (options.signal?.aborted) return;
  if (session !== sessionProviders.get(profile.id) || (session && session.token !== options.bearerToken)) return;
  const current = session?.profile ?? readSavedProviders().find(entry => entry.id === profile.id);
  const previous = providerHealth.get(profile.id);
  if (!current || (!options.connectionTest && current.enabled === false) || !sameMapping(current,profile) ||
     (previous && previous.sequence > sequence)) return;
  providerHealth.set(profile.id,{profile:current,sequence,report:observation});
  notifyHealth();
 };
 const report = (outcome:BrowserProviderHealth['outcome'],httpStatus?:number):BrowserProviderHealth => {
  const observation = {outcome,httpStatus,checkedAt:Date.now(),latencyMs:Math.round(performance.now()-start)};
  observe(observation);
  return observation;
 };
 try {
  const result = await requestCatalogue(profile,request,signal,timeout);
  const health = report(result.items.length ? 'connected' : 'empty');
  return {...result,health};
 } catch (error) {
  if (error instanceof BrowserProviderResponseError) {
   if (error.retryAt !== undefined) {
    const existing = browserProviderRetryAt(profile.origin) ?? 0;
    browserProviderCooldowns.set(profile.origin,Math.max(existing,error.retryAt));
    notifyHealth();
   }
   report('failed',error.status);
  } else report('failed');
  throw error;
 }
}

async function requestCatalogue(profile:ManualMediaProvider,request:Request,signal:AbortSignal,timeout:AbortSignal) {
 let response: Response;
 try {
  response = await fetch(request,{signal,mode:'cors'});
 } catch {
  throw Error(timeout.aborted ? 'The provider timed out.' : 'The provider could not be reached. Check HTTPS and CORS.');
 }
 if (!response.ok) {
  await response.body?.cancel().catch(() => {});
  const retryAfter = response.headers.get('Retry-After');
  if (response.status === 429 || (response.status === 503 && retryAfter)) {
   throw new BrowserProviderResponseError(response.status === 429 ? 'The provider rate limit was reached.' : 'The provider is temporarily unavailable.',
    response.status,providerRetryAt(retryAfter));
  }
  if (response.status === 401 || response.status === 403) throw new BrowserProviderResponseError('The provider refused access.',response.status);
  throw new BrowserProviderResponseError('The provider returned HTTP ' + response.status + '.',response.status);
 }
 const contentType = response.headers.get('Content-Type') ?? '';
 const xml = profile.format === 'xml';
 const expected = xml ? /^(?:application\/(?:xml|[^;\s]+\+xml)|text\/xml)(?:\s*;|$)/i :
  /^application\/(?:json|[^;\s]+\+json)(?:\s*;|$)/i;
 if (!expected.test(contentType)) {
  await response.body?.cancel();
  throw Error(xml ? 'The provider must return XML.' : 'The provider must return JSON.');
 }
 const source = await readBoundedProviderBody(response);
 let payload:unknown;
 if (xml) payload = projectProviderXml(source,profile.resultsPath);
 else {
  try {payload = JSON.parse(source);}
  catch {throw Error('The provider returned malformed JSON.');}
 }
 if (profile.graphql && (payload === null || typeof payload !== 'object' || !('data' in payload) ||
     ('errors' in payload && (!Array.isArray(payload.errors) || payload.errors.length > 0)))) {
  throw Error('The GraphQL service could not complete the catalogue query. Review the documented fields and variables.');
 }
 return normalizeManualMedia(profile,payload);
}
