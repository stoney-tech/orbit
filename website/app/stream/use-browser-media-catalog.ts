'use client';

import {useEffect,useRef,useState} from 'react';
import {browserProviderCooldowns,fetchEnabledBrowserMediaProvider,observeBrowserMediaProviders,readBrowserMediaProviders} from '../../lib/browser-media-providers';
import {createBrowserCatalogueSync,type BrowserCatalogue} from '../../lib/browser-catalogue-sync';
import type {ManualMediaProvider} from '../../lib/manual-media-provider';

type State = BrowserCatalogue & {search?:string;source?:ManualMediaProvider[]};
const empty: State = {items:[],loading:false,errors:[],more:false};

export function useBrowserMediaCatalog(query: string) {
 const [providers,setProviders] = useState<ManualMediaProvider[]>([]);
 const [state,setState] = useState<State>(empty);
 const controller = useRef<ReturnType<typeof createBrowserCatalogueSync>|null>(null);
 const search = query.trim();
 useEffect(() => {
  const refresh = () => setProviders(readBrowserMediaProviders().filter(profile => profile.enabled !== false)
   .sort((a,b) => (a.priority ?? 100)-(b.priority ?? 100)));
  refresh();
  return observeBrowserMediaProviders(refresh);
 },[]);
 useEffect(() => {
  let timer:number|undefined;
  const now = Date.now();
  for (const [origin,retryAt] of browserProviderCooldowns) if (retryAt <= now) browserProviderCooldowns.delete(origin);
  const sync = createBrowserCatalogueSync({
   profiles:providers,query:search,transport:fetchEnabledBrowserMediaProvider,cooldowns:browserProviderCooldowns,
   publish:next => setState({...next,search,source:providers}),
   now:Date.now,schedule:(task,delay) => {timer = window.setTimeout(task,delay);},
   clearSchedule:() => {if (timer !== undefined) window.clearTimeout(timer);},
  });
  const active = () => sync.setVisible(!document.hidden);
  controller.current = sync;
  active();
  document.addEventListener('visibilitychange',active);
  return () => {
   document.removeEventListener('visibilitychange',active);
   controller.current = null;
   sync.dispose();
  };
 },[providers,search]);

 const fresh = state.search === search && state.source === providers;
 const current = fresh ? state : {...empty,loading:providers.length > 0};
 return {...current,configured:providers.length > 0,loadMore:() => {if (fresh) controller.current?.loadMore();}};
}
