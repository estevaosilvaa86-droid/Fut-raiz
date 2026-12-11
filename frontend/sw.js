// FUT-RAIZ: cache exclusivo da interface offline da quadra.
const CACHE = 'futraiz-live-v6';
const ASSETS = ['/live.html', '/live.js', '/style.css', '/navigation.css'];
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(ASSETS.map(path => new Request(path, {cache: 'reload'})));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (/^futraiz-live-v\d+$/.test(key) && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  const offlineAsset = ASSETS.includes(url.pathname);
  const profileAsset = ['/profile.html','/profile.js','/profile.css','/ranks.css'].includes(url.pathname) || url.pathname.startsWith('/assets/ranks/');
  if (!offlineAsset && !profileAsset && request.mode !== 'navigate') return;
  event.respondWith((async () => {
    try {
      return await fetch(request, {cache: 'no-store'});
    } catch (error) {
      if (offlineAsset) {
        const cached = await (await caches.open(CACHE)).match(url.pathname);
        if (cached) return cached;
      }
      throw error;
    }
  })());
});
