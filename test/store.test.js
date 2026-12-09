import test from 'node:test';
import assert from 'node:assert/strict';
import { BACKUP_KEY, OUTBOX_KEY, REJECTED_KEY, STORAGE_KEY } from '../src/config.js';
import { LEGACY_PRIZE_TIME } from '../src/legacy.js';
import { createBook, createShelfItem, mergeOperations, stableUuid, visibleBooks } from '../src/state.js';
import { createStore } from '../src/store.js';
import { loadLocal, loadRejected, rejectOperation, synchronize } from '../src/sync.js';
import { handleOperations, handleState, STORE_NAME } from '../netlify/lib/handlers.mjs';
import { createMemoryBlobs } from '../netlify/lib/memory-store.mjs';
import { expected, familyBooks, familyOperations, familyState } from '../fixtures/family.js';

/* ---------- testdobler ---------- */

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

// En falsk fetch, der kører de rigtige handlers mod en hukommelses-store,
// med mulighed for at holde svar tilbage og at fejle bestemte kald.
function fakeServer({ operations = [] } = {}) {
  const blobs = createMemoryBlobs();
  const store = blobs.getStore(STORE_NAME);
  const seeded = Promise.all(operations.map(operation => store.setJSON(`operations/${operation.operationId}`, operation)));
  const calls = [];
  const faults = [];
  let gate = null;
  let active = 0;
  let maxActive = 0;

  const fetch = async (url, options = {}) => {
    await seeded;
    const method = options.method || 'GET';
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ url, method, body });
    active += 1;
    maxActive = Math.max(maxActive, active);
    try {
      if (gate) await gate.promise;
      const index = faults.findIndex(fault => fault.match(url, body));
      if (index !== -1) {
        const [fault] = faults.splice(index, 1);
        if (fault.status === 'network') throw new TypeError('Failed to fetch');
        return new Response(JSON.stringify({ error: 'Simuleret' }), { status: fault.status });
      }
      const request = new Request(`https://laeseraket.test${url}`, { method, body: options.body });
      return url === '/api/state'
        ? await handleState(request, { getStore: blobs.getStore })
        : await handleOperations(request, { getStore: blobs.getStore });
    } finally {
      active -= 1;
    }
  };

  return {
    blobs,
    fetch,
    calls,
    posts: () => calls.filter(call => call.method === 'POST').map(call => call.body),
    maxActive: () => maxActive,
    fail(status, match = () => true) {
      faults.push({ status, match });
    },
    hold() {
      let release;
      const promise = new Promise(resolve => { release = resolve; });
      gate = { promise };
      return () => {
        gate = null;
        release();
      };
    },
    async operations() {
      const { blobs: list } = await store.list({ prefix: 'operations/' });
      return Promise.all(list.map(entry => store.get(entry.key, { type: 'json' })));
    },
    async wipe() {
      const { blobs: list } = await store.list();
      for (const entry of list) await store.delete(entry.key);
    }
  };
}

const fakeEvents = () => {
  const listeners = new Map();
  return {
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: type => listeners.delete(type),
    dispatch: (type, event) => listeners.get(type)?.(event),
    has: type => listeners.has(type)
  };
};

let counter = 0;
const nextId = () => `30000000-0000-4000-8000-${(++counter).toString(16).padStart(12, '0')}`;
const fields = (title, pages = 100, reader = 'hugo') => ({ title, author: '', pages, reader, emoji: '🤩', comment: '', date: '2026-12-01' });
const newBook = (title, pages, reader, timestamp = '2026-12-01T10:00:00.000Z') => createBook(fields(title, pages, reader), timestamp, nextId());
const upsert = book => ({ operationId: nextId(), type: 'upsert', createdAt: book.updatedAt, book });
const pagesOf = state => visibleBooks(state).reduce((sum, book) => sum + book.pages, 0);
const tick = () => new Promise(resolve => setImmediate(resolve));

