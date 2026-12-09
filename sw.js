const CACHE = 'laeseraket-shell-v6';
const SHELL = [
  '/',
  '/css/app.css',
  '/css/celebrate.css',
  '/css/home.css',
  '/css/journey.css',
  '/css/kit.css',
  '/css/shelf.css',
  '/css/stats.css',
  '/fonts/atkinson-hyperlegible-400-latin-ext.woff2',
  '/fonts/atkinson-hyperlegible-400-latin.woff2',
  '/fonts/atkinson-hyperlegible-700-latin-ext.woff2',
  '/fonts/atkinson-hyperlegible-700-latin.woff2',
  '/fonts/fredoka-latin-ext.woff2',
  '/fonts/fredoka-latin.woff2',
  '/icons/icon.svg',
  '/index.html',
  '/manifest.webmanifest',
  '/src/changes.js',
  '/src/config.js',
  '/src/derive.js',
  '/src/legacy.js',
  '/src/scene/camera.js',
  '/src/scene/effects.js',
  '/src/scene/goalshow.js',
  '/src/scene/materials.js',
  '/src/scene/planets.js',
  '/src/scene/ride.js',
  '/src/scene/rocket.js',
  '/src/scene/route.js',
  '/src/scene/scene.css',
  '/src/scene/scene.js',
  '/src/scene/sky.js',
  '/src/scene/textures.js',
  '/src/state.js',
  '/src/store.js',
  '/src/sync.js',
  '/src/ui/actions.js',
  '/src/ui/admin-backup.js',
  '/src/ui/admin-text.js',
  '/src/ui/admin.js',
  '/src/ui/badge-text.js',
  '/src/ui/celebrate-acts.js',
  '/src/ui/celebrate-plan.js',
  '/src/ui/celebrate.js',
  '/src/ui/dom.js',
  '/src/ui/fx.js',
  '/src/ui/home-add.js',
  '/src/ui/home-hero.js',
  '/src/ui/home-log.js',
  '/src/ui/home-logic.js',
  '/src/ui/home-people.js',
  '/src/ui/home.js',
  '/src/ui/journey.js',
  '/src/ui/kit.js',
  '/src/ui/main.js',
  '/src/ui/notice.js',
  '/src/ui/prefs.js',
  '/src/ui/router.js',
  '/src/ui/sheets.js',
  '/src/ui/shelf-sheets.js',
  '/src/ui/shelf-words.js',
  '/src/ui/shelf.js',
  '/src/ui/stats-chart.js',
  '/src/ui/stats-sections.js',
  '/src/ui/stats-text.js',
  '/src/ui/stats.js',
  '/src/ui/welcome.js',
  '/vendor/three/three.module.min.js'
];

// Hele skallen hentes, før den nye version tager over. Mangler bare én fil, bliver den gamle version stående.
self.addEventListener('install', event => event.waitUntil(
  caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting())
));

self.addEventListener('activate', event => event.waitUntil(
  caches.keys()
    .then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
    .then(() => self.clients.claim())
));

// Nettet først, så en ny udgave altid slår igennem. Uden net svarer den gemte skal.
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).pathname.startsWith('/api/')) return;
  event.respondWith(
    fetch(request)
      .then(response => {
        // Kun gode svar gemmes: en fejlside må aldrig skrive oven i en fil, der virker uden net.
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put(request, copy)).catch(() => {});
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        // Kun sidevisninger falder tilbage på forsiden — et modul må aldrig få HTML til svar.
        return request.mode === 'navigate' ? caches.match('/index.html') : Response.error();
      })
  );
});
