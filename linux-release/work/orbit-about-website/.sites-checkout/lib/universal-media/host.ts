import {
  cleanMedia, compatibility, mediaIdentity, PluginError, readManifest,
  type BrowseRequest,type Capability,type Manifest,type MediaPage,type MediaRecord,type Permission,
  type Platform,type PluginState,type ProviderAdapter,
} from './contracts';

type Registration = {
  manifest:Manifest;
  initialize:()=>ProviderAdapter|Promise<ProviderAdapter>;
  defaultEnabled?:boolean;
};
type Entry = Registration & {
  enabled:boolean; state:PluginState; issue?:string; activity:AbortController; adapter?:ProviderAdapter;
  loading?:Promise<ProviderAdapter>; active:number;
};
export interface PluginPreference { enabled:boolean; granted:Permission[]; }
export interface SearchTarget { plugin:string; connection?:string; }
export interface SearchResult { record:MediaRecord; sources:(SearchTarget&{key:string})[]; }

export function abortable<T>(task:Promise<T>,signal:AbortSignal):Promise<T> {
  if(signal.aborted){ void task.catch(()=>{}); return Promise.reject(signal.reason); }
  return new Promise((resolve,reject)=>{
    const cancel=()=>reject(signal.reason);
    signal.addEventListener('abort',cancel,{once:true});
    task.then(resolve,reject).finally(()=>signal.removeEventListener('abort',cancel));
  });
}

export function pluginIssue(error:unknown):PluginError {
  if(error instanceof PluginError)return error;
  if(error instanceof Error&&error.name==='TimeoutError')return new PluginError('timeout','The provider took too long to respond.');
  if(error instanceof Error&&error.name==='AbortError')return new PluginError('cancelled','The request was cancelled.');
  return new PluginError('offline','Orbit could not reach this provider.');
}

export class PluginHost {
  private readonly entries=new Map<string,Entry>();
  constructor(
    private readonly platform:Platform,
    private readonly orbitVersion:string,
    private readonly preference:(id:string)=>PluginPreference|undefined,
    registrations:Registration[],
  ){
    for(const registration of registrations)this.register(registration);
  }

  register(registration:Registration){
    const manifest=readManifest(registration.manifest);
    if(this.entries.has(manifest.id))throw new PluginError('invalid','Plugin IDs must be unique.');
    const issue=compatibility(manifest,this.platform,this.orbitVersion);
    const saved=this.preference(manifest.id);
    const enabled=!issue&&(saved?saved.enabled&&manifest.permissions.every(permission=>saved.granted.includes(permission)):
      Boolean(registration.defaultEnabled));
    this.entries.set(manifest.id,{...registration,manifest,enabled,issue,state:issue?'incompatible':enabled?'installed':'disabled',
      activity:new AbortController(),active:0});
  }

  unregister(id:string){
    this.invalidate(id);
    this.entries.delete(id);
  }

  list(){
    return [...this.entries.values()].map(({manifest,enabled,state,issue})=>({manifest,enabled,state,issue}));
  }

  enable(id:string,enabled:boolean,granted:Permission[]){
    const entry=this.entry(id);
    if(enabled&&!entry.manifest.permissions.every(permission=>granted.includes(permission)))
      throw new PluginError('permission','Approve the listed permissions to enable this plugin.');
    if(entry.enabled===enabled)return;
    this.invalidate(id);
    entry.enabled=enabled;
    entry.state=enabled?'installed':'disabled';
  }

  invalidate(id:string){
    const entry=this.entries.get(id);
    if(!entry||entry.state==='incompatible')return;
    entry.activity.abort();
    entry.activity=new AbortController();
    entry.adapter?.shutdown?.();
    entry.adapter=undefined;
    entry.loading=undefined;
    entry.active=0;
    entry.issue=undefined;
    entry.state=entry.enabled?'installed':'disabled';
  }

  close(){for(const id of this.entries.keys())this.invalidate(id);}

  private entry(id:string):Entry{
    const found=this.entries.get(id);
    if(!found)throw new PluginError('invalid','This plugin is unavailable.');
    const issue=compatibility(found.manifest,this.platform,this.orbitVersion);
    if(issue)throw new PluginError('incompatible',issue);
    return found;
  }

