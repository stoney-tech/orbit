'use client';

import {useEffect,useRef,useState} from 'react';
import {Check,ChevronDown,Database,Download,FolderOpen,HardDrive,Pause,RefreshCw,X} from 'lucide-react';
import {downloadFilename,type DownloadProgress} from '../../lib/stream-download';
import {resumableDownload} from '../../lib/stream-resumable-download';
import {downloadLock,openDownloadStage} from '../../lib/stream-download-stage';
import {maintainDownloadCache,readDownloadRetention,saveDownloadRetention,type DownloadCacheStatus} from '../../lib/stream-download-maintenance';
import {cacheLimits,gibibyte,normalizeDownloadRetention,retentionDays,type DownloadRetention} from '../../lib/stream-download-retention';
import {copyFromJob,readDownloadCopies,readDownloadQueue,writeDownloadFolder,writeDownloadJob,type DownloadCopy,type DownloadFolder,type DownloadJob} from '../../lib/stream-download-store';
import {formatTorBoxReference,type TorBoxReference,type TorBoxVideo} from '../../lib/stream-torbox-ref';
import './torbox-videos.css';
import './torbox-downloads.css';

type Picker = (options:{id:string;mode:'readwrite'})=>Promise<FileSystemDirectoryHandle>;
type FolderPermission = FileSystemDirectoryHandle & {
 queryPermission?:(options:{mode:'readwrite'})=>Promise<PermissionState>;
 requestPermission?:(options:{mode:'readwrite'})=>Promise<PermissionState>;
};
type RunningJob = {controller:AbortController;disposition:'paused'|'cancelled'};
type Queue = {folder?:DownloadFolder;writable:boolean;jobs:DownloadJob[];copies:DownloadCopy[]};
type DownloadSession = {owner:string;retention:DownloadRetention;maintenance:number};
type CacheView = {status?:DownloadCacheStatus;working?:boolean;error?:string;notice?:string};
const emptyQueue:Queue = {writable:false,jobs:[],copies:[]};
const picker = () => (window as Window & {showDirectoryPicker?:Picker}).showDirectoryPicker;
const formatAmount = new Intl.NumberFormat(undefined,{maximumFractionDigits:1});
const mb = (bytes:number) => formatAmount.format(bytes/1e6) + ' MB';
const cacheSize = (bytes:number) => bytes < 1024 ? `${bytes} B` : bytes < 1024 ** 2 ? `${formatAmount.format(bytes/1024)} KiB` : mb(bytes);
const keyOf = (job:DownloadJob) => formatTorBoxReference(job.video);

