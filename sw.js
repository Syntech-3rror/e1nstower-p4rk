/* Keeps the app itself on the phone. Lookups always go to the network and are never cached. */
const SHELL = 'shell-1';
const FILES = ['./', 'style.css', 'app.js', 'manifest.webmanifest', 'fonts/dohyeon.woff2', 'icons/icon-192.png',
  'ocr/worker.js', 'ocr/ort.wasm.min.js', 'ocr/ort-wasm-simd-threaded.mjs'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  // The recognition files ("ocr-…") are managed by app.js.
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('shell-') && k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const key = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith((async () => {
    const cache = await caches.open(SHELL), saved = await cache.match(key, { ignoreSearch: true });
    if (!saved) return fetch(e.request);
    // Newest version when the network answers quickly, otherwise the saved one.
    const fresh = fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) cache.put(key, r.clone()); return r.ok ? r : saved; });
    e.waitUntil(fresh.catch(() => {}));
    return Promise.race([fresh.catch(() => saved), new Promise(ok => setTimeout(ok, 2500, saved))]).then(r => r.clone());
  })());
});
