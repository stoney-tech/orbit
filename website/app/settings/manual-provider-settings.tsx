'use client';

import BrowserSessionLink from './browser-session-link';
import ProviderDeviceAuthorization from './provider-device-authorization';
import type {DeviceAccess} from '../../lib/browser-provider-oauth';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {ArrowRight,Check,ChevronDown,Code,Layers,Plus,TriangleAlert,X} from 'lucide-react';
import {
 browserProviderRetryAt,fetchBrowserMediaProvider,observeBrowserMediaProviders,observeBrowserProviderHealth,readBrowserMediaProviders,
 readBrowserProviderHealth,removeBrowserMediaProvider,setBrowserMediaProviderEnabled,storeBrowserMediaProvider,type BrowserProviderHealth,
} from '../../lib/browser-media-providers';
import {discoverManualMediaProviders,fetchPublicMediaSpecification,MAX_MEDIA_SPECIFICATION_BYTES,parsePublicSpecificationUrl} from '../../lib/media-provider-discovery';
import {parseManualMediaProvider,type ManualMediaProvider,type ProviderMedia} from '../../lib/manual-media-provider';
import './manual-provider-settings.css';

const example = {
 version:1,id:'my-provider',name:'My catalog',origin:'https://api.provider.example',path:'/v1/catalog',
 resultsPath:'results',queryParameter:'q',auth:'none',fields:{id:'id',title:'title',type:'type',description:'description'},
};

function providerCapabilities(profile:ManualMediaProvider) {
 return [profile.graphql ? 'GraphQL' : profile.format === 'xml' ? 'REST XML' : 'REST JSON',
  profile.mediaType === 'tv' ? 'Series' : profile.mediaType === 'movie' ? 'Movies' : 'Mapped media types',
  profile.catalog !== false && 'Catalogue',profile.queryParameter && 'Search',profile.pageParameter && 'Pagination',
  profile.fields.poster && 'Poster mapping',profile.fields.imdbId && 'IMDb ID mapping',
  profile.fields.playback && 'Direct playback mapping'].filter((item):item is string=>typeof item==='string'&&!!item);
}

function ProviderRetry({until}:{until:number}) {
 const date = new Date(until);
 return Number.isFinite(date.getTime()) ? <span>Retry after <time dateTime={date.toISOString()}>{date.toLocaleString()}</time></span> :
  <span>Provider set an extended retry delay.</span>;
}

function ProviderHealth({profile}:{profile:ManualMediaProvider}) {
 const report = readBrowserProviderHealth(profile);
 const until = browserProviderRetryAt(profile.origin);
 const outcome = report?.outcome === 'connected' ? 'Connected' : report?.outcome === 'empty' ? 'Connected, no titles returned' :
  report?.httpStatus ? `Request failed (HTTP ${report.httpStatus})` : 'Request failed';
 const checked = report && new Date(report.checkedAt);
 return <div className="orbit-provider-summary">
  <div className="orbit-provider-card-title">
   <strong>{profile.name}</strong>
   <span data-paused={profile.enabled === false} className="orbit-provider-state">{profile.enabled === false ? 'Paused' : 'Enabled'}</span>
  </div>
  <p className="orbit-provider-origin">{profile.origin}{profile.auth === 'bearer' ? ' · This tab only' : ''}</p>
  <ul className="orbit-provider-capabilities" aria-label="Capabilities">
   {providerCapabilities(profile).map(item=><li key={item}>{item}</li>)}<li>Priority {profile.priority ?? 100}</li>
  </ul>
  <div className="orbit-provider-observation" data-warning={Boolean(until || report?.outcome === 'failed')}>
   {report && checked ? <p>
    {report.outcome === 'failed' ? <TriangleAlert size={16} aria-hidden="true"/> : <Check size={16} aria-hidden="true"/>}
    <span>{outcome} · {report.latencyMs} ms · <time dateTime={checked.toISOString()}>{checked.toLocaleTimeString()}</time></span>
   </p> : <p>Waiting for the first request in this tab.</p>}
   {until && <p><ProviderRetry until={until}/></p>}
  </div>
 </div>;
}

