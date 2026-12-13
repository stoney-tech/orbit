// Only the public offline player shell is cached here. Explicit song copies live in IndexedDB.
const CACHE='orbit-shell-v4',OFFLINE_CACHE='orbit-offline-player-v1',OFFLINE=['/offline-player.html','/offline-player.js','/offline-player.css','/orbit-offline-store.js'];
self.addEventListener('install',event=>{event.waitUntil(Promise.all([caches.open(CACHE).then(cache=>cache.addAll(['/offline.html','/orbit-brand-96.png'])),caches.open(OFFLINE_CACHE).then(cache=>cache.addAll(OFFLINE))]).then(()=>self.skipWaiting()));});
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url);if(event.request.method==='GET'&&url.origin===self.location.origin&&OFFLINE.includes(url.pathname)){event.respondWith(caches.open(OFFLINE_CACHE).then(async cache=>(await cache.match(url.pathname))||fetch(event.request)));return;}
 if(event.request.method==='GET'&&url.origin===self.location.origin&&url.pathname==='/orbit-brand-96.png'){event.respondWith(caches.open(CACHE).then(async cache=>(await cache.match(url.pathname))||fetch(event.request)));return;}
 if(event.request.mode==='navigate')event.respondWith(fetch(event.request).catch(async()=>await caches.match('/offline-player.html')||(await caches.open(CACHE)).match('/offline.html')));
});
