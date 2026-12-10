import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { readShell, stampWorker } from '../scripts/shell.mjs';

// Service workeren (sw.js) køres her i en falsk browser: falske cacher, et falsk net og et falsk ur.
// Det, der prøves, er strategien: én udgave pr. cache, skallen altid fra cachen, installation alt
// eller intet, intet skrevet i cachen bagefter, og et skift kun, når siden beder om det.

const root = path.resolve(import.meta.dirname, '..');
const SOURCE = readFileSync(path.join(root, 'sw.js'), 'utf8');
const BUILD = '0123456789';
const ORIGIN = 'https://laeseraket.test';
const SHELL = readShell(root);

function fakeCaches() {
  const stores = new Map();
  let puts = 0;
  // stop(url): en skrivning, der aldrig bliver færdig (en service worker, der stoppes midt i den).
  let stop = () => false;
  const open = async name => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name);
    return {
      put: async (url, response) => {
        if (stop(String(url))) return new Promise(() => {});
        puts += 1;
        store.set(String(url), response);
      },
      keys: async () => [...store.keys()].map(url => new Request(new URL(url, ORIGIN)))
    };
  };
  return {
    stores,
    puts: () => puts,
    stopAt: check => { stop = check; },
    api: {
      open,
      has: async name => stores.has(name),
      keys: async () => [...stores.keys()],
      delete: async name => stores.delete(name),
      match: async (url, { cacheName } = {}) => {
        const names = cacheName ? [cacheName] : [...stores.keys()];
        for (const name of names) {
          const hit = stores.get(name)?.get(String(url));
          if (hit) return hit.clone();
        }
        return undefined;
      }
    }
  };
}

// Det, den rigtige vært sender i dag: forsiden som HTML med sin udgave, sw.js stemplet, hver fil med
// sin type (manifestet som application/octet-stream — ja, virkelig).
const TYPES = {
  '.js': 'application/javascript; charset=UTF-8',
  '.css': 'text/css; charset=UTF-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/octet-stream'
};
const isPage = url => url === '/' || url === '/index.html';
const pageBody = build => `<!doctype html>\n<html lang="da" data-build="${build}">net:/index.html`;
function served(url, build) {
  if (isPage(url)) return { body: pageBody(build), type: 'text/html; charset=UTF-8' };
  if (url === '/sw.js') return { body: stampWorker(SOURCE, build), type: TYPES['.js'] };
  return { body: `net:${url}`, type: TYPES[path.extname(url)] ?? 'application/octet-stream' };
}

// Nettet. server.build er udgaven, serveren serverer lige nu (en test kan lægge en ny op undervejs).
// behaviour(url) giver 'ok', 'hang', 'fail', et statustal eller et svar ({ body, type }) i stedet
// for serverens.
function fakeNetwork(behaviour = () => 'ok', server = { build: BUILD }) {
  const requests = [];
  const fetch = async (input, init = {}) => {
    const request = input instanceof Request ? input : new Request(new URL(input.url ?? input, ORIGIN));
    const url = new URL(request.url);
    requests.push({ path: url.pathname, cache: request.cache, signal: init.signal || null });
    // Et løfte: svaret kommer først, når testen slipper det.
    const what = await behaviour(url.pathname);
    if (what === 'fail') throw new TypeError('Failed to fetch');
    if (what === 'hang') {
      return new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
    }
    const status = typeof what === 'number' ? what : 200;
    // Svaret er det, serveren serverer, når det sendes — ikke når det blev bedt om.
    const { body, type } = typeof what === 'object' ? { ...served(url.pathname, server.build), ...what } : served(url.pathname, server.build);
    const response = new Response(body, { status, headers: type ? { 'content-type': type } : {} });
    // Svar fra samme origin er 'basic' i en browser; Node giver 'default'.
    Object.defineProperty(response, 'type', { value: 'basic' });
    return response;
  };
  return { fetch, requests, server };
}

