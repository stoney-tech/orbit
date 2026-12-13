import assert from 'node:assert/strict';
import test from 'node:test';
import {readStartup,recordStartupDestination,setStartupMode,startupDestination,startupRouteDestination} from '../app/startup-preferences.ts';

test('the previous workspace is restored and more specific preferences remain compatible', () => {
 const saved = new Map([['orbit-startup-v1',JSON.stringify({mode:'last',lastWorkspace:'stream'})]]);
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
  getItem:key => saved.get(key) ?? null,
  setItem:(key,value) => saved.set(key,value),
 }});
 assert.equal(startupDestination().href,'/stream');
 recordStartupDestination('watchlist');
 assert.equal(startupDestination().href,'/stream?view=watchlist');
 assert.equal(JSON.parse(saved.get('orbit-startup-v1')).lastWorkspace,'stream');
 setStartupMode('library');
 recordStartupDestination('movie');
 assert.equal(startupDestination().href,'/music?view=library');
 assert.deepEqual(readStartup(),{mode:'library',lastDestination:'movie'});
 setStartupMode('last');
 assert.equal(startupDestination().href,'/stream?view=movies');
 saved.set('orbit-startup-v1','{"mode":"constructor","lastWorkspace":"invalid"}');
 assert.equal(startupDestination().href,'/music');
});

test('setup and settings paths never replace the last media destination', () => {
 assert.equal(startupRouteDestination('/stream/setup',''),null);
 assert.equal(startupRouteDestination('/settings',''),null);
 assert.equal(startupRouteDestination('/stream','?view=shows'),'tv');
 assert.equal(startupRouteDestination('/stream','?view=downloads'),'watchlist');
 assert.equal(startupRouteDestination('/music','?view=playing'),'playing');
});
