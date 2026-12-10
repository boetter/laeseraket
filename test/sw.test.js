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
  const open = async name => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name);
    return {
      put: async (url, response) => {
        puts += 1;
        store.set(String(url), response);
      },
      keys: async () => [...store.keys()]
    };
  };
  return {
    stores,
    puts: () => puts,
    api: {
      open,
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

// Nettet. behaviour(url) giver 'ok', 'hang', 'fail' eller et statustal.
function fakeNetwork(behaviour = () => 'ok') {
  const requests = [];
  const fetch = (input, init = {}) => {
    const request = input instanceof Request ? input : new Request(new URL(input.url ?? input, ORIGIN));
    const url = new URL(request.url);
    requests.push({ path: url.pathname, cache: request.cache, signal: init.signal || null });
    const what = behaviour(url.pathname);
    if (what === 'fail') return Promise.reject(new TypeError('Failed to fetch'));
    if (what === 'hang') {
      return new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
    }
    const status = typeof what === 'number' ? what : 200;
    const response = new Response(`net:${url.pathname}`, { status, headers: { 'content-type': 'text/plain' } });
    // Svar fra samme origin er 'basic' i en browser; Node giver 'default'.
    Object.defineProperty(response, 'type', { value: 'basic' });
    return Promise.resolve(response);
  };
  return { fetch, requests };
}

function loadWorker({ build = BUILD, behaviour, caches = fakeCaches() } = {}) {
  const listeners = {};
  const timers = [];
  const net = fakeNetwork(behaviour);
  const calls = { skipWaiting: 0, claim: 0 };
  const self = {
    location: new URL(`${ORIGIN}/sw.js`),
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
  return {
    caches, net, calls, timers,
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
      dispatch('fetch', { request, respondWith: promise => { answer = Promise.resolve(promise); } });
      return answer;
    },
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

test('installationen henter hele skallen forbi browserens HTTP-cache og lægger den i udgavens cache', async () => {
  const worker = loadWorker();
  await worker.lifecycle('install');
  assert.deepEqual([...worker.caches.stores.keys()], [CACHE]);
  assert.deepEqual([...worker.caches.stores.get(CACHE).keys()].sort(), [...SHELL].sort());
  assert.equal(worker.net.requests.length, SHELL.length);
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
    assert.equal(await response.text(), 'net:/index.html', url);
  }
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
  assert.equal(await page.text(), 'net:/index.html');
  // Et modul uden for skallen går direkte til nettet og får aldrig HTML til svar.
  assert.equal(worker.fetch('/dev/helper.js', { mode: 'cors' }), null);
});

test('mangler en fil i cachen (ryddet af browseren), hentes den fra nettet — men højst i nogle sekunder, og den gemmes ikke', async () => {
  const worker = loadWorker({ behaviour: url => (url === '/src/ui/kit.js' ? 'hang' : 'ok') });
  const installed = loadWorker({ caches: worker.caches });
  await installed.lifecycle('install');
  worker.caches.stores.get(CACHE).delete('/src/ui/kit.js');
  worker.caches.stores.get(CACHE).delete('/src/ui/dom.js');
  const puts = worker.caches.puts();
  const dom = await worker.fetch('/src/ui/dom.js', { mode: 'cors' });
  assert.equal(await dom.text(), 'net:/src/ui/dom.js');
  const kit = worker.fetch('/src/ui/kit.js', { mode: 'cors' });
  while (!worker.net.requests.some(request => request.path === '/src/ui/kit.js')) await new Promise(resolve => setImmediate(resolve));
  const limit = worker.timers.at(-1).ms;
  assert.ok(limit > 0 && limit <= 5000, `tidsgrænsen er ${limit} ms`);
  worker.fireTimers(limit);
  await assert.rejects(kit);
  assert.equal(worker.caches.puts(), puts);
  assert.equal(worker.caches.stores.get(CACHE).has('/src/ui/dom.js'), false);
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