function loadWorker({ build = BUILD, behaviour, caches = fakeCaches(), server = { build: build || BUILD } } = {}) {
  const listeners = {};
  const timers = [];
  const net = fakeNetwork(behaviour, server);
  const calls = { skipWaiting: 0, claim: 0, update: 0 };
  const registration = {
    active: { state: 'activated' },
    waiting: null,
    update: async () => { calls.update += 1; }
  };
  const self = {
    location: new URL(`${ORIGIN}/sw.js`),
    registration,
    addEventListener: (type, listener) => (listeners[type] ||= []).push(listener),
    skipWaiting: () => {
      calls.skipWaiting += 1;
      return Promise.resolve();
    },
    clients: { claim: async () => { calls.claim += 1; } }
  };
  const source = build ? stampWorker(SOURCE, build) : SOURCE;
  vm.runInNewContext(source, {
    self, caches: caches.api, fetch: net.fetch, Request: PageRequest, Response, URL, AbortController, DOMException, Promise, Set, Error,
    setTimeout: (callback, ms) => timers.push({ callback, ms }) - 1,
    clearTimeout: id => { if (timers[id]) timers[id].callback = null; }
  });
  const dispatch = (type, event) => (listeners[type] || []).forEach(listener => listener(event));
  // Det, fetch-hændelserne har bedt browseren vente på (fx at cachen fyldes igen i baggrunden).
  const background = [];
  return {
    caches, net, calls, timers, registration, server,
    // Kører install eller activate og venter på det, workeren bad browseren vente på.
    async lifecycle(type) {
      const waits = [];
      dispatch(type, { waitUntil: promise => waits.push(promise) });
      await Promise.all(waits);
      return waits.length;
    },
    // En forespørgsel fra siden. Svarer workeren ikke selv, går den til nettet uden om den (null).
    fetch(url, { mode = 'no-cors', method = 'GET' } = {}) {
      let answer = null;
      const request = { url: new URL(url, ORIGIN).href, mode, method };
      dispatch('fetch', { request, respondWith: promise => { answer = Promise.resolve(promise); }, waitUntil: promise => background.push(promise) });
      return answer;
    },
    // Venter på alt, der er sat i gang i baggrunden.
    settled: () => Promise.allSettled(background),
    message(data, ports = []) {
      dispatch('message', { data, ports });
    },
    fireTimers(ms) {
      for (const timer of timers) if (timer.callback && timer.ms <= ms) timer.callback();
    }
  };
}

const CACHE = `laeseraket-shell-v6-${BUILD}`;
// Som i en browser løses en relativ adresse op mod service workerens egen adresse.
class PageRequest extends Request {
  constructor(input, init) {
    super(typeof input === 'string' ? new URL(input, ORIGIN) : input, init);
  }
}

const cacheName = text => text.match(/const CACHE = '([^']+)'/)[1];

test('cachenavnet i kilden har ingen aftryk; stemplet får det', () => {
  assert.equal(cacheName(stampWorker(SOURCE, BUILD)), `${cacheName(SOURCE)}-${BUILD}`);
});

test('uden aftryk (kildetræet serveret råt) gemmer service workeren intet og lader alt gå til nettet', async () => {
  const worker = loadWorker({ build: '' });
  assert.equal(await worker.lifecycle('install'), 0, 'installationen henter intet');
  assert.equal(worker.caches.stores.size, 0);
  for (const url of ['/', '/src/ui/main.js', '/css/app.css', '/dev/journey.html']) {
    assert.equal(worker.fetch(url, { mode: url.endsWith('/') ? 'navigate' : 'cors' }), null, url);
  }
});

// Cachens nøgler som adresser.
const cached = async (caches, name = CACHE) => (await (await caches.api.open(name)).keys()).map(request => new URL(request.url).pathname);
const pageRequests = worker => worker.net.requests.filter(request => request.cache !== 'reload');
const refills = worker => worker.net.requests.filter(request => request.cache === 'reload');
const flush = () => new Promise(resolve => setImmediate(resolve));

test('installationen henter hele skallen forbi browserens HTTP-cache og lægger den i udgavens cache', async () => {
  const worker = loadWorker();
  await worker.lifecycle('install');
  assert.deepEqual([...worker.caches.stores.keys()], [CACHE]);
  const keys = await cached(worker.caches);
  assert.deepEqual(keys.filter(url => SHELL.includes(url)).sort(), [...SHELL].sort());
  assert.equal(keys.length, SHELL.length + 1, 'og et segl, der siger, at cachen er hel');
  // Til sidst spørges serveren, om den stadig serverer denne udgave.
  assert.deepEqual(worker.net.requests.map(request => request.path), [...SHELL, '/sw.js']);
  assert.ok(worker.net.requests.every(request => request.cache === 'reload'), "alle hentes med cache: 'reload'");
  assert.equal(worker.calls.skipWaiting, 0, 'en ny udgave venter, til siden siger til');
});

