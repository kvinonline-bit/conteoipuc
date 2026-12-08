const CACHE_NAME = 'asistencia-iglesia-v6';
const ASSETS = [
  './',
  './index.html',
  './app.js',
  './manifest.json'
  // Si agregas un logo local (ej. './logo.png'), agrégalo aquí con coma arriba para soporte offline
];

self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS))
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  event.respondWith(
    caches.match(event.request).then(cached => cached || fetch(event.request))
  );
});
