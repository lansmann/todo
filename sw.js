// Service Worker: Cache-first für App-Shell -> App läuft komplett offline
const CACHE = 'todo-v12';   // bei Änderungen hochzählen (zusammen mit APP_VERSION in app.js)
const ASSETS = [
  './', './index.html', './style.css', './app.js', './db.js', './sync.js', './config.js',
  './lib/dexie.mjs', './manifest.json',
  './icons/icon-192.png', './icons/icon-512.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  if (new URL(e.request.url).origin !== self.location.origin) return;   // Supabase-Anfragen nie cachen
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request)));
});