for (const [label, failure] of [['en netværksfejl', 'fail'], ['en fejlkode', 503]]) {
  test(`installationen er alt eller intet: ${label} i én fil, og den gamle udgave står præcis som før`, async () => {
    const caches = fakeCaches();
    const old = await caches.api.open('laeseraket-shell-v6-aaaaaaaaaa');
    await old.put('/index.html', new Response('gammel'));
    const worker = loadWorker({ caches, behaviour: url => (url === '/src/sync.js' ? failure : 'ok') });
    await assert.rejects(worker.lifecycle('install'));
    assert.deepEqual([...caches.stores.keys()], ['laeseraket-shell-v6-aaaaaaaaaa'], 'ingen halv ny cache');
    assert.equal(await (await caches.api.match('/index.html')).text(), 'gammel');
  });
}

/* ---------- kun filer fra sin egen udgave (en ny udgave lagt op midt i installationen) ---------- */

// Installationen skal afvises: intet skrives, og den gamle udgave står præcis som før.
async function rejected(options, message) {
  const caches = fakeCaches();
  const old = await caches.api.open('laeseraket-shell-v6-aaaaaaaaaa');
  await old.put('/index.html', new Response('gammel'));
  const worker = loadWorker({ caches, ...options });
  await assert.rejects(worker.lifecycle('install'), undefined, message);
  assert.deepEqual([...caches.stores.keys()], ['laeseraket-shell-v6-aaaaaaaaaa'], `${message}: intet skrevet`);
  assert.equal(await (await caches.api.match('/index.html')).text(), 'gammel', message);
  return worker;
}

test('en ny udgave lægges op, mens filerne hentes: installationen opgives, og intet skrives', async () => {
  const server = { build: BUILD };
  // Udgivelsen lander, efter at service workeren selv og halvdelen af filerne er hentet.
  const worker = await rejected({
    server,
    behaviour: url => {
      if (url === '/src/state.js') server.build = 'bbbbbbbbbb';
      return 'ok';
    }
  }, 'filer fra to udgaver');
  assert.equal(worker.net.requests.at(-1).path, '/sw.js', 'serveren blev spurgt til sidst');
});

test('serveren spørges først, når den sidste fil er kommet', async () => {
  let letGo;
  const held = new Promise(resolve => { letGo = resolve; });
  const worker = loadWorker({ behaviour: url => (url === '/src/ui/main.js' ? held.then(() => 'ok') : 'ok') });
  const install = worker.lifecycle('install');
  for (let i = 0; i < 20; i += 1) await flush();
  assert.equal(worker.net.requests.some(request => request.path === '/sw.js'), false, 'endnu ikke: én fil er på vej');
  letGo();
  await install;
  assert.equal(worker.net.requests.at(-1).path, '/sw.js');
  assert.ok((await cached(worker.caches)).includes('/src/ui/main.js'));
});

for (const [label, behaviour] of [
  ['sw.js er en anden udgaves', url => (url === '/sw.js' ? { body: stampWorker(SOURCE, 'bbbbbbbbbb') } : 'ok')],
  ['sw.js har intet aftryk', url => (url === '/sw.js' ? { body: SOURCE } : 'ok')],
  ['sw.js kan ikke hentes', url => (url === '/sw.js' ? 'fail' : 'ok')],
  ['sw.js svarer med en fejlkode', url => (url === '/sw.js' ? 404 : 'ok')],
  ['forsiden ("/") er en anden udgaves', url => (url === '/' ? { body: pageBody('bbbbbbbbbb') } : 'ok')],
  ['forsiden (/index.html) er en anden udgaves', url => (url === '/index.html' ? { body: pageBody('bbbbbbbbbb') } : 'ok')],
  ['forsiden har intet data-build', url => (url === '/index.html' ? { body: '<!doctype html><html lang="da">' } : 'ok')]
]) {
  test(`installationen afvises, når ${label}`, async () => {
    await rejected({ behaviour }, label);
  });
}

