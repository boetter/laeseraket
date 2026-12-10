// Appens service worker: hele appen ("skallen", se scripts/shell.mjs) i én udgave ad gangen.
//
// Cachenavnet stemples af scripts/build.mjs (og af dev-serveren) med et fingeraftryk af hele
// appen; samme aftryk står i <html data-build> på forsiden. Én udgave, én cache, ét navn:
//  - Skallens filer kommer altid fra denne udgaves egen cache, så en indlæsning aldrig blander
//    gamle og nye filer, og appen åbner med det samme, også når nettet hænger. Cachen bruges kun,
//    når den er hel (seglet SEAL er skrevet sidst). Er den ikke det — browseren har ryddet den —
//    går alt til nettet, højst i NETWORK_WAIT, mens cachen fyldes igen i baggrunden.
//  - Installationen er alt eller intet, hentet frisk forbi browserens HTTP-cache. Hver fil skal
//    ligne det, den er, og serveren skal stadig servere denne udgave, når den sidste fil er kommet.
//    Fejler blot én ting, skrives intet, og den gamle udgave og dens cache står præcis som før.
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
const PAGES = ['/', PAGE];
// Skrives sidst i cachen, når alle skallens filer ligger der. Uden seglet er cachen ikke hel — fx
// fordi en service worker blev stoppet midt i skrivningen — og så bruges den slet ikke.
const SEAL = '/.laeseraket-cachen-er-hel';

