// Makes the app installable (WebAPK fullscreen), always up to date, and usable offline.
// - Pages: network first, falling back to the saved copy when offline or very slow.
// - Files with ?v=: saved copy first. Bump ?v= in index.html whenever app.js or styles.css
//   changes, otherwise phones keep the old file. Each page therefore always gets the
//   script and styles it was built with, never a mix of versions.
// - The in-app "force update" button fetches with cache: 'reload', which skips saved copies.
const CACHE = 'app-files-v2';
const SLOW_NETWORK_MS = 4000;

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function fetchAndSave(req) {
  const resp = await fetch(req, { cache: 'no-cache' });
  if (resp.ok) {
    const copy = resp.clone();
    try {
      const cache = await caches.open(CACHE);
      await cache.put(req.url, copy);
    } catch {
      // Storage full: the page still works online
    }
  }
  return resp;
}

async function respond(req, network) {
  const saved = await caches.match(req.url);
  if (!saved) return network();
  if (req.cache !== 'reload' && new URL(req.url).searchParams.has('v')) return saved;
  const slow = new Promise((resolve) => setTimeout(() => resolve(saved), SLOW_NETWORK_MS));
  const fresh = network().catch(() => saved);
  return req.cache === 'reload' && req.mode !== 'navigate' ? network() : Promise.race([fresh, slow]);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  let pending;
  const network = () => (pending ||= fetchAndSave(req));
  event.respondWith(respond(req, network));
});