function makeStore(storage, server, extra = {}) {
  const changes = [];
  const statuses = [];
  const store = createStore({
    storage,
    fetch: server.fetch,
    events: extra.events ?? fakeEvents(),
    onChange: state => changes.push(state),
    onStatus: status => statuses.push(status)
  });
  return { store, changes, statuses };
}

/* ---------- W1: tabte opdateringer ---------- */

test('W1: en bog tilføjet mens synkroniseringen venter på svar, overlever svaret', async () => {
  const storage = fakeStorage({ [STORAGE_KEY]: JSON.stringify(familyState) });
  const server = fakeServer({ operations: familyOperations });
  const { store } = makeStore(storage, server);
  const release = server.hold();
  const first = store.sync();
  await tick();
  const late = newBook('Tilføjet undervejs', 77, 'alfred');
  store.commit(upsert(late));
  release();
  await first;
  assert.ok(store.getState().books.some(book => book.id === late.id), 'bogen skal stadig være i hukommelsen');
  assert.ok(storage.json(STORAGE_KEY).books.some(book => book.id === late.id), 'bogen skal stadig være gemt lokalt');
  await store.sync();
  assert.ok((await server.operations()).some(op => op.book?.id === late.id), 'bogen skal nå serveren');
  assert.equal(pagesOf(store.getState()), expected.total + 77);
});

test('W1: en runde der fejler halvvejs taber ikke operationer der blev lagt i kø undervejs', async () => {
  const storage = fakeStorage();
  const server = fakeServer();
  const { store } = makeStore(storage, server);
  const a = upsert(newBook('A', 10));
  const b = upsert(newBook('B', 20));
  store.commit([a, b]);
  server.fail('network', (url, body) => body?.operationId === b.operationId);
  const release = server.hold();
  const pass = store.sync();
  await tick();
  const c = upsert(newBook('C', 30));
  store.commit(c);
  release();
  await pass;
  const outbox = storage.json(OUTBOX_KEY).map(op => op.operationId);
  assert.ok(!outbox.includes(a.operationId), 'A er sendt');
  assert.ok(outbox.includes(b.operationId), 'B venter stadig');
  assert.ok(outbox.includes(c.operationId), 'C venter stadig');
  await store.sync();
  assert.deepEqual(storage.json(OUTBOX_KEY), []);
  assert.equal(pagesOf(store.getState()), 60);
});

test('single-flight: mange samtidige sync()-kald giver aldrig overlappende runder', async () => {
  const storage = fakeStorage();
  const server = fakeServer();
  const { store } = makeStore(storage, server);
  store.commit(upsert(newBook('Én', 5)));
  let inPass = 0;
  let overlap = false;
  const originalFetch = server.fetch;
  // En runde er i gang fra første kald til sidste svar; tæl samtidige runder via statusbeskeder.
  const statuses = [];
  const tracked = createStore({
    storage,
    fetch: async (...args) => {
      inPass += 1;
      if (inPass > 1) overlap = true;
      try {
        return await originalFetch(...args);
      } finally {
        inPass -= 1;
      }
    },
    events: fakeEvents(),
    onStatus: status => statuses.push(status.phase)
  });
  store.destroy();
  const results = await Promise.all(Array.from({ length: 8 }, () => tracked.sync()));
  assert.equal(overlap, false);
  assert.equal(server.maxActive(), 1);
  const passes = statuses.filter(phase => phase === 'syncing').length;
  assert.ok(passes >= 1 && passes <= 2, `forventede 1-2 runder, fik ${passes}`);
  assert.ok(results.every(result => result.phase === 'online'));
});

test('single-flight: et kald under en runde giver præcis én runde mere, og løftet venter på den', async () => {
  const storage = fakeStorage();
  const server = fakeServer();
  const { store, statuses } = makeStore(storage, server);
  const release = server.hold();
  const first = store.sync();
  await tick();
  const book = newBook('Sen', 9);
  store.commit(upsert(book));
  const second = store.sync();
  const third = store.sync();
  release();
  await first;
  const result = await second;
  await third;
  assert.equal(statuses.filter(status => status.phase === 'syncing').length, 2);
  assert.equal(result.pending, 0, 'den opfølgende runde skal have sendt den sene bog');
  assert.ok((await server.operations()).some(op => op.book?.id === book.id));
});