const typeOf = response => (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();

// Ligner svaret det, filen er? En portal på et hotel-wi-fi svarer 200 med sin loginside på alt.
// Et modul må komme med hver type, en browser kører et modul med; ellers kunne en vært, der
// virker i alle browsere, aldrig få en ny udgave installeret. Skrifter, ikon og manifest har ingen
// fast type (værten sender manifestet som octet-stream).
const SCRIPT = /^(application|text)\/(x-)?(javascript|ecmascript)$/;
function looksRight(url, type) {
  if (url.endsWith('.js')) return SCRIPT.test(type);
  if (url.endsWith('.css')) return type === 'text/css';
  return PAGES.includes(url) || type !== 'text/html';
}

// Én fil fra nettet, forbi browserens HTTP-cache og læst helt. Indholdet læses med det samme: et
// ulæst svar holder sin forbindelse optaget, og browseren har kun nogle få pr. server. Den nye kopi
// bærer heller ikke en omdirigering med sig (det må et svar på en sidevisning ikke).
async function download(url) {
  const response = await fetch(new Request(url, { cache: 'reload' }));
  if (!response.ok || response.type !== 'basic') throw new Error(`${url} kunne ikke hentes (${response.status})`);
  if (!looksRight(url, typeOf(response))) throw new Error(`${url} kom tilbage som ${typeOf(response) || 'ukendt'}`);
  return new Response(await response.blob(), { status: response.status, statusText: response.statusText, headers: response.headers });
}

// Udgaven i <html data-build>, med eller uden anførselstegn: et værktøj, der skriver filen om uden
// at ændre dens mening, må aldrig kunne stoppe alle fremtidige udgaver.
const pageBuild = html => html.match(/<html\b[^>]*?\bdata-build=["']?([0-9a-f]+)/)?.[1] ?? null;

// Hele skallen, hentet og efterprøvet, men endnu ikke skrevet. Først når den sidste fil er kommet,
// spørges serveren, om den stadig serverer denne udgave: en ny udgave, der blev lagt op undervejs,
// ville ellers give en cache med filer fra to udgaver under ét navn. En udgivelse skifter alt på
// én gang, så var udgaven vores, da sw.js blev hentet, og er den det stadig nu, var den det også
// imellem. moved: serveren har fået en anden udgave.
async function fetchShell() {
  const responses = await Promise.all(SHELL.map(download));
  const worker = await (await download('/sw.js')).text();
  const pages = await Promise.all(PAGES.map(url => responses[SHELL.indexOf(url)].clone().text()));
  // Cachenavnet med sine ti tegn er entydigt nok — uanset hvilke anførselstegn der står om det.
  if (!worker.includes(CACHE) || pages.some(html => pageBuild(html) !== BUILD)) {
    throw Object.assign(new Error(`serveren serverer ikke længere udgave ${BUILD}`), { moved: true });
  }
  return responses;
}

// Alle filer, så seglet. Fejler noget (fx fuldt lager), slettes det hele: hellere ingen cache end en halv.
async function store(responses) {
  await caches.delete(CACHE);
  const cache = await caches.open(CACHE);
  try {
    await Promise.all(SHELL.map((url, index) => cache.put(url, responses[index])));
    await cache.put(SEAL, new Response(BUILD));
  } catch (error) {
    await caches.delete(CACHE);
    throw error;
  }
}

self.addEventListener('install', event => {
  if (STAMPED) event.waitUntil(fetchShell().then(store));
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

// Er cachen hel? Svaret huskes: et ja, til en fil alligevel mangler; et nej, til cachen er fyldt igen.
let whole = null;
async function isWhole() {
  if (!(await caches.has(CACHE))) return false;
  const keys = await (await caches.open(CACHE)).keys();
  const urls = new Set(keys.map(request => new URL(request.url).pathname));
  return [...SHELL, SEAL].every(url => urls.has(url));
}

// En fil fra udgavens cache — men kun fra en hel cache, så en indlæsning aldrig får nogle filer fra
// en halv cache og resten fra nettet.
async function fromCache(url) {
  whole ||= isWhole().catch(() => false);
  if (!(await whole)) return undefined;
  const cached = await caches.match(url, { cacheName: CACHE });
  if (!cached) whole = null;
  return cached;
}

// Browseren kan rydde cachen og lade registreringen stå. Så fyldes den igen i baggrunden, én gang
// pr. start af service workeren, efter installationens regler. Har serveren fået en nyere udgave,
// skal den installeres i stedet. Imens går alt til nettet.
let healing = null;
async function heal() {
  const { registration } = self;
  const active = registration.active;
  try {
    const responses = await fetchShell();
    // En nyere udgave har taget over (eller venter) imens: den har sin egen cache, og en gammel
    // cache må ikke komme tilbage efter dens oprydning.
    if (registration.active !== active || registration.waiting) return;
    await store(responses);
    whole = null;
  } catch (error) {
    if (error.moved) await registration.update().catch(() => {});
  }
}

// Nettet, men aldrig længere end NETWORK_WAIT: en forbindelse, der hænger, må ikke holde appen tilbage.
function network(request) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NETWORK_WAIT);
  return fetch(request, { signal: controller.signal }).finally(() => clearTimeout(timer));
}

async function fromShell(url, request) {
  const cached = await fromCache(url);
  if (cached) return cached;
  // Kun hvis cachen ikke er hel. Svaret gemmes ikke: cachen er udgavens, ikke nettets.
  healing ||= heal();
  return network(request);
}

// Uden for skallen (fx /dev/*.html) går alt til nettet; alt andet end sidevisninger røres slet ikke
// og fejler som en almindelig netværksfejl — et modul må aldrig få HTML til svar. En sidevisning
// uden net får forsiden.
async function outside(request) {
  try {
    return await fetch(request);
  } catch (error) {
    const page = request.mode === 'navigate' ? await fromCache(PAGE) : null;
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
  let answer = null;
  if (request.mode === 'navigate' && (url.pathname === '/' || url.pathname === PAGE)) {
    answer = fromShell(PAGE, request);
  } else if (FILES.has(url.pathname)) {
    answer = fromShell(url.pathname, request);
  } else if (request.mode === 'navigate') {
    answer = outside(request);
  }
  if (!answer) return;
  event.respondWith(answer);
  // Fyldes cachen igen, holdes service workeren i live, til den er færdig.
  event.waitUntil(answer.then(() => healing, () => healing));
});