export default function ManualProviderSettings() {
 const [saved,setSaved] = useState<ManualMediaProvider[]>([]);
 const [editorOpen,setEditorOpen] = useState(true);
 const [specificationAddress,setSpecificationAddress] = useState('');
 const [specificationOrigin,setSpecificationOrigin] = useState('');
 const [loadingSpecification,setLoadingSpecification] = useState(false);
 const [specification,setSpecification] = useState('');
 const [mediaType,setMediaType] = useState<ManualMediaProvider['mediaType']>();
 const [suggestions,setSuggestions] = useState<ManualMediaProvider[]>([]);
 const [discoveryStatus,setDiscoveryStatus] = useState('');
 const [draft,setDraft] = useState('');
 const [review,setReview] = useState<ManualMediaProvider>();
 const [approved,setApproved] = useState(false);
 const [status,setStatus] = useState('');
 const [verified,setVerified] = useState(false);
 const [preview,setPreview] = useState<ProviderMedia[]>([]);
 const [busy,setBusy] = useState(false);
 const [healthRevision,setHealthRevision] = useState(0);
 const verifiedToken = useRef<DeviceAccess>(undefined);
 const verifiedReport = useRef<BrowserProviderHealth>(undefined);
 const pendingSpecification = useRef<AbortController>(null);
 const pending = useRef<AbortController>(null);
 const mappingRegion = useRef<HTMLDivElement>(null);
 const addButton = useRef<HTMLButtonElement>(null);
 const editorHeading = useRef<HTMLHeadingElement>(null);
 useEffect(() => {
  const refresh = () => setSaved(readBrowserMediaProviders());
  refresh();
  const stop = observeBrowserMediaProviders(refresh);
  const stopHealth = observeBrowserProviderHealth(() => setHealthRevision(revision => revision+1));
  return () => {pending.current?.abort();pendingSpecification.current?.abort();stop();stopHealth();};
 },[]);

 const reviewRetry = review ? browserProviderRetryAt(review.origin) : undefined;
 const nextRetry = Math.min(reviewRetry ?? Infinity,...saved.map(profile => browserProviderRetryAt(profile.origin) ?? Infinity));
 useEffect(() => {
  if (!Number.isFinite(nextRetry)) return;
  const timer = window.setTimeout(() => setHealthRevision(revision => revision+1),Math.min(2_147_483_647,Math.max(1,nextRetry-Date.now())));
  return () => window.clearTimeout(timer);
 },[nextRetry,healthRevision]);

 function change(value:string) {
  pending.current?.abort();
  verifiedToken.current = undefined;
  verifiedReport.current = undefined;
  setDraft(value);
  setReview(undefined);
  setApproved(false);
  setVerified(false);
  setPreview([]);
  setStatus('');
  setBusy(false);
 }

 function editMapping(value:string) {
  setEditorOpen(true);
  change(value);
  requestAnimationFrame(()=>{
   mappingRegion.current?.focus({preventScroll:true});
   mappingRegion.current?.scrollIntoView({block:'start'});
  });
 }

 function cancelSpecificationLoad() {
  pendingSpecification.current?.abort();
  pendingSpecification.current = null;
  setLoadingSpecification(false);
 }

 async function loadSpecification() {
  cancelSpecificationLoad();
  const controller = new AbortController();
  pendingSpecification.current = controller;
  setLoadingSpecification(true);
  setSpecificationOrigin('');
  setSpecification('');
  setSuggestions([]);
  try {
   const url = parsePublicSpecificationUrl(specificationAddress);
   setDiscoveryStatus('Loading specification from ' + url.origin + '…');
   const text = await fetchPublicMediaSpecification(url.href,controller.signal);
   if (controller.signal.aborted) return;
   setSpecification(text);
   setSpecificationOrigin(url.origin);
   setDiscoveryStatus('Specification loaded. Select Find documented endpoints to review suggestions.');
  } catch (error) {
   if (!controller.signal.aborted) setDiscoveryStatus(error instanceof Error ? error.message : 'Could not load the API specification.');
  } finally {
   if (pendingSpecification.current === controller) {
    pendingSpecification.current = null;
    setLoadingSpecification(false);
   }
  }
 }

 function inspect() {
  try {
   if (draft.length > 12000) throw Error('Keep the mapping under 12,000 characters.');
   const profile = parseManualMediaProvider(JSON.parse(draft));
   // Replace the original draft so pasted secrets and unknown fields are removed.
   change(JSON.stringify(profile,null,2));
   setReview(profile);
  } catch (error) {
   setStatus(error instanceof Error ? error.message : 'Invalid provider configuration.');
  }
 }

 async function verifyConnection(profile:ManualMediaProvider,query:string|undefined,access?:DeviceAccess,cancelDevice?:AbortSignal) {
  pending.current?.abort();
  verifiedToken.current = undefined;
  verifiedReport.current = undefined;
  const controller = new AbortController();
  const signal = cancelDevice ? AbortSignal.any([controller.signal,cancelDevice]) : controller.signal;
  pending.current = controller;
  setBusy(true);
  setVerified(false);
  setPreview([]);
  setStatus('');
  try {
   if (access?.expiresAt !== undefined && access.expiresAt <= Date.now()) throw Error('The OAuth token expired. Authorize it again.');
   const result = await fetchBrowserMediaProvider(profile,profile.origin,{bearerToken:access?.token,query,signal,connectionTest:true});
   if (signal.aborted) return;
   verifiedReport.current = result.health;
   setPreview(result.items.slice(0,8));
   setVerified(result.items.length > 0);
   if (result.items.length && access) verifiedToken.current = access;
   setStatus(result.items.length
    ? `Received ${result.items.length} titles in ${result.health.latencyMs} ms.`
    : 'The provider replied, but the mapping produced no movies or series.');
  } catch (error) {
   if (!signal.aborted) setStatus(error instanceof Error ? error.message : 'Connection test failed.');
  } finally {
   if (pending.current === controller) {pending.current = null;setBusy(false);}
  }
 }

 async function testConnection(event:FormEvent<HTMLFormElement>) {
  event.preventDefault();
  if (!review || !approved || busy || reviewRetry) return;
  const data = new FormData(event.currentTarget);
  const token = data.get('bearer');
  const query = data.get('query');
  event.currentTarget.reset();
  await verifyConnection(review,typeof query === 'string' ? query.trim() || undefined : undefined,typeof token === 'string' ? {token} : undefined);
 }

 function save() {
  if (!review || !approved || !verified) return;
  try {
   storeBrowserMediaProvider(review,review.origin,verifiedToken.current?.token,verifiedToken.current?.expiresAt,verifiedReport.current);
   verifiedToken.current = undefined;
   verifiedReport.current = undefined;
   setVerified(false);
   setStatus(review.auth === 'bearer' ? 'Provider enabled until this tab reloads or closes.' : 'Provider enabled on this browser.');
  } catch (error) {
   setStatus(error instanceof Error ? error.message : 'Could not save the provider.');
  }
 }

 return <section className="launch-setting web-catalog-provider orbit-custom-providers">
  <div className="orbit-provider-workspace" data-editor-open={editorOpen}>
  <div className="orbit-provider-overview">
  <header className="orbit-provider-heading">
   <div><h2>Custom providers</h2><button type="button" className="orbit-provider-add" ref={addButton}
    aria-expanded={editorOpen} aria-controls="orbit-provider-editor" onClick={()=>{
     setEditorOpen(true);requestAnimationFrame(()=>editorHeading.current?.focus());
    }}><Plus size={17} aria-hidden="true"/>Add provider</button></div>
   <p>Connect a REST or GraphQL catalog that allows requests from Orbit. Connections are saved in this browser.</p>
  </header>
  {saved.length===0&&<p className="orbit-provider-empty"><Layers size={21} aria-hidden="true"/>No custom providers configured.</p>}
  {saved.length > 0 && <ul className="orbit-provider-list" aria-label="Configured providers">{saved.map(profile => <li key={profile.id} className="orbit-provider-card">
   <span className="orbit-provider-card-icon"><Layers size={22} aria-hidden="true"/></span>
   <ProviderHealth profile={profile}/>
   <div className="web-catalog-provider-actions orbit-provider-card-actions">
   <button type="button" onClick={() => {
    try {
     setBrowserMediaProviderEnabled(profile,profile.enabled === false);
     setStatus(profile.enabled === false ? 'Provider enabled.' : 'Provider paused.');
    } catch {setStatus('Could not change this provider.');}
   }}>{profile.enabled === false ? 'Enable' : 'Pause'}</button>
   <button type="button" onClick={() => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(parseManualMediaProvider(profile),null,2)],{type:'application/json'}));
    const download = document.createElement('a');
    download.href = url;
    download.download = profile.id + '.orbit-provider.json';
    download.click();
    setTimeout(() => URL.revokeObjectURL(url),1000);
   }}>Export mapping</button>
   <button type="button" onClick={() => editMapping(JSON.stringify(profile,null,2))}>Edit or copy mapping</button>
   <button type="button" className="orbit-provider-remove" onClick={() => {
    try {removeBrowserMediaProvider(profile.id);setStatus('Provider removed from this browser.');}
    catch {setStatus('Could not remove the provider.');}
   }}>Remove</button>
   </div>
  </li>)}</ul>}
  <details className="orbit-provider-discovery">
   <summary><Code size={17} aria-hidden="true"/><span>Suggest mappings from an API specification</span><ChevronDown size={17} aria-hidden="true"/></summary>
   <div className="orbit-provider-discovery-fields">
   <p>Load public OpenAPI or Swagger JSON by URL, or paste it below. Orbit lets you review a suggested mapping before connecting.</p>
   <label htmlFor="orbit-media-spec-url">Public API specification URL</label>
   <div className="web-catalog-provider-actions">
    <input id="orbit-media-spec-url" type="url" placeholder="https://api.provider.example/openapi.json"
     maxLength={2048} value={specificationAddress} onChange={event => {
      cancelSpecificationLoad();setSpecificationAddress(event.target.value);setDiscoveryStatus('');
     }}/>
    <button type="button" disabled={loadingSpecification || !specificationAddress.trim()} onClick={() => void loadSpecification()}>
     {loadingSpecification ? 'Loading specification…' : 'Load specification'}
    </button>
   </div>
   <label htmlFor="orbit-media-spec">API specification JSON</label>
   <textarea id="orbit-media-spec" value={specification} onChange={event => {
    cancelSpecificationLoad();setSpecificationOrigin('');setSpecification(event.target.value);setSuggestions([]);setDiscoveryStatus('');
   }} rows={5} maxLength={MAX_MEDIA_SPECIFICATION_BYTES} spellCheck={false}/>
   <label>Media type when the schema omits it <select value={mediaType ?? ''} onChange={event => {
    const value = event.target.value;
    setMediaType(value === 'movie' || value === 'tv' ? value : undefined);setSuggestions([]);setDiscoveryStatus('');
   }}>
    <option value="">Use documented types</option><option value="movie">Movie</option><option value="tv">Series</option>
   </select></label>
   <button type="button" disabled={!specification.trim()} onClick={() => {
    try {
     const profiles = discoverManualMediaProviders(specification, mediaType).map(parseManualMediaProvider);
     setSuggestions(profiles);
     setDiscoveryStatus(`Found ${profiles.length} compatible ${profiles.length === 1 ? 'endpoint' : 'endpoints'}.`);
    } catch (error) {
     setSuggestions([]);
     setDiscoveryStatus(error instanceof SyntaxError ? 'Enter a valid JSON specification.' :
      error instanceof Error ? error.message : 'Could not read the API specification.');
    }
   }}>Find documented endpoints</button>
   {specificationOrigin && <p>Specification source {specificationOrigin}</p>}
   <p role="status">{discoveryStatus}</p>
   {suggestions.length > 0 && <ul>{suggestions.map(profile => <li key={profile.id}>
    <button type="button" onClick={() => {
     editMapping(JSON.stringify(profile,null,2));
     setDiscoveryStatus('Mapping loaded. Review it below to continue.');
    }}>Use {profile.path}</button>
   </li>)}</ul>}
   </div>
  </details>
  <BrowserSessionLink className="orbit-provider-return" href="/stream">Open Stream <ArrowRight size={16} aria-hidden="true"/></BrowserSessionLink>
  </div>
  <div className="orbit-provider-editor" id="orbit-provider-editor" hidden={!editorOpen}>
  <header className="orbit-provider-editor-heading"><h2 ref={editorHeading} tabIndex={-1}>Add provider</h2>
   <button type="button" aria-label="Close provider editor" onClick={()=>{setEditorOpen(false);addButton.current?.focus();}}><X size={20} aria-hidden="true"/></button>
  </header>
  <ol className="orbit-provider-progress" aria-label="Provider configuration progress">
   {['Connection','Mapping','Review'].map((step,index)=><li key={step} aria-current={index===(verified?2:review?1:0)?'step':undefined}>
    <span aria-hidden="true">{index+1}</span>{step}
   </li>)}
  </ol>
  <div className="orbit-provider-mapping" ref={mappingRegion} role="group" aria-labelledby="orbit-provider-mapping-label" tabIndex={-1}>
  <label id="orbit-provider-mapping-label" htmlFor="orbit-media-provider-config">Provider mapping JSON</label>
  <label>Import provider mapping <input type="file" accept=".json,application/json" onChange={event => {
   const file = event.target.files?.[0];
   event.target.value = '';
   if (!file) return;
   if (file.size > 12000) {setStatus('Keep the mapping under 12,000 bytes.');return;}
   void file.text().then(text => editMapping(JSON.stringify(parseManualMediaProvider(JSON.parse(text)),null,2)))
    .catch(() => setStatus('The file does not contain a supported provider mapping.'));
  }}/></label>
  <textarea id="orbit-media-provider-config" value={draft} onChange={event => change(event.target.value)} rows={9} maxLength={12000} spellCheck={false} />
  <div className="web-catalog-provider-actions">
   <button type="button" onClick={() => change(JSON.stringify(example,null,2))}>Load example</button>
   <button className="orbit-provider-primary" type="button" onClick={inspect} disabled={!draft.trim()}>Review mapping<ArrowRight size={16} aria-hidden="true"/></button>
  </div>
  </div>
  {review && <form className="orbit-provider-review" onSubmit={testConnection}>
   <h3>Review connection</h3>
   <p>{review.name} · {review.graphql ? 'GraphQL query' : review.format === 'xml' ? 'REST XML' : 'REST JSON'} · {review.catalog === false ? 'Search only' : review.queryParameter ? 'Catalog and search' : 'Catalog'}{review.pageParameter ? ' · Page parameter configured' : ''}</p>
   <label className="orbit-provider-approval"><input type="checkbox" checked={approved} disabled={busy} onChange={event => {
    setApproved(event.target.checked);setVerified(false);verifiedToken.current = undefined;verifiedReport.current = undefined;
   }} /> <span>Allow browser requests to {review.origin}{review.queryParameter ? ', including searches typed in Stream' : ''}{review.fields.playback ? ' and user-initiated video playback' : ''}</span></label>
   {review.queryParameter && <label>Sample search <input name="query" type="search" maxLength={160} required={review.catalog === false}/></label>}
   {review.auth === 'bearer' && <label>Bearer token <input name="bearer" type="password" maxLength={4096} required autoComplete="off" /></label>}
   {reviewRetry && <p role="status"><ProviderRetry until={reviewRetry}/></p>}
   <div className="web-catalog-provider-actions">
    <button disabled={!approved || busy || Boolean(reviewRetry)}>{busy ? 'Testing…' : 'Test connection'}</button>
    <button className="orbit-provider-primary" type="button" onClick={save} disabled={!approved || !verified || busy}>{review.auth === 'bearer' ? 'Enable for this tab' : 'Enable provider'}</button>
   </div>
   {review.auth === 'bearer' && <p>Orbit keeps this token in the open tab’s memory. Reload or close the tab to end the connection.</p>}
  </form>}
  {review?.auth === 'bearer' && approved && <ProviderDeviceAuthorization providerOrigin={review.origin} locked={busy || Boolean(reviewRetry)}
   acceptsQuery={Boolean(review.queryParameter)} requiresQuery={review.catalog === false}
   onAuthorized={(access,query,signal) => verifyConnection(review,query,access,signal)}/>}
  {preview.length > 0 && <ul className="orbit-provider-preview" aria-label="Normalized preview">{preview.map(item => <li key={item.key}>
   {item.poster&&<img src={item.poster} alt="" width="68" height="80" loading="lazy" referrerPolicy="no-referrer"/>}
   <div><strong>{item.title}</strong><small>{item.type === 'tv' ? 'Series' : 'Movie'}{item.playback ? ' · Direct playback available' : ''}</small></div>
  </li>)}</ul>}
  </div>
  </div>
  <p className="orbit-provider-feedback" role="status">{status}</p>
 </section>;
}
