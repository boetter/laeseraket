// Synkroniseringen under pres: svar der aldrig kommer, afviste ændringer der skal prøves igen,
// en server der svarer forkert, et lager der løber fuldt og en visning der fejler.
import test from 'node:test';
import assert from 'node:assert/strict';
import { OUTBOX_KEY, REJECTED_KEY, STORAGE_KEY } from '../src/config.js';
import { createBook, createShelfItem, stableUuid } from '../src/state.js';
import { createStore } from '../src/store.js';
import { DEFAULT_TIMEOUT_MS, HEAL_GRACE_MS, loadRejected, mayRetry, retryAt, retryDelay, runSyncPass } from '../src/sync.js';
import { handleOperations, handleState, STORE_NAME } from '../netlify/lib/handlers.mjs';
import { createMemoryBlobs } from '../netlify/lib/memory-store.mjs';
import { mergeOperations as frozenMerge, validateOperation as frozenValidate } from '../fixtures/v2-server/validation.mjs';

/* ---------- testdobler ---------- */

const MINUTE = 60_000;
const START = Date.parse('2026-12-09T08:00:00.000Z');

function fakeStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: key => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
    json: key => JSON.parse(values.get(key) ?? 'null')
  };
}

// De rigtige handlers på en hukommelses-store. mode 'old' efterligner den frosne gamle server
// (en tilbagerulning): den kender ikke hyldebøger og profiler og afviser dem med 422.
function fakeServer() {
  const blobs = createMemoryBlobs();
  const store = blobs.getStore(STORE_NAME);
  const posts = [];
  const faults = [];
  const server = {
    mode: 'new',
    blobs,
    posts,
    fail(status, match = () => true) {
      faults.push({ status, match });
    },
    async fetch(url, options = {}) {
      const method = options.method || 'GET';
      const body = options.body ? JSON.parse(options.body) : null;
      if (method === 'POST') posts.push(body);
      const index = faults.findIndex(fault => fault.match(url, body));
      if (index !== -1) {
        const [fault] = faults.splice(index, 1);
        return new Response(JSON.stringify({ error: 'Simuleret' }), { status: fault.status });
      }
      if (server.mode === 'old') return oldServer(url, body);
      const request = new Request(`https://laeseraket.test${url}`, { method, body: options.body });
      return url === '/api/state'
        ? handleState(request, { getStore: blobs.getStore })
        : handleOperations(request, { getStore: blobs.getStore });
    },
    async operations() {
      const { blobs: list } = await store.list({ prefix: 'operations/' });
      return Promise.all(list.map(entry => store.get(entry.key, { type: 'json' })));
    }
  };
  async function oldServer(url, body) {
    if (url === '/api/state') return Response.json(frozenMerge(await server.operations()));
    const result = frozenValidate(body);
    if (!result.ok) return Response.json({ error: result.error }, { status: 422 });
    await store.setJSON(`operations/${body.operationId}`, body, { onlyIfNew: true });
    return Response.json({ ok: true }, { status: 201 });
  }
  return server;
}

const noEvents = {};
let counter = 0;
const nextId = () => `60000000-0000-4000-8000-${(++counter).toString(16).padStart(12, '0')}`;
const newBook = (title, pages = 10) => createBook({ title, author: '', pages, reader: 'hugo', emoji: '🤩', comment: '', date: '2026-12-01' }, '2026-12-01T10:00:00.000Z', nextId());
const upsert = book => ({ operationId: nextId(), type: 'upsert', createdAt: book.updatedAt, book });
const healIdOf = key => stableUuid(`heal:${key}`);

// En enhed med et ur, testen selv styrer.
function device({ storage = fakeStorage(), server, fetch = server?.fetch, clock = { now: START }, ...options } = {}) {
  const store = createStore({ storage, fetch, events: noEvents, now: () => clock.now, ...options });
  return { storage, store, clock };
}

const never = () => new Promise(() => {});

/* ---------- F1: tidsgrænse ---------- */

test('F1: standard-tidsgrænsen er 20 sekunder', () => {
  assert.equal(DEFAULT_TIMEOUT_MS, 20_000);
});

