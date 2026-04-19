/* Precio Fortuna SW v1
 * - Network-first para /api/ (siempre datos frescos)
 * - Cache-first con refresh en background para estaticos
 * - Purga automatica de caches antiguos al activar
 */
const CACHE_NAME = 'precio-fortuna-v1';
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/css/app.css?v=1',
  '/js/utils/html.js?v=1',
  '/js/api.js?v=1',
  '/js/calc.js?v=1',
  '/js/price.js?v=1',
  '/js/history.js?v=1',
  '/js/app.js?v=1',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      cache.addAll(STATIC_ASSETS).catch(() => null),
    ),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.map((k) => (k !== CACHE_NAME ? caches.delete(k) : null))),
    ).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Ignora origenes externos
  if (url.origin !== self.location.origin) return;

  // API: network-first, sin cache. Offline responde con JSON de error.
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(req).catch(() =>
        new Response(JSON.stringify({ error: 'offline' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    return;
  }

  // env.js: SIEMPRE fresh (contiene la API key del server)
  if (url.pathname === '/env.js') {
    event.respondWith(fetch(req).catch(() => new Response('window.__ENV__={};')));
    return;
  }

  // Static: cache-first con revalidacion en background.
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(req);
      const fetchAndStore = fetch(req).then((res) => {
        if (res && res.ok) cache.put(req, res.clone());
        return res;
      }).catch(() => cached);
      return cached || fetchAndStore;
    }),
  );
});