  private load(entry:Entry,signal:AbortSignal):Promise<ProviderAdapter>{
    if(entry.adapter)return Promise.resolve(entry.adapter);
    if(entry.loading)return entry.loading;
    const generation=entry.activity;
    entry.state='initializing';
    const initializing=Promise.resolve().then(()=>{
      for(const id of entry.manifest.dependencies){
        if(!this.entry(id).enabled)throw new PluginError('unavailable','Enable this plugin’s dependencies first.');
      }
      return entry.initialize();
    });
    void initializing.then(adapter=>{
      if(signal.aborted||entry.activity!==generation)adapter.shutdown?.();
    }).catch(()=>{});
    entry.loading=abortable(initializing,signal).then(adapter=>{
      entry.adapter=adapter;
      entry.state='ready';
      return adapter;
    }).finally(()=>{
      if(entry.activity===generation)entry.loading=undefined;
    });
    return entry.loading;
  }

  async run<T>(id:string,capability:Capability,signal:AbortSignal,operation:(adapter:ProviderAdapter,signal:AbortSignal)=>Promise<T>){
    const entry=this.entry(id);
    if(!entry.enabled)throw new PluginError('disabled','Enable this plugin in Settings first.');
    if(!entry.manifest.capabilities.includes(capability))throw new PluginError('unsupported','This plugin does not support this operation.');
    const generation=entry.activity;
    const scoped=AbortSignal.any([generation.signal,signal,AbortSignal.timeout(10_000)]);
    try{
      scoped.throwIfAborted();
      const adapter=await abortable(this.load(entry,AbortSignal.any([generation.signal,AbortSignal.timeout(4000)])),scoped);
      scoped.throwIfAborted();
      entry.active++;
      entry.state='active';
      try{
        const value=await abortable(Promise.resolve().then(()=>operation(adapter,scoped)),scoped);
        entry.issue=undefined;
        return value;
      }finally{
        if(entry.activity===generation&&--entry.active===0)entry.state='suspended';
      }
    }catch(error){
      const issue=pluginIssue(error);
      if(entry.activity===generation&&entry.state!=='active'&&issue.code!=='cancelled'){
        entry.state='error';
        entry.issue=issue.message;
      }
      throw issue;
    }
  }

  async page(id:string,operation:'browse'|'search',query:BrowseRequest,signal:AbortSignal):Promise<MediaPage>{
    return this.run(id,operation,signal,async(adapter,scope)=>{
      const limit=Math.min(50,Math.max(1,Number.isSafeInteger(query.limit)?query.limit!:30));
      if(query.offset!==undefined&&(!Number.isSafeInteger(query.offset)||query.offset<0||query.offset>20_000))
        throw new PluginError('invalid','This page is unavailable.');
      if(query.text!==undefined&&(typeof query.text!=='string'||query.text.length>160))
        throw new PluginError('invalid','Enter a shorter search query.');
      const result=await adapter[operation]?.({...query,limit},scope);
      if(!result||!Array.isArray(result.items)||result.items.length>limit)
        throw new PluginError('response','The provider returned an invalid page.');
      return {items:result.items.flatMap(row=>cleanMedia(row)??[]),
        next:Number.isSafeInteger(result.next)&&result.next!>(query.offset??0)&&result.next!<=20_000?result.next:undefined};
    });
  }

  async search(targets:SearchTarget[],text:string,signal:AbortSignal,onBatch:(items:SearchResult[],issue?:string)=>void){
    const matches=new Map<string,SearchResult>();
    const pending=targets.slice(0,20);
    const worker=async()=>{
      while(pending.length&&!signal.aborted){
        const target=pending.shift()!;
        try{
          const page=await this.page(target.plugin,'search',{connection:target.connection,text},signal);
          if(signal.aborted)return;
          const batch=new Set<SearchResult>();
          for(const record of page.items){
            const origin=JSON.stringify([target.plugin,target.connection]);
            const identity=mediaIdentity(record,origin);
            const match=matches.get(identity)??{record,sources:[]};
            if(!match.sources.some(source=>source.plugin===target.plugin&&source.connection===target.connection&&source.key===record.key))
              match.sources.push({...target,key:record.key});
            matches.set(identity,match);
            batch.add(match);
          }
          if(batch.size)onBatch([...batch].map(match=>({...match,sources:[...match.sources]})));
        }catch(error){
          if(!signal.aborted)onBatch([],pluginIssue(error).message);
        }
      }
    };
    await Promise.all(Array.from({length:Math.min(3,pending.length)},worker));
    return [...matches.values()];
  }
}
