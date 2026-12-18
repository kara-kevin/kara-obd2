/* Kara · OBD2 — service worker. Cachea el shell de la app para abrir sin internet.
 * No cachea Supabase: los datos van a localStorage y se suben cuando hay red.
 * Sube CACHE_NAME en cada versión para que los usuarios reciban el shell nuevo.
 */
const CACHE_NAME = 'kara-obd2-v6';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './config.js',
  './obd.js',
  './dtc-codes.js',
  './diagnostics.js',
  './telemetry.js',
  './coding.js',
  './modules.js',
  './live.js',
  './demo.js',
  './app.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin.includes('supabase.co')) return; // siempre red
  if (event.request.method === 'GET' && url.origin === self.location.origin) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        const network = fetch(event.request).then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return resp;
        }).catch(() => cached);
        return cached || network;
      })
    );
  }
});