// Et værktøj kan skrive filerne om uden at ændre deres mening (fx et andet slags anførselstegn):
// det må aldrig kunne stoppe alle fremtidige udgaver.
const requoted = (build, quote) => stampWorker(SOURCE, build).replace(`'laeseraket-shell-v6-${build}'`, `${quote}laeseraket-shell-v6-${build}${quote}`);
for (const [label, behaviour] of [
  ['sw.js har cachenavnet i dobbelte anførselstegn', url => (url === '/sw.js' ? { body: requoted(BUILD, '"') } : 'ok')],
  ['sw.js har cachenavnet i `…`', url => (url === '/sw.js' ? { body: requoted(BUILD, '`') } : 'ok')],
  ['forsiden har data-build i enkelte anførselstegn', url => (isPage(url) ? { body: `<!doctype html><html lang=da data-build='${BUILD}'>` } : 'ok')],
  ['forsiden har data-build uden anførselstegn', url => (isPage(url) ? { body: `<!doctype html><html lang=da data-build=${BUILD}>` } : 'ok')]
]) {
  test(`installationen lykkes, når ${label}`, async () => {
    const worker = loadWorker({ behaviour });
    await worker.lifecycle('install');
    assert.equal((await cached(worker.caches)).length, SHELL.length + 1);
  });
}

test('en anden udgaves aftryk afvises stadig, uanset anførselstegn', async () => {
  const other = 'bbbbbbbbbb';
  await rejected({ behaviour: url => (url === '/sw.js' ? { body: requoted(other, '"') } : 'ok') }, 'sw.js i dobbelte anførselstegn');
  await rejected({ behaviour: url => (url === '/index.html' ? { body: `<html data-build='${other}'>` } : 'ok') }, 'forsiden i enkelte anførselstegn');
  await rejected({ behaviour: url => (url === '/' ? { body: `<html data-build=${other}>` } : 'ok') }, 'forsiden uden anførselstegn');
});

/* ---------- hver fil skal ligne det, den er (en portals loginside svarer 200 på alt) ---------- */

const PORTAL = { body: '<!doctype html><title>Log ind på hotellets wi-fi</title>', type: 'text/html; charset=UTF-8' };
for (const [label, behaviour] of [
  ['et modul kommer tilbage som HTML (en portals loginside)', url => (url === '/src/ui/kit.js' ? PORTAL : 'ok')],
  ['et modul kommer tilbage som almindelig tekst', url => (url === '/src/ui/kit.js' ? { type: 'text/plain; charset=UTF-8' } : 'ok')],
  ['et modul kommer tilbage uden type', url => (url === '/src/ui/kit.js' ? { type: '' } : 'ok')],
  ['sw.js kommer tilbage som HTML', url => (url === '/sw.js' ? PORTAL : 'ok')],
  ['et stilark kommer tilbage som almindelig tekst', url => (url === '/css/app.css' ? { type: 'text/plain' } : 'ok')],
  ['et stilark kommer tilbage som HTML', url => (url === '/css/app.css' ? PORTAL : 'ok')],
  ['manifestet kommer tilbage som HTML', url => (url === '/manifest.webmanifest' ? PORTAL : 'ok')],
  ['en skrift kommer tilbage som HTML', url => (url === '/fonts/fredoka-latin.woff2' ? PORTAL : 'ok')],
  ['ikonet kommer tilbage som HTML', url => (url === '/icons/icon.svg' ? PORTAL : 'ok')]
]) {
  test(`installationen afvises, når ${label}`, async () => {
    await rejected({ behaviour }, label);
  });
}

test('typerne læses, som værten sender dem: store og små bogstaver, parametre, og ingen krav til skrifter, ikon og manifest', async () => {
  const types = {
    '/src/ui/kit.js': 'Text/JavaScript',
    '/src/ui/dom.js': 'APPLICATION/JAVASCRIPT;charset=utf-8',
    // Alle typer, en browser kører et modul med.
    '/src/ui/fx.js': 'application/x-javascript',
    '/src/ui/notice.js': 'text/x-javascript',
    '/src/ui/prefs.js': 'application/ecmascript',
    '/src/ui/router.js': 'text/ecmascript; charset=utf-8',
    '/sw.js': 'application/x-javascript',
    '/css/app.css': 'TEXT/CSS ; charset=UTF-8',
    '/manifest.webmanifest': 'application/manifest+json',
    '/fonts/fredoka-latin.woff2': '',
    '/icons/icon.svg': 'text/xml',
    '/index.html': 'TEXT/HTML'
  };
  const worker = loadWorker({ behaviour: url => (url in types ? { type: types[url] } : 'ok') });
  await worker.lifecycle('install');
  assert.equal((await cached(worker.caches)).length, SHELL.length + 1);
});

/* ---------- cachen bruges kun, når den er hel ---------- */

