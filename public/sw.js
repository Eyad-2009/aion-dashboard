// Personal Command Center — Lightweight PWA Service Worker
// Caches static UI shell for instant launch; strictly network-only for all /api/* routes.
const CACHE = 'aion-static-v15';
const ASSETS = [
  '/',
  '/index.html',
  '/style.css',
  '/themes.css',
  '/feedback.js',
  '/foods-catalog.js',
  '/dashboard.js',
  '/particle-clouds.js',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Strictly network-only for all /api/* requests (Supabase data & auth never stale)
  if (url.pathname.startsWith('/api/')) return;
  if (url.origin !== self.location.origin) return;

  // Stale-while-revalidate for static UI assets
  event.respondWith(
    caches.open(CACHE).then(async cache => {
      const cached = await cache.match(req);
      const net = fetch(req).then(res => {
        if (res && res.ok && res.type === 'basic') cache.put(req, res.clone());
        return res;
      }).catch(() => cached);
      return cached || net;
    })
  );
});
