export const startupDestinations = {
 music:{label:'Music dashboard',href:'/music',workspace:'music'},
 library:{label:'Music library',href:'/music?view=library',workspace:'music'},
 stream:{label:'Stream dashboard',href:'/stream',workspace:'stream'},
 movie:{label:'Movies',href:'/stream?view=movies',workspace:'stream'},
 tv:{label:'TV Shows',href:'/stream?view=shows',workspace:'stream'},
 watchlist:{label:'Watchlist',href:'/stream?view=watchlist',workspace:'stream'},
 playing:{label:'Now Playing (when available)',href:'/music?view=playing',workspace:'music'},
} as const;

export type StartupDestination = keyof typeof startupDestinations;
export type StartupMode = StartupDestination | 'last';
type StartupPreferences = {mode:StartupMode;lastDestination:StartupDestination|null};
const startupKey = 'orbit-startup-v1';
let tabPreference:StartupPreferences = {mode:'last',lastDestination:null};
let temporaryPreference = false;

function isDestination(value:unknown):value is StartupDestination {
 return typeof value === 'string' && Object.hasOwn(startupDestinations,value);
}

export function readStartup():StartupPreferences {
 if (temporaryPreference) return tabPreference;
 try {
  const value = JSON.parse(localStorage.getItem(startupKey) || 'null');
  if (!value || typeof value !== 'object') return tabPreference;
  const legacyDestination = value.lastWorkspace === 'music' || value.lastWorkspace === 'stream' ? value.lastWorkspace : null;
  return {
   mode:isDestination(value.mode) ? value.mode : 'last',
   lastDestination:isDestination(value.lastDestination) ? value.lastDestination : legacyDestination,
  };
 } catch {return tabPreference;}
}

function saveStartup(value:StartupPreferences):boolean {
 tabPreference = value;
 try {
  // Preserve the original workspace field for earlier app releases.
  const lastWorkspace = value.lastDestination ? startupDestinations[value.lastDestination].workspace : null;
  localStorage.setItem(startupKey,JSON.stringify({...value,lastWorkspace}));
  temporaryPreference = false;
  return true;
 } catch {temporaryPreference = true;return false;}
}

export function setStartupMode(mode:StartupMode):boolean {
 return saveStartup({...readStartup(),mode});
}

export function recordStartupDestination(destination:StartupDestination):void {
 const preference = readStartup();
 if (destination !== preference.lastDestination) saveStartup({...preference,lastDestination:destination});
}

export function startupDestination(preference = readStartup()) {
 return startupDestinations[preference.mode === 'last' ? preference.lastDestination ?? 'music' : preference.mode];
}

export function startupRouteDestination(pathname:string,search:string):StartupDestination|null {
 const view = new URLSearchParams(search).get('view');
 if (pathname === '/music') return view === 'library' ? 'library' : view === 'playing' ? 'playing' : 'music';
 if (pathname === '/stream') {
  if (view === 'movies') return 'movie';
  if (view === 'shows') return 'tv';
  if (view === 'watchlist' || view === 'downloads') return 'watchlist';
  return 'stream';
 }
 return null;
}