test('F1: en fetch, der aldrig svarer, giver offline — og næste runde virker, når serveren er tilbage', async () => {
  const server = fakeServer();
  let current = never;
  const seen = [];
  const { store, storage } = device({
    fetch: (url, options) => {
      seen.push(options);
      return current(url, options);
    },
    timeoutMs: 5
  });
  const book = newBook('Venter');
  store.commit(upsert(book));
  const first = await store.sync();
  assert.equal(first.phase, 'offline');
  assert.equal(first.pending, 1);
  assert.ok(seen[0].signal, 'kaldet får et AbortSignal');
  assert.equal(seen[0].signal.aborted, true, 'og det afbrydes, når tiden er gået');
  const second = await store.sync();
  assert.equal(second.phase, 'offline', 'en ny runde kommer i gang og slutter også');
  current = server.fetch;
  const third = await store.sync();
  assert.equal(third.phase, 'online');
  assert.equal(third.pending, 0);
  assert.deepEqual(storage.json(OUTBOX_KEY), []);
  assert.ok((await server.operations()).some(op => op.book?.id === book.id));
});

test('F1: hovedet kommer, men kroppen aldrig — også det slutter som offline', async () => {
  const server = fakeServer();
  const stalled = { ok: true, status: 200, json: never };
  // GET /api/state: svaret kommer, kroppen gør ikke.
  let fetch = (url, options) => (url === '/api/state' ? Promise.resolve(stalled) : server.fetch(url, options));
  const { store } = device({ fetch: (...args) => fetch(...args), timeoutMs: 5 });
  store.commit(upsert(newBook('Kroppen')));
  const result = await store.sync();
  assert.equal(result.phase, 'offline');
  assert.equal(result.pending, 0, 'uploaden nåede frem før download');
  // POST: en afvisning, hvis fejltekst aldrig kommer. Operationen bliver i udbakken.
  fetch = url => Promise.resolve(url === '/api/state' ? stalled : { ok: false, status: 422, json: never });
  store.commit(upsert(newBook('Afvist uden tekst')));
  const stuck = await store.sync();
  assert.equal(stuck.phase, 'offline');
  assert.equal(stuck.pending, 1);
  assert.equal(stuck.rejected, 0);
});

test('F1: en fetch, der ignorerer signalet, stoppes alligevel af timeren', async () => {
  const storage = fakeStorage();
  let calls = 0;
  const status = await runSyncPass({
    storage,
    fetch: () => {
      calls += 1;
      return never();
    },
    getState: () => ({ books: [] }),
    setState: () => assert.fail('der må ikke flettes'),
    timeoutMs: 1
  });
  assert.equal(status.phase, 'offline');
  assert.equal(calls, 1);
});

/* ---------- F2: afviste ændringer prøves igen ---------- */

test('F2: ventetiden fordobles fra 5 minutter og stopper ved et døgn', () => {
  assert.equal(retryDelay(1), 5 * MINUTE);
  assert.equal(retryDelay(2), 10 * MINUTE);
  assert.equal(retryDelay(3), 20 * MINUTE);
  assert.equal(retryDelay(9), 1280 * MINUTE);
  assert.equal(retryDelay(10), 24 * 60 * MINUTE);
  assert.equal(retryDelay(500), 24 * 60 * MINUTE);
  assert.equal(retryDelay(undefined), 5 * MINUTE);
  const at = '2026-12-09T08:00:00.000Z';
  assert.equal(retryAt({ at }), START + 5 * MINUTE, 'en post fra før forsøgstælleren er ét forsøg');
  assert.equal(retryAt({ at, attempts: 3 }), START + 20 * MINUTE);
  assert.equal(retryAt({ at: 'ugyldig' }), 0);
  assert.equal(mayRetry({ at, attempts: 1 }, START + 5 * MINUTE - 1), false);
  assert.equal(mayRetry({ at, attempts: 1 }, START + 5 * MINUTE), true);
});

