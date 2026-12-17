// Minimal pass-through Service Worker so Android Chrome offers true WebAPK Install (fullscreen without browser chrome)
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', () => {
  // Pass all requests straight to network so updates take effect immediately
});
