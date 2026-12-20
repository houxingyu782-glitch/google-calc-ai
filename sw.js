// Pass-through Service Worker so Android Chrome offers true WebAPK Install (fullscreen without browser chrome).
// Every same-origin GET is revalidated with the server (cheap 304 when unchanged), so opening the
// original link always loads the latest deployed version instead of a stale HTTP-cached copy.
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
    fetch(req, { cache: 'no-cache' }).catch(() => fetch(req))
  );
});
