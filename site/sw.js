const prefix='layaider-desktop-'+new URL(self.registration.scope).pathname+'-';
const cacheName=prefix+'__RELEASE__';
const files=['./','index.html','desktop.js','desktop.css','manifest.json','icon-192.png','icon-512.png','palette.js','colours.js','colours.css','type.css','guidance.js','controls.js','controls.css'];
self.addEventListener('install',e=>e.waitUntil(caches.open(cacheName).then(cache=>cache.addAll(files.map(f=>new Request(new URL(f,self.registration.scope),{cache:"reload"}))))));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith(prefix)&&k!==cacheName).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('message',e=>{if(e.data==='apply-update')e.waitUntil(self.skipWaiting())});
self.addEventListener('fetch',e=>{
  if(e.request.mode==='navigate'&&[self.registration.scope,self.registration.scope+'index.html'].includes(e.request.url.split(/[?#]/)[0])){
    e.respondWith(caches.open(cacheName).then(async c=>(await c.match('./'))||fetch(e.request)));return;
  }
  if(e.request.method!=='GET'||!files.some(f=>new URL(f,self.registration.scope).href===e.request.url))return;
  e.respondWith(caches.open(cacheName).then(async c=>(await c.match(e.request))||fetch(e.request)));
});
