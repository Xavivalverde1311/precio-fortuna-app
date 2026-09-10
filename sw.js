/* Precio Fortuna SW v2
 * - Network-first para /api/ (siempre datos frescos)
 * - Cache-first con refresh en background para estaticos
 * - Purga automatica de caches antiguos al activar
 */
const CACHE_NAME = 'precio-fortuna-v2';
const STATIC_ASSETS = [
  '/manifest.json',
  '/css/app.css?v=1',
  '/js/utils/html.js?v=1',
  '/js/api.js?v=2',
  '/js/calc.js?v=1',
  '/js/price.js?v=1',
  '/js/history.js?v=1',
  '/js/app.js?v=2',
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

  if (url.pathname === '/env.js' || url.pathname === '/session.js' || url.pathname.startsWith('/auth/')) {
    event.respondWith(fetch(req));
    return;
  }

  // El shell protegido no se cachea: cada apertura necesita permiso vigente.
  if (req.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html') {
    event.respondWith(fetch(req).catch(() => new Response(
      'Sin conexion. Vuelve a intentarlo cuando recuperes internet.',
      { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } },
    )));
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