test('sync() afviser aldrig, heller ikke når netværket og onStatus fejler', async () => {
  const storage = fakeStorage();
  const store = createStore({
    storage,
    fetch: async () => { throw new TypeError('offline'); },
    events: fakeEvents(),
    onStatus: () => { throw new Error('visningen fejlede'); }
  });
  store.commit(upsert(newBook('Offline', 3)));
  const result = await store.sync();
  assert.equal(result.phase, 'offline');
  assert.equal(result.pending, 1);
});

/* ---------- W2: giftpillen ---------- */

for (const status of [400, 413, 422]) {
  test(`W2: en operation afvist med ${status} lægges til side, og resten sendes`, async () => {
    const storage = fakeStorage();
    const server = fakeServer();
    const { store } = makeStore(storage, server);
    const poison = upsert(newBook('Gift', 11));
    const fine = upsert(newBook('Fin', 22));
    store.commit([poison, fine]);
    server.fail(status, (url, body) => body?.operationId === poison.operationId);
    const result = await store.sync();
    assert.equal(result.phase, 'online');
    assert.equal(result.pending, 0);
    assert.equal(result.rejected, 1);
    const [entry] = storage.json(REJECTED_KEY);
    assert.equal(entry.operation.operationId, poison.operationId);
    assert.equal(entry.status, status);
    assert.equal(entry.attempts, 1);
    assert.equal(entry.error, 'Simuleret');
    assert.ok(!Number.isNaN(Date.parse(entry.at)));
    const stored = await server.operations();
    assert.ok(stored.some(op => op.operationId === fine.operationId));
    assert.ok(!stored.some(op => op.operationId === poison.operationId));
    // Inden for ventetiden må den afviste version ikke heles op igen og igen.
    const again = await store.sync();
    assert.equal(again.healed, 0);
    assert.equal(server.posts().filter(op => op.book?.id === poison.book.id).length, 1);
  });
}

for (const status of [500, 503, 408, 429, 404, 'network']) {
  test(`W2: ${status} er midlertidigt — operationen bliver i udbakken og status er offline`, async () => {
    const storage = fakeStorage();
    const server = fakeServer();
    const { store } = makeStore(storage, server);
    const op = upsert(newBook('Vent', 5));
    store.commit(op);
    server.fail(status);
    const result = await store.sync();
    assert.equal(result.phase, 'offline');
    assert.equal(result.pending, 1);
    assert.deepEqual(loadRejected(storage), []);
    const retry = await store.sync();
    assert.equal(retry.phase, 'online');
    assert.equal(retry.pending, 0);
  });
}

test('W2: en ægte valideringsfejl fra serveren (ugyldig bog) blokerer ikke køen', async () => {
  const storage = fakeStorage();
  const server = fakeServer();
  const { store } = makeStore(storage, server);
  const broken = { operationId: nextId(), type: 'upsert', createdAt: '2026-12-01T10:00:00.000Z', book: { id: 'ikke-et-uuid' } };
  const fine = upsert(newBook('Fin', 40));
  store.commit([broken, fine]);
  const result = await store.sync();
  assert.equal(result.phase, 'online');
  assert.equal(loadRejected(storage)[0].status, 422);
  assert.equal(loadRejected(storage)[0].error, 'Bog-id skal være et UUID');
});

test('listen over afviste ændringer samler samme version i én post og beholder de 200 nyeste', () => {
  const storage = fakeStorage();
  const op = upsert(newBook('X', 1));
  rejectOperation(op, 422, 'a', storage);
  rejectOperation(op, 422, 'b', storage);
  assert.equal(loadRejected(storage).length, 1);
  assert.equal(loadRejected(storage)[0].error, 'b');
  assert.equal(loadRejected(storage)[0].attempts, 2);
  for (let index = 0; index < 205; index++) rejectOperation(upsert(newBook(`Y${index}`, 1)), 400, '', storage);
  const rejected = loadRejected(storage);
  assert.equal(rejected.length, 200);
  assert.equal(rejected.at(-1).operation.book.title, 'Y204');
});

