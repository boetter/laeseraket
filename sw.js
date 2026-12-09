const CACHE = 'laeseraket-shell-v5';
const SHELL = [
  '/',
  '/app.js',
  '/fonts/atkinson-hyperlegible-400-latin-ext.woff2',
  '/fonts/atkinson-hyperlegible-400-latin.woff2',
  '/fonts/atkinson-hyperlegible-700-latin-ext.woff2',
  '/fonts/atkinson-hyperlegible-700-latin.woff2',
  '/fonts/fredoka-latin-ext.woff2',
  '/fonts/fredoka-latin.woff2',
  '/icons/icon.svg',
  '/index.html',
  '/manifest.webmanifest',
  '/src/config.js',
  '/src/legacy.js',
  '/src/state.js',
  '/src/store.js',
  '/src/sync.js',
  '/styles.css'
];
self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim())));
self.addEventListener('fetch', event => { if (event.request.method !== 'GET' || new URL(event.request.url).pathname.startsWith('/api/')) return; event.respondWith(fetch(event.request).then(response => { const copy = response.clone(); caches.open(CACHE).then(cache => cache.put(event.request, copy)); return response; }).catch(() => caches.match(event.request).then(response => response || caches.match('/index.html')))); });