test('skallen kommer fra udgavens cache — nettet spørges ikke, og der skrives intet', async () => {
  const worker = loadWorker({ behaviour: () => 'hang' });
  const caches = worker.caches;
  // Installeret med et net, der virkede.
  const installed = loadWorker({ caches });
  await installed.lifecycle('install');
  const puts = caches.puts();
  for (const url of ['/src/ui/main.js', '/css/app.css', '/vendor/three/three.module.min.js']) {
    const response = await worker.fetch(url, { mode: 'cors' });
    assert.equal(await response.text(), `net:${url}`, `${url} fra cachen`);
  }
  // Forsiden, også med en forespørgselsstreng.
  for (const url of ['/', '/index.html', '/?still=1', '/index.html?journey=2d#shelf']) {
    const response = await worker.fetch(url, { mode: 'navigate' });
    assert.equal(await response.text(), pageBody(BUILD), url);
  }
  await worker.settled();
  assert.equal(worker.net.requests.length, 0, 'et net, der hænger, holder ikke appen tilbage');
  assert.equal(caches.puts(), puts, 'intet skrives i udgavens cache efter installationen');
});

test('/api/ og andet end GET røres aldrig', async () => {
  const worker = loadWorker();
  await worker.lifecycle('install');
  assert.equal(worker.fetch('/api/state', { mode: 'cors' }), null);
  assert.equal(worker.fetch('/api/operations', { mode: 'cors', method: 'POST' }), null);
  assert.equal(worker.fetch('/src/ui/main.js', { mode: 'cors', method: 'HEAD' }), null);
  assert.equal(worker.fetch('https://andet.test/src/ui/main.js', { mode: 'cors' }), null);
});

test('uden for skallen: en sidevisning uden net får forsiden, alt andet fejler som en netværksfejl', async () => {
  const worker = loadWorker({ behaviour: () => 'fail' });
  const installed = loadWorker({ caches: worker.caches });
  await installed.lifecycle('install');
  const page = await worker.fetch('/dev/journey.html', { mode: 'navigate' });
  assert.equal(await page.text(), pageBody(BUILD));
  // Et modul uden for skallen går direkte til nettet og får aldrig HTML til svar.
  assert.equal(worker.fetch('/dev/helper.js', { mode: 'cors' }), null);
});

test('en cache, der mangler filer, bruges slet ikke: alt hentes fra nettet, højst i nogle sekunder', async () => {
  // Nettet svarer, men kit.js hænger (også når cachen prøver at blive fyldt igen).
  const worker = loadWorker({ behaviour: url => (url === '/src/ui/kit.js' ? 'hang' : 'ok') });
  const installed = loadWorker({ caches: worker.caches });
  await installed.lifecycle('install');
  worker.caches.stores.get(CACHE).delete('/src/ui/kit.js');
  const puts = worker.caches.puts();
  // main.js ligger i cachen, men den er ikke hel: også main.js kommer fra nettet.
  const main = await worker.fetch('/src/ui/main.js', { mode: 'cors' });
  assert.equal(await main.text(), 'net:/src/ui/main.js');
  assert.deepEqual(pageRequests(worker).map(request => request.path), ['/src/ui/main.js']);
  const kit = worker.fetch('/src/ui/kit.js', { mode: 'cors' });
  while (!pageRequests(worker).some(request => request.path === '/src/ui/kit.js')) await flush();
  const limit = worker.timers.at(-1).ms;
  assert.ok(limit > 0 && limit <= 5000, `tidsgrænsen er ${limit} ms`);
  worker.fireTimers(limit);
  await assert.rejects(kit);
  assert.equal(worker.caches.puts(), puts, 'intet skrevet, så længe kit.js ikke kan hentes');
});

test('en installation, der blev stoppet midt i skrivningen, efterlader en cache, som ingen stoler på', async () => {
  const caches = fakeCaches();
  caches.stopAt(url => url === '/src/ui/main.js');
  const stopped = loadWorker({ caches });
  stopped.lifecycle('install');
  while (caches.puts() < SHELL.length - 1) await flush();
  assert.ok((await cached(caches)).includes('/css/app.css'), 'næsten alt er skrevet');
  caches.stopAt(() => false);
  // En senere service worker af samme udgave: cachen er der, men den er ikke hel.
  const later = loadWorker({ caches, behaviour: () => 'fail' });
  await assert.rejects(later.fetch('/css/app.css', { mode: 'cors' }));
  assert.deepEqual(pageRequests(later).map(request => request.path), ['/css/app.css'], 'nettet, ikke den halve cache');
});

/* ---------- en cache, browseren har ryddet, fyldes igen ---------- */