test('F2: en afvist bog bliver liggende i ventetiden og heles op bagefter — også efter genindlæsning', async () => {
  const server = fakeServer();
  const storage = fakeStorage();
  const clock = { now: START };
  const { store } = device({ storage, server, clock });
  const book = newBook('Afvist én gang', 33);
  const original = upsert(book);
  server.fail(422, (url, body) => body?.operationId === original.operationId);
  const first = await store.sync();
  store.commit(original);
  const rejected = await store.sync();
  assert.equal(first.phase, 'online');
  assert.equal(rejected.rejected, 1);
  assert.deepEqual(storage.json(REJECTED_KEY), [{ operation: original, status: 422, error: 'Simuleret', at: new Date(START).toISOString(), attempts: 1 }]);

  // Inden for ventetiden: ingen nye forsøg — heller ikke fra en "genindlæst" enhed på samme lager.
  clock.now = START + 4 * MINUTE;
  assert.equal((await store.sync()).healed, 0);
  store.destroy();
  const reloaded = device({ storage, server, clock }).store;
  assert.equal((await reloaded.sync()).healed, 0);
  assert.equal(server.posts.filter(op => op.book?.id === book.id).length, 1);

  // Efter ventetiden heles versionen med det deterministiske id, og posten forsvinder.
  clock.now = START + 5 * MINUTE;
  const retried = await reloaded.sync();
  assert.equal(retried.phase, 'online');
  assert.equal(retried.healed, 1);
  assert.equal(retried.rejected, 0);
  assert.deepEqual(storage.json(REJECTED_KEY), []);
  const stored = (await server.operations()).filter(op => op.book?.id === book.id);
  assert.deepEqual(stored.map(op => op.operationId), [healIdOf(`book:${book.id}:${book.updatedAt}`)]);
  // Og ingen løkke bagefter.
  clock.now = START + 60 * MINUTE;
  const quiet = await reloaded.sync();
  assert.equal(quiet.healed, 0);
  assert.equal(server.posts.filter(op => op.book?.id === book.id).length, 2);
});

test('F2: afvises den igen, tælles forsøget op på den samme post, og ventetiden fordobles', async () => {
  const server = fakeServer();
  const clock = { now: START };
  const { store, storage } = device({ server, clock });
  const book = newBook('Afvist tre gange');
  const original = upsert(book);
  server.fail(422, (url, body) => body?.book?.id === book.id);
  server.fail(422, (url, body) => body?.book?.id === book.id);
  store.commit(original);
  await store.sync();
  clock.now = START + 5 * MINUTE;
  const again = await store.sync();
  assert.equal(again.healed, 0, 'en afvist heling tælles ikke som sendt op');
  assert.equal(again.rejected, 1);
  const [entry] = loadRejected(storage);
  assert.equal(entry.attempts, 2);
  assert.equal(entry.at, new Date(START + 5 * MINUTE).toISOString());
  assert.equal(entry.operation.operationId, healIdOf(`book:${book.id}:${book.updatedAt}`), 'helingen erstatter den oprindelige operation i samme post');
  // Andet forsøg venter 10 minutter.
  clock.now = START + 14 * MINUTE;
  await store.sync();
  assert.equal(server.posts.filter(op => op.book?.id === book.id).length, 2);
  clock.now = START + 15 * MINUTE;
  const third = await store.sync();
  assert.equal(third.healed, 1);
  assert.deepEqual(loadRejected(storage), []);
  assert.equal(server.posts.filter(op => op.book?.id === book.id).length, 3);
});

test('F2: en afvist ændring blokerer aldrig resten af udbakken', async () => {
  const server = fakeServer();
  const { store } = device({ server });
  const poison = upsert(newBook('Gift'));
  const fine = upsert(newBook('Fin'));
  server.fail(422, (url, body) => body?.operationId === poison.operationId);
  store.commit([poison, fine]);
  const result = await store.sync();
  assert.equal(result.phase, 'online');
  assert.equal(result.pending, 0);
  assert.equal(result.rejected, 1);
  assert.ok((await server.operations()).some(op => op.operationId === fine.operationId));
});

test('F2: tilbagerulning — hyldebog og figur afvist af den gamle server når frem, når den nye er tilbage', async () => {
  const server = fakeServer();
  server.mode = 'old';
  const clock = { now: START };
  const { store, storage } = device({ server, clock });
  const T = new Date(START).toISOString();
  const item = createShelfItem({ reader: 'hugo', status: 'reading', title: 'Ronja', pages: 240, progress: 30 }, T, nextId());
  store.commit([
    { operationId: nextId(), type: 'shelf', createdAt: T, item },
    { operationId: nextId(), type: 'profile', createdAt: T, updatedAt: T, reader: 'hugo', avatar: '🦖' }
  ]);
  const old = await store.sync();
  assert.equal(old.phase, 'online');
  assert.equal(old.rejected, 2);
  assert.equal(old.healed, 0, 'den gamle server mangler dem, men de er i ventetid');
  // Stadig den gamle server efter ventetiden: ét nyt forsøg hver, så venter de igen.
  clock.now = START + 5 * MINUTE;
  await store.sync();
  await store.sync();
  assert.equal(server.posts.length, 4);
  assert.deepEqual(loadRejected(storage).map(entry => entry.attempts), [2, 2]);

  server.mode = 'new';
  clock.now = START + 2 * 60 * MINUTE;
  const back = await store.sync();
  assert.equal(back.phase, 'online');
  assert.equal(back.healed, 2);
  assert.equal(back.rejected, 0);
  const remote = await (await server.fetch('/api/state')).json();
  assert.deepEqual(remote.shelf, [item]);
  assert.deepEqual(remote.profiles, { hugo: { avatar: '🦖', updatedAt: T } });
});