/* ---------- W3: heling ---------- */

test('W3: efter en tømt server sendes alle lokale poster op igen med deterministiske id\'er', async () => {
  const storage = fakeStorage({ [STORAGE_KEY]: JSON.stringify(familyState) });
  const server = fakeServer({ operations: familyOperations });
  const { store, statuses } = makeStore(storage, server);
  const first = await store.sync();
  assert.equal(first.healed, 0, 'en enhed i takt med serveren heler intet');
  await server.wipe();
  const healedPass = await store.sync();
  assert.equal(healedPass.phase, 'online');
  assert.equal(healedPass.healed, familyBooks.length + 1, '29 bogposter og præmien');
  assert.equal(statuses.at(-1).healed, familyBooks.length + 1);
  const stored = await server.operations();
  const expectedIds = familyBooks.map(book => stableUuid(`heal:book:${book.id}:${book.updatedAt}`));
  for (const id of expectedIds) assert.ok(stored.some(op => op.operationId === id), id);
  assert.ok(stored.some(op => op.operationId === stableUuid(`heal:prize::${familyState.prizeUpdatedAt}`)));
  const folded = mergeOperations(stored);
  assert.equal(folded.books.length, familyBooks.length);
  for (const book of familyBooks) assert.deepEqual(folded.books.find(entry => entry.id === book.id), book);
  assert.equal(folded.prize, familyState.prize);
  // Ingen løkke: næste runde har intet at hele.
  const postsBefore = server.posts().length;
  const quiet = await store.sync();
  assert.equal(quiet.healed, 0);
  assert.equal(server.posts().length, postsBefore);
});

test('W3: to enheder der heler samme post laver samme operation-id', async () => {
  const book = newBook('Kun lokalt', 50);
  const server = fakeServer();
  for (const name of ['a', 'b']) {
    const storage = fakeStorage({ [STORAGE_KEY]: JSON.stringify({ books: [book] }) });
    const { store } = makeStore(storage, server);
    await store.sync();
    assert.equal(store.status().healed, name === 'a' ? 1 : 0);
  }
  const ids = server.posts().map(op => op.operationId);
  assert.deepEqual(ids, [stableUuid(`heal:book:${book.id}:${book.updatedAt}`)]);
});

test('W3: en version der blev sendt i samme runde heles ikke igen', async () => {
  const storage = fakeStorage();
  const server = fakeServer();
  const { store } = makeStore(storage, server);
  const book = newBook('Ny', 12);
  store.commit(upsert(book));
  // Serveren "glemmer" at vise bogen i den samme runde (fx forsinket konsistens).
  const realFetch = server.fetch;
  const forgetful = async (url, options) => {
    const response = await realFetch(url, options);
    if (url !== '/api/state') return response;
    const state = await response.json();
    return new Response(JSON.stringify({ ...state, books: [] }), { status: 200 });
  };
  const store2 = createStore({ storage, fetch: forgetful, events: fakeEvents() });
  store.destroy();
  const result = await store2.sync();
  assert.equal(result.healed, 0);
  assert.equal(server.posts().length, 1);
});