export function useTorBoxDownloads(userId?:string) {
 const [supported,setSupported] = useState(false);
 const [queue,setQueue] = useState<Queue>(emptyQueue);
 const [concurrency,setConcurrency] = useState(1);
 const [message,setMessage] = useState('');
 const [cache,setCache] = useState<CacheView>({});
 const [retention,setRetention] = useState(normalizeDownloadRetention);
 const running = useRef(new Map<string,RunningJob>());
 const scope = useRef<DownloadSession|undefined>(undefined);
 const current = useRef<Queue>(emptyQueue);
 const matchingOwner = !!userId && scope.current?.owner === userId;
 const view = matchingOwner ? queue : emptyQueue;

 function render(next:Queue) {
  current.current = next;
  setQueue(next);
 }

 useEffect(() => {
  setSupported(typeof picker() === 'function' && Boolean(navigator.locks));
 },[]);

 async function refreshCache(session:DownloadSession,clear=false) {
  if (scope.current !== session || !navigator.storage?.getDirectory) return;
  const request = ++session.maintenance;
  setCache(previous => ({...previous,working:true,error:undefined,notice:undefined}));
  try {
   const status = await maintainDownloadCache(session.owner,session.retention,clear);
   if (scope.current !== session || request !== session.maintenance) return;
   const notice = clear ? `${status.removed} partial ${status.removed === 1 ? 'copy' : 'copies'} cleared.` : undefined;
   setCache({status,notice});
  } catch {
   if (scope.current === session && request === session.maintenance) setCache({error:'Browser download cache usage is unavailable.'});
  }
 }

 useEffect(() => {
  const active = running.current;
  const session = userId ? {owner:userId,retention:readDownloadRetention(userId),maintenance:0} : undefined;
  scope.current = session;
  render(emptyQueue);
  setMessage('');
  setCache({});
  if (session && supported) {
   setRetention(session.retention);
   void refreshCache(session);
   void Promise.all([readDownloadQueue(session.owner),readDownloadCopies(session.owner)]).then(async ([{folder,jobs},copies]) => {
    const writable = !!folder && await (folder.directory as FolderPermission).queryPermission?.({mode:'readwrite'})
     .then(permission => permission === 'granted').catch(() => false) === true;
    if (scope.current === session && current.current === emptyQueue) render({folder,writable,jobs,copies});
   }).catch(() => {});
  }
  return () => {
   scope.current = undefined;
   for (const run of active.values()) run.controller.abort();
   active.clear();
  };
 },[userId,supported]);

 async function setJob(job:DownloadJob,session:DownloadSession,durable=true) {
  if (scope.current !== session) return;
  const previous = current.current;
  const key = keyOf(job);
  const index = previous.jobs.findIndex(entry => keyOf(entry) === key);
  const jobs = [...previous.jobs];
  if (index === -1) jobs.push(job);
  else jobs[index] = job;
  const copy = copyFromJob(session.owner,key,job);
  const copies = copy ? [...previous.copies.filter(entry => entry.key !== key || entry.folderId !== copy.folderId),copy] : previous.copies;
  render({...previous,jobs,copies});
  if (durable) await writeDownloadJob(session.owner,key,job).catch(() => {
   if (scope.current === session) setMessage('Downloads still work in this tab. This browser could not retain the folder or queue.');
  });
 }
 async function change(key:string,session:DownloadSession,values:Partial<DownloadJob>,durable=true) {
  const entry = current.current.jobs.find(job => keyOf(job) === key);
  if (entry) await setJob({...entry,...values},session,durable);
 }

 useEffect(() => {
  const session = scope.current;
  if (!session || session.owner !== userId || running.current.size >= concurrency) return;
  const job = view.jobs.find(entry => entry.state === 'queued' && !running.current.has(keyOf(entry)));
  if (!job) return;
  const key = keyOf(job);
  const controller = new AbortController();
  const run:RunningJob = {controller,disposition:'paused'};
  const {signal} = controller;
  running.current.set(key,run);
  void change(key,session,{state:'downloading',error:undefined});
  const execute = async () => {
   let changes:Partial<DownloadJob>;
   try {
    changes = await navigator.locks.request(downloadLock(session.owner,key),{signal},async () => {
     const filename = downloadFilename(job.video.title,job.video.torrentId,job.video.fileId,job.video.kind);
     const state = await resumableDownload(job.folder.directory,filename,async (downloadSignal,offset) => {
      const response = await fetch('/api/stream/torbox',{method:'POST',signal:AbortSignal.any([downloadSignal,AbortSignal.timeout(18000)]),
       headers:{'Content-Type':'application/json'},body:JSON.stringify({torrentId:job.video.torrentId,fileId:job.video.fileId,kind:job.video.kind})});
      const result = await response.json() as {url?:string;error?:string};
      if (!response.ok || !result.url) throw Error(result.error || 'The TorBox file is unavailable.');
      const startup = new AbortController();
      const timer = setTimeout(() => startup.abort(),18000);
      try {
       return await fetch(result.url,{signal:AbortSignal.any([downloadSignal,startup.signal]),credentials:'omit',redirect:'error',
        referrerPolicy:'no-referrer',mode:'cors',headers:offset ? {Range:`bytes=${offset}-`} : undefined});
      } catch {
       downloadSignal.throwIfAborted();
       throw Error(startup.signal.aborted ? 'The TorBox file did not respond in time.' : 'This TorBox link could not be copied by the browser.');
      } finally {
       clearTimeout(timer);
      }
     },() => openDownloadStage(session.owner,key),signal,progress => change(key,session,{progress},false),session.retention.limitGiB*gibibyte);
     let verified:DownloadJob['verified'];
     if (state === 'saved') {
      try {
       const file = await (await job.folder.directory.getFileHandle(filename)).getFile();
       verified = {size:file.size,lastModified:file.lastModified};
      } catch {}
     }
     return {state,verified};
    });
   } catch (error) {
    changes = {state:signal.aborted ? run.disposition : 'failed',
     error:signal.aborted ? undefined : error instanceof Error ? error.message : 'Could not save this video.',
     ...(signal.aborted && run.disposition === 'cancelled' ? {progress:undefined} : {}),
    };
   } finally {
    if (running.current.get(key) === run) running.current.delete(key);
   }
   await change(key,session,changes);
   void refreshCache(session);
  };
  void execute();
 },[view.jobs,userId,concurrency]);

 async function chooseDirectory() {
  const session = scope.current;
  if (!session) return;
  try {
   const select = picker();
   if (!select) return;
   const selected = await select.call(window,{id:'orbit-media-downloads',mode:'readwrite'});
   if (scope.current !== session) return;
   const previous = current.current;
   const stored = await readDownloadCopies(session.owner).catch(() => []);
   const folders = new Map(stored.map(copy => [copy.folderId,copy.folder]));
   for (const copy of previous.copies) folders.set(copy.folderId,copy.folder);
   for (const job of previous.jobs) folders.set(job.folder.id,job.folder);
   if (previous.folder) folders.set(previous.folder.id,previous.folder);
   let knownId:string|undefined;
   for (const folder of folders.values()) {
    if (await folder.directory.isSameEntry(selected).catch(() => false)) {knownId=folder.id;break;}
   }
   if (scope.current !== session) return;
   const folder = {id:knownId ?? crypto.randomUUID(),directory:selected};
   render({...current.current,folder,writable:true});
   setMessage('');
   await writeDownloadFolder(session.owner,folder).catch(() => {
    if (scope.current === session) setMessage('This browser could not remember the folder after reload.');
   });
  } catch (error) {
   if (scope.current === session && (!(error instanceof DOMException) || error.name !== 'AbortError')) setMessage('Could not open that download folder.');
  }
 }

 async function grant(folder:DownloadFolder,session:DownloadSession) {
  const handle = folder.directory as FolderPermission;
  try {
   const currentPermission = await handle.queryPermission?.({mode:'readwrite'});
   const permission = currentPermission === 'granted' ? currentPermission : await handle.requestPermission?.({mode:'readwrite'});
   if (scope.current !== session) return false;
   if (permission !== 'granted') throw Error();
   if (current.current.folder?.id === folder.id) render({...current.current,writable:true});
   setMessage('');
   return true;
  } catch {
   if (scope.current === session) setMessage('Allow write access to the download folder to continue.');
   return false;
  }
 }

 function enqueue(video:TorBoxVideo) {
  const session = scope.current;
  const {folder,writable,jobs} = current.current;
  if (!session || !folder || !writable) return;
  const key = formatTorBoxReference(video);
  const matching = jobs.find(job => keyOf(job) === key);
  if (!matching && jobs.length >= 250) {setMessage('The download history is full.');return;}
  if (current.current.copies.some(copy => copy.key === key && copy.folderId === folder.id)) return;
  if (matching && matching.folder.id === folder.id && matching.state !== 'failed' && matching.state !== 'cancelled') return;
  setJob({video,folder,state:'queued'},session);
 }

 async function resume(job:DownloadJob) {
  const session = scope.current;
  if (!session) return;
  const {folder,writable} = current.current;
  if (!(folder?.id === job.folder.id && writable) && !await grant(job.folder,session)) return;
  setJob({...job,state:'queued',error:undefined},session);
 }

 async function localCopy(reference:TorBoxReference) {
  const session = scope.current;
  if (!session) return;
  const key = formatTorBoxReference(reference);
  const stored = await readDownloadCopies(session.owner,key).catch(() => []);
  if (scope.current !== session) return;
  const copies = new Map(stored.map(copy => [copy.folderId,copy]));
  for (const copy of current.current.copies) if (copy.key === key) copies.set(copy.folderId,copy);
  const preferred = current.current.folder?.id;
  const ranked = [...copies.values()].sort((a,b) => Number(b.folderId === preferred)-Number(a.folderId === preferred) || b.savedAt-a.savedAt);
  for (const copy of ranked) {
   try {
    const file = await (await copy.folder.directory.getFileHandle(copy.filename)).getFile();
    if (scope.current !== session) return;
    if (file.size === copy.size && file.lastModified === copy.lastModified) return file;
   } catch {}
  }
 }

 function stop(job:DownloadJob,disposition:'paused'|'cancelled') {
  const session = scope.current;
  if (!session) return;
  const key = keyOf(job);
  const run = running.current.get(key);
  if (run) {run.disposition=disposition;run.controller.abort();return;}
  void change(key,session,{state:disposition,...(disposition === 'cancelled' ? {progress:undefined} : {})}).then(() => {
   if (disposition === 'cancelled') void refreshCache(session);
  });
 }

 function updateRetention(changes:Partial<DownloadRetention>) {
  const session = scope.current;
  if (!session) return;
  const next = normalizeDownloadRetention({...session.retention,...changes});
  try {saveDownloadRetention(session.owner,next);}
  catch {setMessage('This browser could not remember the download cache preferences.');}
  session.retention = next;
  setRetention(next);
  void refreshCache(session);
 }

 function allowFolder() {
  const session = scope.current;
  if (session && view.folder) void grant(view.folder,session);
 }

 const directory = view.writable ? view.folder?.directory : undefined;
 const downloadState = (video:TorBoxVideo) => {
  const key = formatTorBoxReference(video);
  const folder = view.folder?.id;
  if (view.copies.some(copy => copy.key === key && copy.folderId === folder)) return 'saved';
  return view.jobs.find(job => keyOf(job) === key && job.folder.id === folder)?.state;
 };
 return {supported,folder:view.folder,directory,jobs:view.jobs,message,concurrency,setConcurrency,
  chooseDirectory,allowFolder,enqueue,stop,resume,localCopy,retention,updateRetention,downloadState,
  cache:matchingOwner ? cache : {},clearCache:() => {if (scope.current) void refreshCache(scope.current,true);},
  cacheSupported:supported && typeof navigator.storage?.getDirectory === 'function'};
}

