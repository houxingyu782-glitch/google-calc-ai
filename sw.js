// Pass-through Service Worker so Android Chrome offers true WebAPK Install (fullscreen without browser chrome).
// Every same-origin GET is revalidated with the server (cheap 304 when unchanged), so opening the
// original link always loads the latest deployed version instead of a stale HTTP-cached copy.
const OFFLINE_CACHE = 'offline-copy';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((resp) => {
        if (resp.ok) {
          const copy = resp.clone();
          event.waitUntil(caches.open(OFFLINE_CACHE).then((c) => c.put(req.url.split('?')[0], copy)).catch(() => {}));
        }
        return resp;
      })
      // Offline: fall back to the last version that loaded
      .catch(async () => (await caches.match(req.url.split('?')[0])) || Response.error())
  );
});