test('W3: hylde, profiler og præmie heles; en v1-migreret præmie heles aldrig', async () => {
  const item = createShelfItem({ reader: 'alfred', status: 'reading', title: 'Halvvejs', pages: 200, progress: 80 }, '2026-12-02T08:00:00.000Z', nextId());
  const local = {
    books: [],
    shelf: [item],
    profiles: { hugo: { avatar: '🦖', updatedAt: '2026-12-02T09:00:00.000Z' } },
    prize: 'Fra v1',
    prizeUpdatedAt: LEGACY_PRIZE_TIME
  };
  const storage = fakeStorage({ [STORAGE_KEY]: JSON.stringify(local) });
  const server = fakeServer();
  const { store } = makeStore(storage, server);
  const result = await store.sync();
  assert.equal(result.healed, 2);
  const types = server.posts().map(op => op.type).sort();
  assert.deepEqual(types, ['profile', 'shelf']);
  const remote = await (await server.fetch('/api/state')).json();
  assert.deepEqual(remote.shelf, [item]);
  assert.deepEqual(remote.profiles, local.profiles);
  assert.equal(remote.prize, '');

  const storage2 = fakeStorage({ [STORAGE_KEY]: JSON.stringify({ ...local, shelf: [], profiles: {}, prize: 'Ny', prizeUpdatedAt: '2026-12-03T00:00:00.000Z' }) });
  const { store: store2 } = makeStore(storage2, server);
  assert.equal((await store2.sync()).healed, 1);
  assert.equal(server.posts().at(-1).type, 'settings');
  assert.equal(server.posts().at(-1).prize, 'Ny');
});

test('W3: en afvist version heles ikke, mens den er i sin ventetid', async () => {
  const book = newBook('Afvist', 13);
  const storage = fakeStorage({ [STORAGE_KEY]: JSON.stringify({ books: [book] }) });
  rejectOperation(upsert(book), 422, 'nej', storage);
  const server = fakeServer();
  const { store } = makeStore(storage, server);
  const result = await store.sync();
  assert.equal(result.healed, 0);
  assert.equal(server.posts().length, 0);
});

/* ---------- W4: genopspil af udbakken ---------- */

test('W4: ventende operationer er synlige efter genindlæsning, selv hvis den gemte tilstand er forældet', () => {
  const pending = newBook('Venter', 123, 'alfred');
  const op = upsert(pending);
  const storage = fakeStorage({ [STORAGE_KEY]: JSON.stringify(familyState), [OUTBOX_KEY]: JSON.stringify([op]) });
  const state = loadLocal(storage);
  assert.equal(pagesOf(state), expected.total + 123);
  // Eksisterende bøger røres ikke: samme rækkefølge og samme felter.
  assert.deepEqual(state.books.slice(0, familyBooks.length), familyBooks);
  assert.equal(JSON.parse(storage.getItem(STORAGE_KEY)).books.length, familyBooks.length, 'genopspil skriver ikke til disken');
});

/* ---------- W5: import ---------- */

test('W5: commit af mange operationer giver én onChange, én skrivning og én runde', async () => {
  const storage = fakeStorage();
  let writes = 0;
  const setItem = storage.setItem;
  storage.setItem = (key, value) => {
    if (key === STORAGE_KEY) writes += 1;
    setItem(key, value);
  };
  const server = fakeServer();
  const { store, changes, statuses } = makeStore(storage, server);
  const ops = Array.from({ length: 12 }, (_, index) => upsert(newBook(`Import ${index}`, 10)));
  store.commit(ops);
  assert.equal(changes.length, 1);
  assert.equal(writes, 1);
  assert.equal(storage.json(OUTBOX_KEY).length, 12);
  await store.sync();
  assert.equal(statuses.filter(status => status.phase === 'syncing').length, 1);
  assert.equal(server.calls.filter(call => call.url === '/api/state').length, 1);
  assert.equal((await server.operations()).length, 12);
});

/* ---------- backup ---------- */

test('backuppen skrives præcis én gang og overskrives aldrig', () => {
  const rawState = JSON.stringify(familyState);
  const rawOutbox = JSON.stringify([upsert(newBook('Kø', 1))]);
  const storage = fakeStorage({ [STORAGE_KEY]: rawState, [OUTBOX_KEY]: rawOutbox });
  loadLocal(storage);
  const backup = storage.json(BACKUP_KEY);
  assert.equal(backup.state, rawState);
  assert.equal(backup.outbox, rawOutbox);
  assert.ok(!Number.isNaN(Date.parse(backup.savedAt)));
  const firstBackup = storage.getItem(BACKUP_KEY);
  storage.setItem(STORAGE_KEY, JSON.stringify({ books: [] }));
  loadLocal(storage);
  assert.equal(storage.getItem(BACKUP_KEY), firstBackup);
});