export default function TorBoxDownloads({downloads}: {downloads:ReturnType<typeof useTorBoxDownloads>}) {
 const [tab,setTab] = useState<'active'|'completed'|null>(null);
 if (!downloads.supported) return null;
 const completed=downloads.jobs.filter(job=>job.state==='saved'||job.state==='exists');
 const ongoing=downloads.jobs.filter(job=>job.state!=='saved'&&job.state!=='exists');
 const running=ongoing.filter(job=>job.state==='queued'||job.state==='downloading').length;
 const selected=tab ?? (ongoing.length||!completed.length ? 'active' : 'completed');
 const jobs=selected==='active' ? ongoing : completed;
 return <section className="glass-panel web-stream-library orbit-torbox-panel orbit-torbox-downloads" aria-label="TorBox downloads">
  <div className="orbit-download-workspace">
  <div className="orbit-download-storage">
  <header className="orbit-torbox-heading">
   <div>
    <h2>Storage</h2>
    <p>Choose where to save your TorBox videos.</p>
   </div>
  </header>
  <div className="orbit-torbox-destination">
   <HardDrive className="orbit-download-drive-icon" size={32} aria-hidden="true"/>
   <div className="orbit-torbox-file-copy">
    <small>Download folder</small>
    <strong>{downloads.folder?.directory.name ?? 'No folder selected'}</strong>
   </div>
   <div className="orbit-torbox-file-actions">
    <button type="button" className={downloads.folder ? undefined : 'orbit-torbox-primary'}
     disabled={downloads.jobs.some(job => job.state === 'queued' || job.state === 'downloading')}
     onClick={() => void downloads.chooseDirectory()}><FolderOpen size={18} aria-hidden="true"/>{downloads.folder ? 'Change download folder' : 'Choose download folder'}</button>
    {downloads.folder && !downloads.directory && <button type="button" onClick={downloads.allowFolder}>Allow folder access</button>}
   </div>
  </div>
  {downloads.directory && <label className="stream-download-concurrency">Simultaneous downloads <select value={downloads.concurrency}
   onChange={event => downloads.setConcurrency(Number(event.target.value))}>
   {[1,2,3].map(count => <option key={count}>{count}</option>)}
  </select></label>}
  {downloads.message && <p className="orbit-torbox-feedback" role="status">{downloads.message}</p>}
  {downloads.cacheSupported && <details className="stream-download-retention">
   <summary><Database size={17} aria-hidden="true"/>Download cache<ChevronDown size={17} className="orbit-torbox-cache-chevron" aria-hidden="true"/></summary>
   <p>Orbit keeps partial downloads in this browser so you can resume them. After a partial copy is cleared, retrying starts from the beginning.</p>
   <div className="stream-download-retention-controls">
    <label>Space for partial copies <select value={downloads.retention.limitGiB}
     onChange={event => downloads.updateRetention({limitGiB:Number(event.target.value)})}>
     {cacheLimits.map(limit => <option key={limit} value={limit}>{limit === 0 ? 'Off' : `${limit} GiB`}</option>)}
    </select></label>
    <label>Keep partial copies for <select value={downloads.retention.days}
     onChange={event => downloads.updateRetention({days:Number(event.target.value)})}>
     {retentionDays.map(days => <option key={days} value={days}>{days} {days === 1 ? 'day' : 'days'}</option>)}
    </select></label>
   </div>
   {downloads.cache.status && <p>{downloads.cache.status.parts} inactive {downloads.cache.status.parts === 1 ? 'copy' : 'copies'} · {cacheSize(downloads.cache.status.bytes)}
    {!!downloads.cache.status.busy && ` · ${downloads.cache.status.busy} in use`}</p>}
   {downloads.cache.error && <p role="status">{downloads.cache.error}</p>}
   {downloads.cache.notice && <p role="status">{downloads.cache.notice}</p>}
   <button type="button" disabled={downloads.cache.working || !downloads.cache.status?.parts} onClick={downloads.clearCache}>Clear inactive partial copies</button>
  </details>}
  </div>
  <div className="orbit-download-queue-panel">
  <header className="orbit-torbox-heading"><div><h2>Downloads</h2></div></header>
  <div className="orbit-download-tabs" role="group" aria-label="Download status">
   <button type="button" aria-pressed={selected==='active'} onClick={()=>setTab('active')}>Active{running>0?` ${running}`:''}</button>
   <button type="button" aria-pressed={selected==='completed'} onClick={()=>setTab('completed')}>Completed</button>
  </div>
  {!jobs.length && <p className="orbit-download-empty">{selected==='active' ? 'No active downloads.' : 'No completed downloads.'}</p>}
  {!!jobs.length && <ul className="orbit-torbox-rows" aria-label="Download queue">{jobs.map(job => <li className="orbit-torbox-row" key={keyOf(job)}>
   <span className="orbit-torbox-file-icon"><Download size={17} aria-hidden="true"/></span>
   <div className="orbit-torbox-file-copy">
    <strong>{job.video.title}</strong>
    <small className="orbit-torbox-state" data-state={job.state}>
     {(job.state === 'saved' || job.state === 'exists') && <Check size={13} aria-hidden="true"/>}
     {job.state === 'exists' ? 'Already saved in this folder' : job.state}
    </small>
    {job.state === 'downloading' && job.progress && <>
     <progress aria-label={'Download progress for ' + job.video.title} value={job.progress.bytes} max={job.progress.total}/>
     <small className="orbit-torbox-progress-copy">{mb(job.progress.bytes)} / {mb(job.progress.total)} · {mb(job.progress.bytesPerSecond)}/s
      {job.progress.bytesPerSecond > 0 && job.progress.bytes < job.progress.total &&
       ' · ' + Math.max(1,Math.ceil((job.progress.total-job.progress.bytes)/job.progress.bytesPerSecond)) + ' sec remaining'}</small>
    </>}
    {job.error && <small className="orbit-torbox-job-error" role="status">{job.error}</small>}
   </div>
   <div className="orbit-torbox-file-actions">
    {(job.state === 'queued' || job.state === 'downloading') && <button type="button" onClick={() => downloads.stop(job,'paused')}><Pause size={15} aria-hidden="true"/>Pause</button>}
    {(job.state === 'paused' || job.state === 'queued' || job.state === 'downloading' || job.state === 'failed') &&
     <button type="button" onClick={() => downloads.stop(job,'cancelled')}><X size={15} aria-hidden="true"/>Cancel</button>}
    {(job.state === 'paused' || job.state === 'failed' || job.state === 'cancelled') &&
     <button type="button" className="orbit-torbox-primary" onClick={() => void downloads.resume(job)}><RefreshCw size={15} aria-hidden="true"/>{job.state === 'paused' ? 'Resume' : 'Retry'}</button>}
   </div>
  </li>)}</ul>}
  </div>
  </div>
 </section>;
}
