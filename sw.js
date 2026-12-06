// キヴォトス検定 オフライン用キャッシュ。ページは常に最新を取りに行き（ブラウザのキャッシュも使わない）、圏外のときだけ保存版を使う
const CACHE='kq-v58';
const CORE=['./','index.html','firebase-config.js','firebase-shim.js','manifest.webmanifest','icon-192.png','icon-512.png','apple-touch-icon.png','icon.svg','icon-maskable-192.png','icon-maskable-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(CORE)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin)return; // Firebase などはそのまま
  const fresh=e.request.mode==='navigate'||/\.(html|js|webmanifest)$/.test(u.pathname)||u.pathname.endsWith('/');
  e.respondWith(fetch(fresh?new Request(e.request,{cache:'no-cache'}):e.request).then(r=>{if(r.ok){const cp=r.clone();caches.open(CACHE).then(c=>c.put(e.request,cp))}return r}).catch(()=>caches.match(e.request).then(m=>m||caches.match('index.html'))));
});
