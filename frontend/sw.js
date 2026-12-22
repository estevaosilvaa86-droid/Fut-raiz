// Rede primeiro. Sem internet, a quadra ao vivo abre do cache para o admin continuar registrando a partida.
const CACHE = 'futraiz-live-v31';
const ASSETS = ['/live.html', '/js/live.js',
  '/js/live/state.js', '/js/live/engine.js', '/js/live/sync.js', '/js/live/dom.js',
  '/js/live/effects.js', '/js/live/dialogs.js', '/js/live/setup.js', '/js/live/board.js',
  '/js/ui.js', '/js/metrics.js', '/js/share-card.js', '/js/theme.js',
  '/css/tokens.css', '/css/ui.css', '/css/pages.css', '/css/live.css',
  '/login.html', '/js/login.js', '/manifest.webmanifest', '/assets/icons.svg',
  '/assets/fr-180.png', '/assets/fr-192.png', '/assets/fr-512.png'];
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
  const profileAsset = ['/profile.html', '/js/profile.js'].includes(url.pathname) || url.pathname.startsWith('/assets/ranks/');
  if (!offlineAsset && !profileAsset && request.mode !== 'navigate') return;
  event.respondWith((async () => {
    try {
      return await fetch(request, {cache: 'no-store'});
    } catch (error) {
      if (request.mode === 'navigate' && ['/', '/index.html'].includes(url.pathname)) {
        return Response.redirect(new URL('/live.html', url.origin).href);
      }
      if (offlineAsset) {
        const cached = await (await caches.open(CACHE)).match(url.pathname);
        if (cached) return cached;
      }
      throw error;
    }
  })());
});