test('browseren har ryddet cachen: siden får nettet, og cachen fyldes igen i baggrunden efter installationens regler', async () => {
  let down = false;
  const worker = loadWorker({ behaviour: () => (down ? 'fail' : 'ok') });
  const installed = loadWorker({ caches: worker.caches });
  await installed.lifecycle('install');
  await worker.caches.api.delete(CACHE);
  const page = await worker.fetch('/', { mode: 'navigate' });
  assert.equal(await page.text(), pageBody(BUILD), 'forsiden fra nettet');
  await worker.settled();
  assert.deepEqual(refills(worker).map(request => request.path), [...SHELL, '/sw.js'], 'hele skallen forbi HTTP-cachen, og til sidst: er udgaven stadig vores?');
  assert.equal((await cached(worker.caches)).length, SHELL.length + 1, 'cachen er hel igen');
  // Og nu virker appen uden net.
  down = true;
  const before = worker.net.requests.length;
  assert.equal(await (await worker.fetch('/src/ui/main.js', { mode: 'cors' })).text(), 'net:/src/ui/main.js');
  assert.equal(await (await worker.fetch('/', { mode: 'navigate' })).text(), pageBody(BUILD));
  assert.equal(worker.net.requests.length, before, 'fra cachen');
});

test('kan cachen ikke fyldes (intet net), prøves der først igen, når service workeren starter på ny', async () => {
  const worker = loadWorker({ behaviour: () => 'fail' });
  await assert.rejects(worker.fetch('/src/ui/main.js', { mode: 'cors' }));
  await worker.settled();
  const tries = refills(worker).length;
  assert.ok(tries > 0, 'den prøvede');
  await assert.rejects(worker.fetch('/src/ui/kit.js', { mode: 'cors' }));
  await worker.settled();
  assert.equal(refills(worker).length, tries, 'én gang pr. start');
  assert.equal(worker.caches.stores.size, 0, 'intet halvt skrevet');
  const restarted = loadWorker({ caches: worker.caches });
  await restarted.fetch('/src/ui/main.js', { mode: 'cors' });
  await restarted.settled();
  assert.equal((await cached(restarted.caches)).length, SHELL.length + 1);
});

test('har serveren fået en nyere udgave, fyldes cachen ikke: registreringen bedes se efter den nye', async () => {
  const worker = loadWorker({ server: { build: 'bbbbbbbbbb' } });
  const page = await worker.fetch('/src/ui/main.js', { mode: 'cors' });
  assert.equal(await page.text(), 'net:/src/ui/main.js');
  await worker.settled();
  assert.equal(worker.caches.stores.size, 0, 'ingen cache med en anden udgaves filer');
  assert.equal(worker.calls.update, 1);
});

test('tager en nyere udgave over, mens cachen fyldes, skrives den ikke (den nye har ryddet op)', async () => {
  let worker;
  worker = loadWorker({
    behaviour: url => {
      // Lige før det sidste spørgsmål til serveren: den nye udgave aktiveres.
      if (url === '/sw.js') worker.registration.active = { state: 'activating' };
      return 'ok';
    }
  });
  await worker.fetch('/src/ui/main.js', { mode: 'cors' });
  await worker.settled();
  assert.equal(worker.caches.stores.size, 0);
});

test('siden siger til: den ventende udgave tager over, sletter alle andre cacher (også den gamle apps) og overtager siderne', async () => {
  const caches = fakeCaches();
  await caches.api.open('laeseraket-shell-v4');
  await caches.api.open('laeseraket-shell-v6-aaaaaaaaaa');
  const worker = loadWorker({ caches });
  await worker.lifecycle('install');
  assert.equal(worker.calls.skipWaiting, 0);
  worker.message({ type: 'noget andet' });
  assert.equal(worker.calls.skipWaiting, 0);
  worker.message({ type: 'take-over' });
  assert.equal(worker.calls.skipWaiting, 1);
  await worker.lifecycle('activate');
  assert.deepEqual([...caches.stores.keys()], [CACHE]);
  assert.equal(worker.calls.claim, 1);
});

test('siden kan spørge, hvilken udgave service workeren serverer', () => {
  const answers = [];
  loadWorker().message({ type: 'build' }, [{ postMessage: data => answers.push(data) }]);
  loadWorker({ build: '' }).message({ type: 'build' }, [{ postMessage: data => answers.push(data) }]);
  assert.equal(JSON.stringify(answers), JSON.stringify([{ build: BUILD }, { build: '' }]));
});