test('F2: afvisninger, som serveren alligevel har fået, ryddes efter download — skrald bliver liggende', async () => {
  const server = fakeServer();
  const book = newBook('Kom frem ad en anden vej');
  const newer = { ...book, pages: 99, updatedAt: '2026-12-02T10:00:00.000Z' };
  const prize = { operationId: nextId(), type: 'settings', createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', prize: 'Is' };
  const garbage = { operationId: nextId(), type: 'slet-alt' };
  const rejectedAt = new Date(START).toISOString();
  const storage = fakeStorage({
    [REJECTED_KEY]: JSON.stringify([
      { operation: upsert(book), status: 422, error: 'nej', at: rejectedAt },
      { operation: prize, status: 422, error: 'nej', at: rejectedAt },
      { operation: garbage, status: 422, error: 'nej', at: rejectedAt },
      { operation: null, status: 400, error: '', at: rejectedAt }
    ])
  });
  // En anden enhed har sendt en nyere version af bogen og den samme præmie.
  await server.fetch('/api/operations', { method: 'POST', body: JSON.stringify(upsert(newer)) });
  await server.fetch('/api/operations', { method: 'POST', body: JSON.stringify({ ...prize, operationId: nextId() }) });
  server.posts.length = 0;
  const { store } = device({ storage, server, clock: { now: START + 365 * 24 * 60 * MINUTE } });
  const result = await store.sync();
  assert.equal(result.phase, 'online');
  assert.deepEqual(loadRejected(storage).map(entry => entry.operation), [garbage, null]);
  assert.deepEqual(server.posts, [], 'skrald sendes aldrig igen');
});

test('F2: poster fra den tidligere udgave (uden attempts) prøves igen og ryddes', async () => {
  const server = fakeServer();
  const book = newBook('Fra før');
  const storage = fakeStorage({
    [STORAGE_KEY]: JSON.stringify({ books: [book] }),
    [REJECTED_KEY]: JSON.stringify([{ operation: upsert(book), status: 422, error: 'nej', at: '2026-12-01T10:00:00.000Z' }])
  });
  const { store } = device({ storage, server });
  const result = await store.sync();
  assert.equal(result.healed, 1);
  assert.deepEqual(loadRejected(storage), []);
});

/* ---------- F3: ærlig optælling og streng download ---------- */

test('F3: "healed" tæller kun helinger, serveren tog imod', async () => {
  const server = fakeServer();
  const a = newBook('A');
  const b = newBook('B');
  const c = newBook('C');
  const storage = fakeStorage({ [STORAGE_KEY]: JSON.stringify({ books: [a, b, c] }) });
  server.fail(422, (url, body) => body?.book?.id === b.id);
  server.fail(503, (url, body) => body?.book?.id === c.id);
  const { store } = device({ storage, server });
  const result = await store.sync();
  assert.equal(result.phase, 'offline', '503 stopper runden');
  assert.equal(result.healed, 1, 'kun A nåede frem');
  assert.equal(result.rejected, 1);
  assert.equal(result.pending, 1);
});

for (const [label, body] of [['{}', '{}'], ['[]', '[]'], ['books som tekst', '{"books":"nej"}'], ['null', 'null'], ['en HTML-side', '<!doctype html><title>Fejl</title>']]) {
  test(`F3: et 200-svar med ${label} er en mislykket download — intet flettes eller heles`, async () => {
    const server = fakeServer();
    const book = newBook('Lokal');
    const storage = fakeStorage({ [STORAGE_KEY]: JSON.stringify({ books: [book] }) });
    const changes = [];
    const fetch = (url, options) => (url === '/api/state' ? Promise.resolve(new Response(body, { status: 200 })) : server.fetch(url, options));
    const store = createStore({ storage, fetch, events: noEvents, onChange: state => changes.push(state) });
    const result = await store.sync();
    assert.equal(result.phase, 'offline');
    assert.equal(result.healed, 0);
    assert.deepEqual(server.posts, []);
    assert.deepEqual(changes, []);
    assert.deepEqual(store.getState().books, [book]);
  });
}

/* ---------- F4: commit når udbakken ikke kan gemmes ---------- */

function quietConsole(t) {
  const calls = [];
  t.mock.method(console, 'error', (...args) => calls.push(args));
  return calls;
}

test('F4: kan udbakken ikke gemmes, er ændringen alligevel gemt, og helingen sender alle fire slags op', async t => {
  const errors = quietConsole(t);
  const storage = fakeStorage();
  let outboxBroken = true;
  const setItem = storage.setItem;
  storage.setItem = (key, value) => {
    if (outboxBroken && key === OUTBOX_KEY) throw new DOMException('Lageret er fuldt', 'QuotaExceededError');
    setItem(key, value);
  };
  const server = fakeServer();
  const changes = [];
  const { store } = device({ storage, server, onChange: state => changes.push(state) });
  const T = new Date(START).toISOString();
  const book = newBook('Uden udbakke');
  const item = createShelfItem({ reader: 'marie', status: 'wish', title: 'Momo' }, T, nextId());
  const operations = [
    upsert(book),
    { operationId: nextId(), type: 'shelf', createdAt: T, item },
    { operationId: nextId(), type: 'profile', createdAt: T, updatedAt: T, reader: 'marie', avatar: '🦊' },
    { operationId: nextId(), type: 'settings', createdAt: T, updatedAt: T, prize: 'Biffen' }
  ];
  let result;
  assert.doesNotThrow(() => { result = store.commit(operations); });
  assert.equal(changes.length, 1, 'visningen får besked');
  assert.equal(errors.length, 1, 'fejlen logges');
  for (const state of [result, store.getState(), storage.json(STORAGE_KEY)]) {
    assert.deepEqual(state.books.map(entry => entry.id), [book.id]);
    assert.deepEqual(state.shelf.map(entry => entry.id), [item.id]);
    assert.equal(state.profiles.marie.avatar, '🦊');
    assert.equal(state.prize, 'Biffen');
  }
  assert.equal(storage.getItem(OUTBOX_KEY), null);

  outboxBroken = false;
  const pass = await store.sync();
  assert.equal(pass.phase, 'online');
  assert.equal(pass.healed, 4);
  const remote = await (await server.fetch('/api/state')).json();
  assert.deepEqual(remote.books, [book]);
  assert.deepEqual(remote.shelf, [item]);
  assert.deepEqual(remote.profiles, { marie: { avatar: '🦊', updatedAt: T } });
  assert.equal(remote.prize, 'Biffen');
});

test('F4: kan tilstanden ikke gemmes, ændres intet, og fejlen går videre', () => {
  const storage = fakeStorage();
  const setItem = storage.setItem;
  storage.setItem = (key, value) => {
    if (key === STORAGE_KEY) throw new DOMException('Lageret er fuldt', 'QuotaExceededError');
    setItem(key, value);
  };
  const changes = [];
  const { store } = device({ storage, server: fakeServer(), onChange: state => changes.push(state) });
  assert.throws(() => store.commit(upsert(newBook('Ingen plads'))), /fuldt/);
  assert.deepEqual(store.getState().books, []);
  assert.equal(storage.getItem(OUTBOX_KEY), null);
  assert.deepEqual(changes, []);
});

/* ---------- F8: en visning der fejler ---------- */

test('F8: en onChange der kaster, stopper ikke synkroniseringen', async t => {
  const errors = quietConsole(t);
  const server = fakeServer();
  await server.fetch('/api/operations', { method: 'POST', body: JSON.stringify(upsert(newBook('Fra serveren'))) });
  const { store } = device({ server, onChange: () => { throw new Error('visningen fejlede'); } });
  assert.doesNotThrow(() => store.commit(upsert(newBook('Lokal'))));
  const first = await store.sync();
  assert.equal(first.phase, 'online');
  assert.equal(first.pending, 0);
  assert.equal(store.getState().books.length, 2);
  await server.fetch('/api/operations', { method: 'POST', body: JSON.stringify(upsert(newBook('Senere'))) });
  const second = await store.sync();
  assert.equal(second.phase, 'online');
  assert.equal(store.getState().books.length, 3);
  assert.ok(errors.length >= 2, 'fejlene logges');
  assert.ok(errors.every(args => args.some(arg => arg instanceof Error && arg.message === 'visningen fejlede')));
});

/* ---------- anden gennemgang: fejl, der overlevede første runde ---------- */

// Et lager, hvor bestemte nøgler bliver ved med at være fulde.
function fullFor(...keys) {
  const storage = fakeStorage();
  const setItem = storage.setItem;
  storage.setItem = (key, value) => {
    if (keys.includes(key)) throw new DOMException('Lageret er fuldt', 'QuotaExceededError');
    setItem(key, value);
  };
  return storage;
}

test('F4: bliver udbakken ved med at være fuld, sendes ændringen alligevel op — og runden er online', async t => {
  quietConsole(t);
  const server = fakeServer();
  const { store, storage } = device({ storage: fullFor(OUTBOX_KEY), server });
  const T = new Date(START).toISOString();
  const book = newBook('Fuld udbakke');
  const item = createShelfItem({ reader: 'alfred', status: 'reading', title: 'Momo', pages: 200, progress: 5 }, T, nextId());
  store.commit([upsert(book), { operationId: nextId(), type: 'shelf', createdAt: T, item }]);
  const first = await store.sync();
  assert.equal(first.phase, 'online');
  assert.equal(first.pending, 0);
  assert.equal(first.healed, 2);
  assert.equal(storage.getItem(OUTBOX_KEY), null, 'udbakken kunne stadig ikke skrives');
  const remote = await (await server.fetch('/api/state')).json();
  assert.deepEqual(remote.books, [book]);
  assert.deepEqual(remote.shelf, [item]);
  // Næste runde sender intet igen.
  const before = server.posts.length;
  assert.equal((await store.sync()).healed, 0);
  assert.equal(server.posts.length, before);
});

test('F2(e): kan afvisningen ikke skrives ned, går resten af udbakken stadig op — én gang pr. runde, og den tælles', async t => {
  quietConsole(t);
  const server = fakeServer();
  const { store } = device({ storage: fullFor(REJECTED_KEY), server });
  const poison = upsert(newBook('Afvist, men listen er fuld'));
  const fine = upsert(newBook('Fin bag giften'));
  server.fail(422, (url, body) => body?.operationId === poison.operationId);
  server.fail(422, (url, body) => body?.operationId === poison.operationId);
  store.commit([poison, fine]);
  const first = await store.sync();
  assert.equal(first.phase, 'online');
  assert.equal(first.rejected, 1, 'familien får besked, selv om afvisningen ikke kunne gemmes');
  assert.equal(store.status().rejected, 1);
  assert.ok((await server.operations()).some(op => op.operationId === fine.operationId));
  assert.equal(server.posts.filter(op => op.operationId === poison.operationId).length, 1, 'højst ét forsøg pr. runde');
  await store.sync();
  assert.equal(server.posts.filter(op => op.operationId === poison.operationId).length, 2);
});

test('F2: et tidspunkt i fremtiden (uret var foran) giver et forsøg med det samme — ikke om et år', () => {
  const nowMs = START;
  const ahead = { at: new Date(START + 365 * 24 * 60 * MINUTE).toISOString(), attempts: 3 };
  assert.equal(mayRetry(ahead, nowMs), true);
  assert.equal(mayRetry({ at: new Date(START).toISOString(), attempts: 3 }, nowMs + MINUTE), false, 'et almindeligt tidspunkt venter stadig');
});

test('F2: afvist mens uret var et år foran — kommer op, når uret er rettet, og venter derefter normalt', async () => {
  const server = fakeServer();
  const clock = { now: START + 365 * 24 * 60 * MINUTE };
  const { store, storage } = device({ server, clock });
  const book = newBook('Forkert dato på tabletten');
  const original = upsert(book);
  server.fail(422, (url, body) => body?.book?.id === book.id);
  server.fail(422, (url, body) => body?.book?.id === book.id);
  store.commit(original);
  await store.sync();
  assert.equal(loadRejected(storage).length, 1);
  clock.now = START;
  const corrected = await store.sync();
  assert.equal(corrected.rejected, 1, 'afvist igen ved forsøget lige efter, at uret blev rettet');
  assert.equal(loadRejected(storage)[0].at, new Date(START).toISOString(), 'og får et tidspunkt efter det rettede ur');
  clock.now = START + MINUTE;
  await store.sync();
  assert.equal(server.posts.filter(op => op.book?.id === book.id).length, 2, 'ingen løkke');
  clock.now = START + 10 * MINUTE;
  const delivered = await store.sync();
  assert.equal(delivered.healed, 1);
  assert.equal(delivered.rejected, 0);
});

test('F2: afvist i flere versioner — runden, der sender den nyeste op, melder også de ældre klaret', async () => {
  const server = fakeServer();
  server.mode = 'old';
  const clock = { now: START };
  const { store, storage } = device({ server, clock });
  const T1 = new Date(START).toISOString();
  const T2 = new Date(START + 1000).toISOString();
  const item = createShelfItem({ reader: 'hugo', status: 'reading', title: 'Ronja', pages: 240, progress: 10 }, T1, nextId());
  store.commit({ operationId: nextId(), type: 'shelf', createdAt: T1, item });
  store.commit({ operationId: nextId(), type: 'shelf', createdAt: T2, item: { ...item, progress: 50, updatedAt: T2 } });
  await store.sync();
  assert.equal(loadRejected(storage).length, 2);
  server.mode = 'new';
  clock.now = START + 2 * 60 * MINUTE;
  const back = await store.sync();
  assert.equal(back.phase, 'online');
  assert.equal(back.healed, 1);
  assert.equal(back.rejected, 0, 'den ældre version er dækket af den nyere');
  assert.deepEqual(loadRejected(storage), []);
});

test('F2: skrald i listen over afviste tælles ikke som ændringer, der ikke kunne gemmes', async () => {
  const server = fakeServer();
  const garbage = [null, 'x', 5, { at: new Date(START).toISOString(), attempts: 3 }, { operation: { operationId: nextId(), type: 'slet-alt' } }];
  const storage = fakeStorage({ [REJECTED_KEY]: JSON.stringify(garbage) });
  const { store } = device({ storage, server });
  assert.equal(store.status().rejected, 0);
  const result = await store.sync();
  assert.equal(result.rejected, 0);
  assert.deepEqual(storage.json(REJECTED_KEY), garbage, 'skraldet bliver liggende som før');
  assert.deepEqual(server.posts, []);
});

// Den frosne gamle app bruger de globale localStorage og fetch.
async function withGlobals(storage, fetch, work) {
  const saved = { localStorage: globalThis.localStorage, fetch: globalThis.fetch };
  globalThis.localStorage = storage;
  globalThis.fetch = fetch;
  try {
    return await work();
  } finally {
    globalThis.localStorage = saved.localStorage;
    globalThis.fetch = saved.fetch;
  }
}

test('F2: fuld tilbagerulning — den gamle app gemmer oven i en afvist hyldebog og figur, og de når alligevel frem', async () => {
  const server = fakeServer();
  server.mode = 'old';
  const clock = { now: START };
  const storage = fakeStorage();
  const first = device({ storage, server, clock }).store;
  const T = new Date(START).toISOString();
  const item = createShelfItem({ reader: 'marie', status: 'wish', title: 'Momo' }, T, nextId());
  first.commit([
    { operationId: nextId(), type: 'shelf', createdAt: T, item },
    { operationId: nextId(), type: 'profile', createdAt: T, updatedAt: T, reader: 'marie', avatar: '🦄' }
  ]);
  assert.equal((await first.sync()).rejected, 2);
  first.destroy();

  // Tilbagerulningens klient åbnes på enheden og gemmer sin tilstand uden hylde og profiler.
  const oldApp = await import('../fixtures/v2-app/src/sync.js');
  await withGlobals(storage, server.fetch, () => oldApp.synchronize(oldApp.loadLocal()));
  assert.equal(storage.json(STORAGE_KEY).shelf, undefined, 'den gamle app har fjernet hylden fra disken');

  // Den nye udgave er tilbage.
  server.mode = 'new';
  clock.now = START + 2 * 60 * MINUTE;
  const reopened = device({ storage, server, clock }).store;
  assert.deepEqual(reopened.getState().shelf, [item], 'hyldebogen er synlig igen med det samme');
  assert.equal(reopened.getState().profiles.marie.avatar, '🦄');
  const back = await reopened.sync();
  assert.equal(back.phase, 'online');
  assert.equal(back.healed, 2);
  assert.equal(back.rejected, 0);
  const remote = await (await server.fetch('/api/state')).json();
  assert.deepEqual(remote.shelf, [item]);
  assert.deepEqual(remote.profiles, { marie: { avatar: '🦄', updatedAt: T } });
  assert.deepEqual(storage.json(STORAGE_KEY).shelf, [item]);
});

test('F2: en afvist version, som allerede er overhalet lokalt, kan ikke rulle posten tilbage', () => {
  const T1 = '2026-12-01T10:00:00.000Z';
  const book = newBook('Ny titel');
  const older = { ...book, title: 'Gammel titel' };
  const newer = { ...book, updatedAt: '2026-12-02T10:00:00.000Z' };
  const storage = fakeStorage({
    [STORAGE_KEY]: JSON.stringify({ books: [newer] }),
    [REJECTED_KEY]: JSON.stringify([{ operation: upsert(older), status: 422, error: '', at: T1, attempts: 1 }])
  });
  const { store } = device({ storage, server: fakeServer() });
  assert.deepEqual(store.getState().books, [newer]);
});

/* ---------- en server, der er bagud med sit svar ---------- */

// Netlifys lager kan være op til et minut om at vise en ny operation i GET /api/state.
// Her fryses svaret, som om listen over operationer var gammel.
function laggingServer() {
  const server = fakeServer();
  const lag = { frozen: null };
  const fetch = async (url, options = {}) => {
    if (url === '/api/state' && lag.frozen) return Response.json(lag.frozen);
    return server.fetch(url, options);
  };
  return { server, lag, fetch };
}

test('en server, der er bagud med sit svar, får ikke det samme sendt én gang til', async () => {
  const { server, lag, fetch } = laggingServer();
  const { store, clock } = device({ server, fetch });
  lag.frozen = await (await server.fetch('/api/state')).json();

  store.commit(upsert(newBook('Første')));
  let status = await store.sync();
  assert.equal(status.phase, 'online');
  assert.equal(server.posts.length, 1);

  // Et halvt minut senere kommer en bog mere. Svaret viser stadig ingen af dem.
  clock.now += 30_000;
  store.commit(upsert(newBook('Anden')));
  status = await store.sync();
  assert.equal(status.phase, 'online');
  assert.equal(status.healed, 0, 'den første bog er ikke væk — serveren er bare bagud');
  assert.equal(server.posts.length, 2, 'kun den nye bog er sendt');
  assert.equal(store.getState().books.length, 2, 'begge bøger står stadig på enheden');

  // Serveren kommer med: intet at sende, heller ikke senere.
  lag.frozen = null;
  clock.now += HEAL_GRACE_MS * 2;
  status = await store.sync();
  assert.equal(status.healed, 0);
  assert.equal(server.posts.length, 2);
  assert.equal((await server.operations()).length, 2, 'hver bog ligger præcis én gang i familiens log');
});

test('mangler det kvitterede stadig efter fristen, er det en rigtig mangel og sendes op igen', async () => {
  const { server, lag, fetch } = laggingServer();
  const { store, clock } = device({ server, fetch });
  lag.frozen = await (await server.fetch('/api/state')).json();
  const book = newBook('Forsvundet');
  store.commit(upsert(book));
  await store.sync();
  assert.equal(server.posts.length, 1);

  clock.now += HEAL_GRACE_MS - 1;
  let status = await store.sync();
  assert.equal(status.healed, 0, 'inden for fristen ventes der');
  assert.equal(server.posts.length, 1);

  clock.now += 1;
  status = await store.sync();
  assert.equal(status.healed, 1);
  assert.equal(server.posts.at(-1).operationId, healIdOf(`book:${book.id}:${book.updatedAt}`));
});

test('et ur, der er skruet tilbage, får ikke fristen til at vare evigt', async () => {
  const { server, lag, fetch } = laggingServer();
  const { store, clock } = device({ server, fetch });
  lag.frozen = await (await server.fetch('/api/state')).json();
  store.commit(upsert(newBook('Uret')));
  await store.sync();

  clock.now -= 365 * 24 * 60 * MINUTE;
  const status = await store.sync();
  assert.equal(status.healed, 1, 'kvitteringen ligger i fremtiden: så gælder fristen ikke længere');
});
