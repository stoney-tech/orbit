'use client';

import {useEffect,useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {ArrowLeft,ArrowRight,Check,CircleCheck,FolderOpen,HardDrive,Layers,Palette,Play,Settings2} from 'lucide-react';
import Account from '../../account';
import BrowserSessionLink from '../../settings/browser-session-link';
import KeySettings from '../../settings/orion-settings';
import ManualProviderSettings from '../../settings/manual-provider-settings';
import InterfaceSettings from '../../settings/interface-settings';
import PlaybackSettings from '../../settings/playback-settings';
import ThemeEditor from '../../glass/editor';
import {readStartup,startupDestination} from '../../startup-preferences';
import {observeBrowserMediaProviders,readBrowserMediaProviders} from '../../../lib/browser-media-providers';
import {completeStreamSetup,readSetupDraft,saveSetupDraft,setupConnectionStatus,setupStepAfter,setupSteps} from './state';

const serviceChecks = {
 tmdb:{label:'Test TMDB', endpoint:'/api/stream/catalog?feed=connection'},
 torbox:{label:'Test TorBox', endpoint:'/api/stream/torbox?offset=0'},
};
type Service = keyof typeof serviceChecks;
const setupProgress = ['Start','Library','Providers','Storage','Ready'] as const;
const setupStage = {Welcome:0,Appearance:0,Library:1,Catalogue:2,Sources:2,Storage:3,Preferences:4,Review:4} as const;
const setupIcons = {Welcome:null,Appearance:Palette,Library:FolderOpen,Catalogue:Layers,Sources:Play,
 Storage:HardDrive,Preferences:Settings2,Review:CircleCheck} as const;

export default function StreamSetup() {
 const router = useRouter();
 const [step,setStep] = useState<number|null>(null);
 const [checks,setChecks] = useState<Partial<Record<Service,string>>>({});
 const [customProviders,setCustomProviders] = useState(0);
 const heading = useRef<HTMLHeadingElement>(null);
 const requests = useRef(new Map<Service,AbortController>());
 const shouldFocus = useRef(false);

 useEffect(() => {
  setStep(readSetupDraft() ?? 0);
  const active = requests.current;
  const refresh = () => setCustomProviders(readBrowserMediaProviders().filter(provider => provider.enabled !== false).length);
  refresh();
  const unsubscribe = observeBrowserMediaProviders(refresh);
  return () => {
   unsubscribe();
   for (const controller of active.values()) controller.abort();
  };
 },[]);

 useEffect(() => {
  if (!shouldFocus.current) return;
  shouldFocus.current = false;
  heading.current?.focus({preventScroll:true});
  window.scrollTo({top:0,behavior:'instant'});
 },[step]);

 function move(direction:-1|1) {
  if (step === null) return;
  const next = setupStepAfter(step,direction);
  saveSetupDraft(next);
  shouldFocus.current = true;
  setStep(next);
 }

 async function test(service:Service) {
  if (requests.current.has(service)) return;
  const controller = new AbortController();
  requests.current.set(service,controller);
  setChecks(previous => ({...previous,[service]:'Testing connection…'}));
  let message = 'Could not reach Orbit. Check your network connection and try again.';
  try {
   const response = await fetch(serviceChecks[service].endpoint,{
    cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)]),
   });
   const body = service === 'tmdb' && !response.ok ? await response.json().catch(() => null) as {error?:string}|null : null;
   message = typeof body?.error === 'string' ? body.error : setupConnectionStatus(response);
  } catch {
   if (controller.signal.aborted) return;
  } finally {
   requests.current.delete(service);
  }
  if (!controller.signal.aborted) setChecks(previous => ({...previous,[service]:message}));
 }

 function finish() {
  completeStreamSetup();
  router.replace(startupDestination().href);
 }

 if (step === null) return <p className="orbit-music-loading" role="status">Opening setup…</p>;
 const current = setupSteps[step];
 const progress = setupStage[current];
 const SetupIcon = setupIcons[current];
 const welcome = current === 'Welcome';
 const start = readStartup();
 return <main className="web-orbit-settings orbit-stream-setup">
  <header className="orbit-setup-header">
   <span className="orbit-setup-brand">
    <img src="/orbit-brand-96.png" alt="" width="54" height="54"/> <span>Orbit</span>
   </span>
   <button type="button" className="orbit-setup-skip" onClick={finish}>Skip setup</button>
  </header>
  <div className="orbit-setup-shell">
   <h1 id={welcome ? 'orbit-setup-heading' : undefined} ref={welcome ? heading : undefined} tabIndex={welcome ? -1 : undefined}>
    {welcome ? 'Welcome to Orbit' : 'Set up Orbit'}
   </h1>
   <div className="orbit-setup-workspace">
    <div className="orbit-setup-progress">
     <ol className="orbit-setup-steps" aria-label="Setup progress">{setupProgress.map((title,index) => (
      <li key={title} aria-current={progress === index ? 'step' : undefined} data-passed={index < progress || undefined}
       aria-label={progress === index ? current : undefined}>
       <span className="orbit-setup-step-mark" aria-hidden="true">{index < progress && <Check size={13}/>}</span>{title}
      </li>
     ))}</ol>
    </div>
    <div className="orbit-setup-content">
     <section className="orbit-setup-step" data-library={current==='Library'||undefined} aria-labelledby="orbit-setup-heading">
      {SetupIcon && <SetupIcon className="orbit-setup-step-icon" size={68} strokeWidth={1.4} aria-hidden="true"/>}
      {!welcome && <h2 id="orbit-setup-heading" ref={heading} tabIndex={-1}>{
       current==='Library' ? 'Start with your own media' : current==='Sources' ? 'Metadata and streaming sources' : current}
      </h2>}
      {welcome && <p>Choose how you use Music and Stream. Your own files work without an online account, and each setup step is optional.</p>}
      {current === 'Appearance' && <p>Set your theme, accent color, and RGB preferences.</p>}
      {current === 'Library' && <>
       <div className="orbit-setup-library-actions">
        <BrowserSessionLink href="/music?view=library" className="orbit-setup-primary"><FolderOpen size={20} aria-hidden="true"/>Open music library</BrowserSessionLink>
        <BrowserSessionLink href="/stream?view=watchlist"><Play size={18} aria-hidden="true"/>Open video tools</BrowserSessionLink>
       </div>
       <p>You can come back to setup from General Settings.</p>
      </>}
      {current === 'Catalogue' && <p>Connect a custom catalogue using its API documentation or configure the mapping manually.</p>}
      {current === 'Sources' && <p>Sign in to connect TorBox or add metadata and artwork keys. You can play files from your device without a provider.</p>}
      {current === 'Storage' && <>
       <p>To play local files, choose <strong>Open a video</strong> from Stream’s Watchlist. Mounted storage is available in the device file picker.</p>
       <div className="orbit-setup-library-actions">
        <BrowserSessionLink href="/stream?view=downloads"><HardDrive size={18} aria-hidden="true"/>Open download storage</BrowserSessionLink>
       </div>
       <p>Compatible browsers let you choose a folder for authorized TorBox downloads.</p>
      </>}
      {current === 'Preferences' && <p>Choose your startup screen, desktop or TV layout, and episode playback preferences.</p>}
      {current === 'Review' && <>
       <dl className="orbit-setup-summary">
        <div><dt>Startup screen</dt><dd>{start.mode === 'last' ? 'Last visited section' : startupDestination(start).label}</dd></div>
        <div><dt>Custom catalogues enabled</dt><dd>{customProviders}</dd></div>
       </dl>
       <p>Test any services you connected, or open Orbit to use your local media.</p>
       <div className="orbit-setup-checks">{(Object.keys(serviceChecks) as Service[]).map(service => (
        <div key={service}>
         <button type="button" disabled={checks[service] === 'Testing connection…'} onClick={() => void test(service)}>
          {serviceChecks[service].label}
         </button>
         {checks[service] && <p role="status">{checks[service]}</p>}
        </div>
       ))}</div>
      </>}
     </section>
     {current === 'Appearance' && <div className="orbit-setup-fields"><ThemeEditor/></div>}
     {current === 'Catalogue' && <div className="orbit-setup-fields"><ManualProviderSettings/></div>}
     {current === 'Sources' && <div className="orbit-setup-fields">
      <div className="launch-setting"><Account/></div>
      <KeySettings/>
     </div>}
     {current === 'Preferences' && <div className="orbit-setup-fields">
      <InterfaceSettings offerSetup={false}/>
      <PlaybackSettings/>
     </div>}
     <footer className="orbit-setup-actions">
      {step > 0 && <button type="button" onClick={() => move(-1)}><ArrowLeft size={16} aria-hidden="true"/>Back</button>}
      {current === 'Review' ? <button type="button" className="orbit-setup-primary" onClick={finish}>Open Orbit <ArrowRight size={16} aria-hidden="true"/></button> :
       <button type="button" className="orbit-setup-primary" onClick={() => move(1)}>{welcome ? 'Start setup' : 'Continue'} <ArrowRight size={16} aria-hidden="true"/></button>}
     </footer>
    </div>
   </div>
  </div>
 </main>;
}