test('backup: ingen backup uden gemt tilstand, outbox null når den mangler, og fejl vælter aldrig opstarten', () => {
  const empty = fakeStorage();
  loadLocal(empty);
  assert.equal(empty.getItem(BACKUP_KEY), null);

  const noOutbox = fakeStorage({ [STORAGE_KEY]: JSON.stringify(familyState) });
  loadLocal(noOutbox);
  assert.equal(noOutbox.json(BACKUP_KEY).outbox, null);

  const full = fakeStorage({ [STORAGE_KEY]: JSON.stringify(familyState) });
  const setItem = full.setItem;
  full.setItem = (key, value) => {
    if (key === BACKUP_KEY) throw new DOMException('Lageret er fuldt', 'QuotaExceededError');
    setItem(key, value);
  };
  assert.equal(pagesOf(loadLocal(full)), expected.total);

  // En testdobbelt med kun getItem/setItem (som de gamle tests bruger).
  const values = new Map([[STORAGE_KEY, JSON.stringify(familyState)]]);
  const minimal = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  assert.equal(pagesOf(loadLocal(minimal)), expected.total);
  assert.ok(values.has(BACKUP_KEY));
});

/* ---------- faner og familiedata ---------- */

test('storage-hændelser fra en anden fane flettes ind, så ingen fane overskriver den anden', () => {
  const events = fakeEvents();
  const storage = fakeStorage();
  const { store, changes } = makeStore(storage, fakeServer(), { events });
  const mine = newBook('Min', 10);
  store.commit(upsert(mine));
  const theirs = newBook('Deres', 20);
  events.dispatch('storage', { key: STORAGE_KEY, newValue: JSON.stringify({ books: [theirs], muted: true }) });
  assert.deepEqual(store.getState().books.map(book => book.title).sort(), ['Deres', 'Min']);
  assert.equal(store.getState().muted, false, 'lyd er en indstilling pr. enhed');
  assert.equal(changes.length, 2);
  events.dispatch('storage', { key: 'noget-andet', newValue: '{}' });
  events.dispatch('storage', { key: STORAGE_KEY, newValue: 'ikke json' });
  events.dispatch('storage', { key: STORAGE_KEY, newValue: null });
  assert.equal(changes.length, 2);
  store.destroy();
  assert.equal(events.has('storage'), false);
});

test('createStore virker uden addEventListener (fx i Node)', () => {
  const store = createStore({ storage: fakeStorage(), fetch: async () => { throw new Error('x'); }, events: {} });
  assert.deepEqual(store.getState().books, []);
  assert.equal(store.status().phase, 'idle');
});

test('patchLocal ændrer kun lokale felter og laver ingen operation', () => {
  const storage = fakeStorage({ [STORAGE_KEY]: JSON.stringify(familyState) });
  const { store, changes } = makeStore(storage, fakeServer());
  store.patchLocal({ muted: true, celebrated: [25, 50], prize: 'Snydt', books: [] });
  assert.equal(store.getState().muted, true);
  assert.deepEqual(store.getState().celebrated, [25, 50]);
  assert.equal(store.getState().prize, familyState.prize);
  assert.equal(store.getState().books.length, familyBooks.length);
  assert.equal(storage.getItem(OUTBOX_KEY), null);
  assert.equal(storage.json(STORAGE_KEY).muted, true);
  assert.equal(changes.length, 1);
});

