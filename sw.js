// Appens service worker: hele appen ("skallen", se scripts/shell.mjs) i én udgave ad gangen.
//
// Cachenavnet stemples af scripts/build.mjs (og af dev-serveren) med et fingeraftryk af hele
// appen; samme aftryk står i <html data-build> på forsiden. Én udgave, én cache, ét navn:
//  - Skallens filer kommer altid fra denne udgaves egen cache, så en indlæsning aldrig blander
//    gamle og nye filer, og appen åbner med det samme, også når nettet hænger. Nettet bruges kun,
//    hvis browseren har smidt en fil ud af cachen — og så kun i NETWORK_WAIT.
//  - Installationen er alt eller intet, hentet frisk forbi browserens HTTP-cache. Fejler blot én
//    fil, står den gamle udgave og dens cache præcis som før.
//  - En ny udgave venter, til siden beder den tage over (src/ui/update.js gør det, når intet barn
//    er midt i noget). Den sletter så alle andre cacher — også den gamle apps — og tager over.
//  - Uden aftryk (kildetræet serveret råt af en anden server) gemmes intet, og alt går til nettet.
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
  '/src/boot.js',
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
  '/src/ui/update.js',
  '/src/ui/welcome.js',
  '/vendor/three/three.module.min.js'
];

const STAMPED = /-[0-9a-f]{10}$/.test(CACHE);
const BUILD = STAMPED ? CACHE.slice(-10) : '';
const NETWORK_WAIT = 4000;
const FILES = new Set(SHELL);
const PAGE = '/index.html';

// Alle filer hentes, før noget skrives: fejler én, oprettes cachen slet ikke.
async function precache() {
  const responses = await Promise.all(SHELL.map(async url => {
    const response = await fetch(new Request(url, { cache: 'reload' }));
    if (!response.ok || response.type !== 'basic') throw new Error(`${url} kunne ikke hentes (${response.status})`);
    // Indholdet læses med det samme: et ulæst svar holder sin forbindelse optaget, og browseren har
    // kun nogle få pr. server. Den nye kopi bærer heller ikke en omdirigering med sig (det må et svar
    // på en sidevisning ikke).
    return new Response(await response.blob(), { status: response.status, statusText: response.statusText, headers: response.headers });
  }));
  const cache = await caches.open(CACHE);
  try {
    await Promise.all(SHELL.map((url, index) => cache.put(url, responses[index])));
  } catch (error) {
    // Fx fuldt lager: hellere ingen ny udgave end en halv.
    await caches.delete(CACHE);
    throw error;
  }
}

self.addEventListener('install', event => {
  if (STAMPED) event.waitUntil(precache());
});

// Siden siger til, når det er sikkert (se src/ui/update.js og src/boot.js). Før det spørger den,
// hvilken udgave den ventende service worker serverer, så den ved, om den selv skal genindlæses.
self.addEventListener('message', event => {
  if (event.data?.type === 'take-over') self.skipWaiting();
  if (event.data?.type === 'build') event.ports[0]?.postMessage({ build: BUILD });
});

self.addEventListener('activate', event => event.waitUntil(
  caches.keys()
    .then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
    .then(() => self.clients.claim())
));

// Nettet, men aldrig længere end NETWORK_WAIT: en forbindelse, der hænger, må ikke holde appen tilbage.
function network(request) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NETWORK_WAIT);
  return fetch(request, { signal: controller.signal }).finally(() => clearTimeout(timer));
}

async function fromShell(url, request) {
  const cached = await caches.match(url, { cacheName: CACHE });
  if (cached) return cached;
  // Kun hvis browseren har ryddet cachen. Svaret gemmes ikke: cachen er udgavens, ikke nettets.
  return network(request);
}

// Uden for skallen (fx /dev/*.html) går alt til nettet; alt andet end sidevisninger røres slet ikke
// og fejler som en almindelig netværksfejl — et modul må aldrig få HTML til svar. En sidevisning
// uden net får forsiden.
async function outside(request) {
  try {
    return await fetch(request);
  } catch (error) {
    const page = request.mode === 'navigate' ? await caches.match(PAGE, { cacheName: CACHE }) : null;
    if (page) return page;
    throw error;
  }
}

self.addEventListener('fetch', event => {
  if (!STAMPED) return;
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate' && (url.pathname === '/' || url.pathname === PAGE)) {
    event.respondWith(fromShell(PAGE, request));
  } else if (FILES.has(url.pathname)) {
    event.respondWith(fromShell(url.pathname, request));
  } else if (request.mode === 'navigate') {
    event.respondWith(outside(request));
  }
});
