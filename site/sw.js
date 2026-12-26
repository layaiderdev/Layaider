const prefix='layaider-desktop-'+new URL(self.registration.scope).pathname+'-';
const cacheName=prefix+'__RELEASE__';
const files=['./','index.html','desktop.js','desktop.css','manifest.json','icon-192.png','icon-512.png','palette.js','colours.js','colours.css','type.css'];
self.addEventListener('install',e=>e.waitUntil(caches.open(cacheName).then(cache=>cache.addAll(files))));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith(prefix)&&k!==cacheName).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET'||!files.some(f=>new URL(f,self.registration.scope).href===e.request.url))return;
  e.respondWith(caches.open(cacheName).then(async c=>(await c.match(e.request))||fetch(e.request)));
});