test('familiens data: opgradering med gammel tilstand og en ventende gammel operation', async () => {
  const pending = upsert(newBook('Ny bog', 123, 'alfred'));
  const storage = fakeStorage({ [STORAGE_KEY]: JSON.stringify(familyState), [OUTBOX_KEY]: JSON.stringify([pending]) });
  const server = fakeServer({ operations: familyOperations });
  const { store } = makeStore(storage, server);
  const result = await store.sync();
  assert.equal(result.phase, 'online');
  assert.equal(result.healed, 0);
  assert.equal(result.pending, 0);
  const state = store.getState();
  assert.equal(pagesOf(state), expected.total + 123);
  for (const [reader, { books, pages }] of Object.entries(expected.readers)) {
    const own = visibleBooks(state).filter(book => book.reader === reader);
    const extra = reader === 'alfred' ? 1 : 0;
    assert.equal(own.length, books + extra, reader);
    assert.equal(own.reduce((sum, book) => sum + book.pages, 0), pages + extra * 123, reader);
  }
  assert.equal(state.books.filter(book => book.deletedAt).length, 1);
  assert.equal(server.posts().length, 1);
});

test('synchronize() er stadig én runde: én POST og én GET for én ventende operation', async () => {
  const values = new Map();
  globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const server = fakeServer();
  globalThis.fetch = server.fetch;
  const book = newBook('Gammel API', 8);
  const op = upsert(book);
  values.set(OUTBOX_KEY, JSON.stringify([op]));
  const result = await synchronize({ books: [book] });
  assert.deepEqual(server.calls.map(call => [call.url, call.method]), [['/api/operations', 'POST'], ['/api/state', 'GET']]);
  assert.equal(result.books[0].title, 'Gammel API');
  assert.deepEqual(JSON.parse(values.get(OUTBOX_KEY)), []);
});

test('fuldt lager: det hentede vises alligevel, status siger online — og enhedens egne ændringer afvises stadig helt', async () => {
  const remoteBook = createBook({ title: 'Fra den anden enhed', author: '', pages: 111, reader: 'marie', emoji: '🤩', comment: '', date: '2026-12-08' }, '2026-12-08T10:00:00.000Z', stableUuid('fuld-disk'));
  const server = fakeServer({ operations: [...familyOperations, { operationId: stableUuid('fuld-disk-op'), type: 'upsert', createdAt: remoteBook.updatedAt, book: remoteBook }] });
  const storage = fakeStorage({ [STORAGE_KEY]: JSON.stringify(familyState) });
  const changes = [];
  const statuses = [];
  const store = createStore({ storage, fetch: server.fetch, events: null, onChange: state => changes.push(state), onStatus: status => statuses.push(status) });
  const saved = storage.values.get(STORAGE_KEY);
  storage.setItem = () => { throw new DOMException('Lageret er fuldt', 'QuotaExceededError'); };
  const status = await store.sync();
  assert.equal(status.phase, 'online');
  assert.equal(status.storageFull, true);
  assert.equal(statuses.at(-1).phase, 'online');
  assert.ok(store.getState().books.some(book => book.id === remoteBook.id), 'den nye bog er i tilstanden');
  assert.ok(changes.at(-1).books.some(book => book.id === remoteBook.id), 'visningen har fået den');
  assert.equal(storage.values.get(STORAGE_KEY), saved, 'lageret er urørt');
  // En ændring på enheden selv gemmes ikke halvt: den afvises, og intet ændres.
  const before = store.getState();
  assert.throws(() => store.commit({ operationId: stableUuid('lokal'), type: 'upsert', createdAt: '2026-12-09T10:00:00.000Z', book: { ...remoteBook, id: stableUuid('lokal-bog') } }));
  assert.equal(store.getState(), before);
  assert.equal(storage.values.get(OUTBOX_KEY), undefined);
  // Når der er plads igen, gemmes det hentede ved næste runde, og meldingen forsvinder.
  delete storage.setItem;
  storage.setItem = (key, value) => storage.values.set(key, String(value));
  const again = await store.sync();
  assert.equal(again.storageFull, false);
  assert.ok(storage.json(STORAGE_KEY).books.some(book => book.id === remoteBook.id));
});
