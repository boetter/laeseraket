import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { handleOperations, handleState, MAX_BYTES, MAX_DEPTH, READ_CONCURRENCY, STORE_NAME, tooDeep } from '../netlify/lib/handlers.mjs';
import { MAX_OPERATION_BYTES } from '../src/config.js';
import { createMemoryBlobs } from '../netlify/lib/memory-store.mjs';
import { createShelfItem, finishShelfItem, mergeOperations, stableUuid } from '../src/state.js';
import { LEGACY_BLOB_KEY, LEGACY_STORE, migrateLegacyState } from '../src/legacy.js';
import { expected, familyOperations, familyState } from '../fixtures/family.js';

// De frosne v2-funktioner importerer '@netlify/blobs', som ikke er installeret i testmiljøet.
// En resolve-hook peger pakken over på hukommelses-storen, så den gamle server kan køre side om side med den nye.
const hooks = `export async function resolve(specifier, context, next) {
  if (specifier === '@netlify/blobs') {
    return { url: 'data:text/javascript,export const getStore = (...args) => globalThis.__laeseraketBlobs.getStore(...args);', shortCircuit: true };
  }
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);
const { default: frozenOperations } = await import('../fixtures/v2-server/operations.mjs');
const { default: frozenState } = await import('../fixtures/v2-server/state.mjs');

const ORIGIN = 'https://laeseraket.example';
const FIXED_NOW = () => new Date('2026-12-09T08:30:00.000Z');
const book = {
  id: '123e4567-e89b-42d3-a456-426614174000', title: 'Bog', author: '', pages: 10, reader: 'hugo', emoji: '😂', comment: '', date: '2026-08-10',
  createdAt: '2026-08-10T10:00:00.000Z', updatedAt: '2026-08-10T10:00:00.000Z', deletedAt: null
};
const upsert = { operationId: '123e4567-e89b-42d3-a456-426614174010', type: 'upsert', createdAt: '2026-08-10T10:00:00.000Z', book };

const post = (body, init = {}) => new Request(`${ORIGIN}/api/operations`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), ...init });
const getState = () => new Request(`${ORIGIN}/api/state`);
const totals = books => {
  const visible = books.filter(entry => !entry.deletedAt);
  const readers = {};
  for (const id of ['marie', 'jacob', 'alfred', 'hugo']) {
    const own = visible.filter(entry => entry.reader === id);
    readers[id] = { books: own.length, pages: own.reduce((sum, entry) => sum + entry.pages, 0) };
  }
  return { total: visible.reduce((sum, entry) => sum + entry.pages, 0), bookCount: visible.length, readers };
};

async function send(blobs, operation) {
  const response = await handleOperations(post(operation), { getStore: blobs.getStore, now: FIXED_NOW });
  assert.equal(response.status, 201, JSON.stringify(operation));
  return response;
}

async function readState(blobs) {
  const response = await handleState(getState(), { getStore: blobs.getStore });
  assert.equal(response.status, 200);
  return response.json();
}

test('gyldig operation giver 201 og skriver både operation og dateret snapshot', async () => {
  const blobs = createMemoryBlobs();
  const response = await send(blobs, upsert);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(blobs.dump(), {
    [STORE_NAME]: {
      [`operations/${upsert.operationId}`]: upsert,
      [`snapshots/2026-12-09/${upsert.operationId}`]: upsert
    }
  });
});

test('gentaget upload er idempotent og overskriver aldrig den første version', async () => {
  const blobs = createMemoryBlobs();
  await send(blobs, upsert);
  await send(blobs, upsert);
  await send(blobs, { ...upsert, book: { ...book, title: 'Forfalsket', updatedAt: '2026-12-01T10:00:00.000Z' } });
  const stored = blobs.dump()[STORE_NAME];
  assert.equal(Object.keys(stored).length, 2);
  assert.equal(stored[`operations/${upsert.operationId}`].book.title, 'Bog');
  const state = await readState(blobs);
  assert.equal(state.books.length, 1);
  assert.equal(state.books[0].title, 'Bog');
});

test('ugyldige operationer afvises med 422 og en dansk fejl — og intet gemmes', async () => {
  const blobs = createMemoryBlobs();
  const cases = [
    [{ ...upsert, book: { ...book, reader: 'attacker' } }, 'Ukendt læser'],
    [{ ...upsert, book: { ...book, pages: 0 } }, 'Sidetal skal være et heltal mellem 1 og 10.000'],
    [{ ...upsert, operationId: 'x' }, 'Operation-id skal være et UUID'],
    [{ ...upsert, type: 'slet-alt' }, 'Ukendt eller ugyldig operation'],
    [{ operationId: upsert.operationId, type: 'shelf', createdAt: upsert.createdAt, item: { id: 'x' } }, 'Hyldebogens id skal være et UUID'],
    [{ operationId: upsert.operationId, type: 'profile', createdAt: upsert.createdAt, updatedAt: upsert.createdAt, reader: '__proto__', avatar: '🦊' }, 'Ukendt læser'],
    [null, 'Operation-id skal være et UUID'],
    [[], 'Operation-id skal være et UUID'],
    ['"tekst"', 'Operation-id skal være et UUID']
  ];
  for (const [operation, error] of cases) {
    const response = await handleOperations(post(typeof operation === 'string' ? operation : JSON.stringify(operation)), { getStore: blobs.getStore });
    assert.equal(response.status, 422);
    assert.deepEqual(await response.json(), { error });
  }
  assert.deepEqual(blobs.dump(), {});
});

test('for store anmodninger giver 413 — med, uden og med forkert content-length', async () => {
  const blobs = createMemoryBlobs();
  const deps = { getStore: blobs.getStore };
  const huge = JSON.stringify({ ...upsert, padding: 'x'.repeat(MAX_BYTES) });
  const declared = await handleOperations(post(huge, { headers: { 'content-length': String(huge.length) } }), deps);
  assert.equal(declared.status, 413);
  assert.deepEqual(await declared.json(), { error: 'Anmodningen er for stor' });
  // En streng som krop giver ingen content-length på Request-objektet.
  const undeclared = post(huge);
  assert.equal(undeclared.headers.get('content-length'), null);
  assert.equal((await handleOperations(undeclared, deps)).status, 413);
  const lying = await handleOperations(post(huge, { headers: { 'content-length': '100' } }), deps);
  assert.equal(lying.status, 413);
  const stream = new ReadableStream({
    pull(controller) {
      controller.enqueue(new TextEncoder().encode('x'.repeat(4096)));
    }
  });
  const endless = await handleOperations(new Request(`${ORIGIN}/api/operations`, { method: 'POST', body: stream, duplex: 'half' }), deps);
  assert.equal(endless.status, 413, 'en uendelig strøm afbrydes');
  // Multibyte-tegn tælles som bytes, ikke som tegn.
  const emojiPadded = JSON.stringify({ ...upsert, padding: '🚀'.repeat(MAX_BYTES / 4) });
  assert.ok(emojiPadded.length < MAX_BYTES * 2 && new TextEncoder().encode(emojiPadded).length > MAX_BYTES);
  assert.equal((await handleOperations(post(emojiPadded), deps)).status, 413);
  // Præcis på grænsen er tilladt.
  const base = JSON.stringify({ ...upsert, padding: '' });
  const exact = JSON.stringify({ ...upsert, padding: 'x'.repeat(MAX_BYTES - new TextEncoder().encode(base).length) });
  assert.equal(new TextEncoder().encode(exact).length, MAX_BYTES);
  assert.equal((await handleOperations(post(exact), { ...deps, now: FIXED_NOW })).status, 201);
  assert.deepEqual(Object.keys(blobs.dump()[STORE_NAME]).length, 2);
});

test('ugyldig JSON giver 400', async () => {
  const blobs = createMemoryBlobs();
  for (const body of ['{', '', 'undefined', '{"a":1}x']) {
    const response = await handleOperations(post(body), { getStore: blobs.getStore });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'Ugyldig JSON' });
  }
});

test('forkert metode giver 405 med Allow-header', async () => {
  const blobs = createMemoryBlobs();
  for (const method of ['GET', 'PUT', 'DELETE', 'HEAD']) {
    const response = await handleOperations(new Request(`${ORIGIN}/api/operations`, { method }), { getStore: blobs.getStore });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'POST');
  }
  for (const method of ['POST', 'PUT', 'DELETE']) {
    const response = await handleState(new Request(`${ORIGIN}/api/state`, { method, body: method === 'POST' ? '{}' : undefined }), { getStore: blobs.getStore });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'GET');
    assert.deepEqual(await response.json(), { error: 'Metoden understøttes ikke' });
  }
});

test('GET state folder loggen oven på den migrerede v1-base', async () => {
  const legacy = {
    books: [
      { id: 1_754_000_000_000, t: 'Mumitroldene', a: 'Tove Jansson', p: 180, r: 'marie', e: '🤩', c: '', d: '2026-08-10' },
      { id: 1_754_000_100_000, t: 'Hobbitten', a: 'Tolkien', p: 310, r: 'jacob', e: '😍', c: '', d: '2026-08-11' }
    ],
    prize: 'Tur i biffen',
    celebrated: [25]
  };
  const blobs = createMemoryBlobs({ seed: { [LEGACY_STORE]: { [LEGACY_BLOB_KEY]: legacy } } });
  const base = migrateLegacyState(legacy);
  const edit = { operationId: stableUuid('ret'), type: 'upsert', createdAt: '2026-08-12T10:00:00.000Z', book: { ...base.books[0], pages: 200, updatedAt: '2026-08-12T10:00:00.000Z' } };
  await send(blobs, edit);
  await send(blobs, upsert);
  const state = await readState(blobs);
  assert.deepEqual(state, JSON.parse(JSON.stringify(mergeOperations([edit, upsert], migrateLegacyState(legacy)))));
  assert.equal(state.books.length, 3);
  assert.equal(state.books.find(entry => entry.title === 'Mumitroldene').pages, 200);
  assert.equal(state.prize, 'Tur i biffen');
  assert.deepEqual(state.shelf, []);
  assert.deepEqual(state.profiles, {});
  assert.deepEqual(Object.keys(state), ['books', 'prize', 'prizeUpdatedAt', 'celebrated', 'muted', 'shelf', 'profiles']);
});

test('GET state uden data og med en v1-store der fejler giver en tom tilstand', async () => {
  const blobs = createMemoryBlobs({ seed: { [LEGACY_STORE]: { [LEGACY_BLOB_KEY]: { books: [{ id: 1, t: 'x', p: 1, r: 'hugo' }] } } } });
  // Fejlen rammes målrettet på v1-storen: GET læser nu også pakken, så "næste get" er ikke længere v1-basen.
  const getStore = name => {
    const store = blobs.getStore(name);
    return name === LEGACY_STORE ? { ...store, get: async () => { throw new Error('Simuleret fejl i v1-storen'); } } : store;
  };
  const state = await (await handleState(getState(), { getStore })).json();
  assert.deepEqual(state, { books: [], shelf: [], profiles: {}, prize: '', prizeUpdatedAt: '', celebrated: [], muted: false });
});

test('GET state læser alle 1.500 operationer med begrænset samtidighed', async () => {
  const blobs = createMemoryBlobs();
  const operations = Array.from({ length: 1500 }, (_, n) => ({
    ...upsert,
    operationId: stableUuid(`mange-${n}`),
    book: { ...book, id: stableUuid(`bog-${n}`), pages: 1 + (n % 50) }
  }));
  for (const operation of operations) await send(blobs, operation);
  let inFlight = 0;
  let peak = 0;
  let reads = 0;
  const getStore = name => {
    const store = blobs.getStore(name);
    return {
      ...store,
      async get(key, options) {
        inFlight += 1;
        reads += 1;
        peak = Math.max(peak, inFlight);
        await new Promise(resolve => setImmediate(resolve));
        try {
          return await store.get(key, options);
        } finally {
          inFlight -= 1;
        }
      }
    };
  };
  const response = await handleState(getState(), { getStore });
  const state = await response.json();
  assert.equal(state.books.length, 1500);
  assert.equal(totals(state.books).total, operations.reduce((sum, op) => sum + op.book.pages, 0));
  assert.ok(peak <= READ_CONCURRENCY, `højst ${READ_CONCURRENCY} samtidige læsninger, men var ${peak}`);
  assert.ok(peak > 1, 'læsningerne skal stadig ske parallelt');
  assert.equal(reads, 1502, 'alle operationer plus pakken og v1-basen');
});

test('GET state skærer ikke ældre operationer fra, heller ikke ud over 5.000', async () => {
  const blobs = createMemoryBlobs();
  const store = blobs.getStore(STORE_NAME);
  for (let n = 0; n < 5200; n++) {
    const operation = { ...upsert, operationId: stableUuid(`lang-${n}`), book: { ...book, id: stableUuid(`lang-bog-${n}`) } };
    await store.setJSON(`operations/${operation.operationId}`, operation, { onlyIfNew: true });
  }
  const state = await readState(blobs);
  assert.equal(state.books.length, 5200, 'den gamle slice(-5000) ville have skjult 200 tilfældige bøger');
});

test('en listet blob der læses som null springes over', async () => {
  const blobs = createMemoryBlobs();
  await send(blobs, upsert);
  const second = { ...upsert, operationId: stableUuid('forsvinder'), book: { ...book, id: stableUuid('forsvundet-bog') } };
  await send(blobs, second);
  const getStore = name => {
    const store = blobs.getStore(name);
    return { ...store, get: (key, options) => (key.endsWith(second.operationId) ? Promise.resolve(null) : store.get(key, options)) };
  };
  const state = await (await handleState(getState(), { getStore })).json();
  assert.deepEqual(state.books.map(entry => entry.id), [book.id]);
});

test('hyldebøger, afslutning og profiler går gennem serveren', async () => {
  const blobs = createMemoryBlobs();
  const T = '2026-12-09T09:00:00.000Z';
  const item = createShelfItem({ reader: 'hugo', status: 'reading', title: 'Ronja Røverdatter', pages: 240, progress: 30 }, T, stableUuid('ronja'));
  const wish = createShelfItem({ reader: 'marie', status: 'wish', title: 'Momo' }, T, stableUuid('momo'));
  await send(blobs, { operationId: stableUuid('s1'), type: 'shelf', createdAt: T, item });
  await send(blobs, { operationId: stableUuid('s2'), type: 'shelf', createdAt: T, item: wish });
  await send(blobs, { operationId: stableUuid('p1'), type: 'profile', createdAt: T, updatedAt: T, reader: 'hugo', avatar: '🦖' });
  let state = await readState(blobs);
  assert.equal(state.shelf.length, 2);
  assert.deepEqual(state.books, []);
  assert.deepEqual(state.profiles, { hugo: { avatar: '🦖', updatedAt: T } });
  // To enheder afslutter samme bog — siderne må kun tælle én gang.
  for (const [n, timestamp] of [[1, '2026-12-09T10:00:00.000Z'], [2, '2026-12-09T10:00:02.000Z']]) {
    const done = finishShelfItem(item, { pages: 240, date: '2026-12-09', emoji: '🤩' }, timestamp);
    await send(blobs, { operationId: stableUuid(`fb${n}`), type: 'upsert', createdAt: timestamp, book: done.book });
    await send(blobs, { operationId: stableUuid(`fi${n}`), type: 'shelf', createdAt: timestamp, item: done.item });
  }
  state = await readState(blobs);
  assert.equal(state.books.length, 1);
  assert.equal(totals(state.books).total, 240);
  assert.equal(state.shelf.find(entry => entry.id === item.id).finishedAt, '2026-12-09T10:00:02.000Z');
});

test('familiens operationslog gennem serveren giver de forventede tal', async () => {
  const blobs = createMemoryBlobs();
  for (const operation of familyOperations) await send(blobs, operation);
  const state = await readState(blobs);
  assert.equal(state.books.length, 29);
  assert.deepEqual(totals(state.books), expected);
  assert.equal(state.prize, familyState.prize);
});

test('den frosne server og den nye server giver samme svar på samme store (bortset fra shelf/profiles)', async () => {
  for (let seed = 1; seed <= 25; seed++) {
    const legacy = seed % 2 ? { books: [{ id: 1_754_000_000_000 + seed, t: 'Mumitroldene', a: '', p: 100 + seed, r: 'alfred', e: '😂', c: '', d: '2026-08-10' }], prize: 'Biffen' } : null;
    const blobs = createMemoryBlobs({ seed: legacy ? { [LEGACY_STORE]: { [LEGACY_BLOB_KEY]: legacy } } : {} });
    globalThis.__laeseraketBlobs = blobs;
    const operations = familyOperations.filter((_, index) => (index * 7 + seed) % 3 !== 0);
    for (const operation of operations) {
      const oldResponse = await frozenOperations(post(operation));
      assert.equal(oldResponse.status, 201);
    }
    const before = await (await frozenState(getState())).json();
    const after = await readState(blobs);
    assert.deepEqual({ ...after, shelf: undefined, profiles: undefined }, { ...before, shelf: undefined, profiles: undefined });
  }
});

test('den frosne klient synkroniserer mod den nye server uden at miste noget', async () => {
  const { synchronize, commit, loadLocal } = await import('../fixtures/v2-app/src/sync.js');
  const frozenStateModule = await import('../fixtures/v2-app/src/state.js');
  const blobs = createMemoryBlobs();
  for (const operation of familyOperations) await send(blobs, operation);
  // Én enhed med den gamle klient og familiens lokale kopi.
  const values = new Map([['familielaeseraket-v2', JSON.stringify(familyState)]]);
  globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  globalThis.fetch = async (url, options = {}) => {
    const request = new Request(`${ORIGIN}${url}`, { method: options.method || 'GET', headers: options.headers, body: options.body });
    return url.includes('operations') ? handleOperations(request, { getStore: blobs.getStore }) : handleState(request, { getStore: blobs.getStore });
  };
  let local = loadLocal();
  const created = frozenStateModule.createBook({ title: 'Pippi', author: 'Astrid Lindgren', pages: 120, reader: 'alfred', emoji: '😂', comment: '', date: '2026-12-09' });
  local = commit(local, { operationId: frozenStateModule.uuid(), type: 'upsert', createdAt: frozenStateModule.now(), book: created });
  // En ny klient har imens lagt hyldebøger og profiler på serveren.
  const T = '2026-12-09T09:00:00.000Z';
  const item = createShelfItem({ reader: 'hugo', status: 'reading', title: 'Ronja', pages: 240 }, T, stableUuid('ronja-sync'));
  await send(blobs, { operationId: stableUuid('sync-s'), type: 'shelf', createdAt: T, item });
  await send(blobs, { operationId: stableUuid('sync-p'), type: 'profile', createdAt: T, updatedAt: T, reader: 'hugo', avatar: '🦖' });
  const statuses = [];
  local = await synchronize(local, status => statuses.push(status.phase));
  assert.deepEqual(statuses, ['syncing', 'online']);
  assert.deepEqual(JSON.parse(values.get('familielaeseraket-outbox-v2')), []);
  const visible = frozenStateModule.visibleBooks(local);
  assert.equal(visible.length, 29);
  assert.equal(visible.reduce((sum, entry) => sum + entry.pages, 0), 9673 + 120);
  // Serveren har nu også den gamle klients bog.
  const server = await readState(blobs);
  assert.equal(totals(server.books).total, 9673 + 120);
  assert.equal(server.shelf.length, 1);
});

/* ---------- dybt indlejrede operationer ---------- */

// En gyldig bog-operation med ekstra data indlejret, så operationen i alt er `depth` niveauer dyb
// (operationen selv er niveau 1, bogen niveau 2).
function nested(depth, id = 'dyb') {
  let extra = { bund: true };
  for (let level = 3; level < depth; level++) extra = { videre: extra };
  return { ...upsert, operationId: stableUuid(`op-${id}-${depth}`), book: { ...book, id: stableUuid(`bog-${id}-${depth}`), ekstra: extra } };
}

test('grænsen for operationer bor ét sted', () => {
  assert.equal(MAX_BYTES, MAX_OPERATION_BYTES);
  assert.equal(MAX_OPERATION_BYTES, 16_384);
});

test('tooDeep tæller niveauer uden rekursion og stopper ved grænsen', () => {
  assert.equal(MAX_DEPTH, 8);
  assert.equal(tooDeep(nested(8)), false);
  assert.equal(tooDeep(nested(9)), true);
  assert.equal(tooDeep(null), false);
  assert.equal(tooDeep('tekst'), false);
  assert.equal(tooDeep([[[[[[[[1]]]]]]]]), false, 'otte lister i hinanden');
  assert.equal(tooDeep([[[[[[[[[1]]]]]]]]]), true, 'ni lister i hinanden');
  let deep = {};
  for (let level = 0; level < 200_000; level++) deep = { a: deep };
  assert.equal(tooDeep(deep), true, 'en meget dyb værdi vælter ikke tjekket');
});

test('en operation dybere end 8 niveauer afvises med 422, før den valideres — 8 niveauer er fint', async () => {
  const blobs = createMemoryBlobs();
  const deps = { getStore: blobs.getStore, now: FIXED_NOW };
  const deep = await handleOperations(post(nested(9)), deps);
  assert.equal(deep.status, 422);
  assert.deepEqual(await deep.json(), { error: 'Operationen er for dybt indlejret' });
  // Også selv om resten af operationen er ugyldig: dybden tjekkes først.
  const deepAndBroken = await handleOperations(post({ ...nested(9), operationId: 'x' }), deps);
  assert.deepEqual(await deepAndBroken.json(), { error: 'Operationen er for dybt indlejret' });
  assert.deepEqual(blobs.dump(), {});
  const fine = await handleOperations(post(nested(8)), deps);
  assert.equal(fine.status, 201);
  const state = await readState(blobs);
  assert.deepEqual(state.books[0].ekstra, nested(8).book.ekstra, 'ukendte felter bevares');
});

test('én forgiftet, meget dyb operation i lageret tager ikke familiens logbog med i faldet', async () => {
  const blobs = createMemoryBlobs();
  for (const operation of familyOperations) await send(blobs, operation);
  // JSON.stringify kan ikke selv skrive så dyb en værdi, så teksten bygges i hånden og gemmes rå.
  const poison = { ...upsert, operationId: stableUuid('gift'), book: { ...book, id: stableUuid('gift-bog') } };
  const text = JSON.stringify(poison).replace(/}$/, `,"ekstra":${'{"videre":'.repeat(5000)}1${'}'.repeat(5000)}}`);
  await blobs.getStore(STORE_NAME).set(`operations/${poison.operationId}`, text);
  assert.equal(tooDeep(JSON.parse(text)), true);
  const response = await handleState(getState(), { getStore: blobs.getStore });
  assert.equal(response.status, 200);
  const state = await response.json();
  assert.equal(state.books.length, 29);
  assert.deepEqual(totals(state.books), expected);
  assert.ok(!state.books.some(entry => entry.id === poison.book.id));
});

test('nye operationer skal bære stempler, som en rigtig klient skriver — det gemte læses løst som før', async () => {
  const blobs = createMemoryBlobs();
  const deps = { getStore: blobs.getStore, now: FIXED_NOW };
  const odd = ['Wed, 01 Jan 2020 00:00:00 GMT', '9999-12-31T23:59:59.999Z', 'december 3, 2026', '2026-08-10T10:00:00Z', '2100-01-01T00:00:00.000Z'];
  const item = createShelfItem({ reader: 'hugo', status: 'reading', title: 'Momo', pages: 200 }, '2026-12-01T10:00:00.000Z', stableUuid('hylde'));
  for (const stamp of odd) {
    const variants = [
      { ...upsert, operationId: stableUuid(`a${stamp}`), book: { ...book, updatedAt: stamp } },
      { ...upsert, operationId: stableUuid(`b${stamp}`), createdAt: stamp },
      { ...upsert, operationId: stableUuid(`c${stamp}`), book: { ...book, deletedAt: stamp } },
      { operationId: stableUuid(`d${stamp}`), type: 'shelf', createdAt: item.createdAt, item: { ...item, finishedAt: stamp } },
      { operationId: stableUuid(`e${stamp}`), type: 'profile', createdAt: item.createdAt, updatedAt: stamp, reader: 'hugo', avatar: '👽' },
      { operationId: stableUuid(`f${stamp}`), type: 'settings', createdAt: item.createdAt, updatedAt: stamp, prize: 'Spam' }
    ];
    for (const operation of variants) {
      const response = await handleOperations(post(operation), deps);
      assert.equal(response.status, 422, JSON.stringify(operation));
      assert.equal(typeof (await response.json()).error, 'string');
    }
  }
  assert.deepEqual(blobs.dump(), {}, 'intet er skrevet');
  // Det, der allerede ligger i lageret (fx fra før reglen), læses præcis som før.
  const stored = { ...upsert, operationId: stableUuid('gammel'), createdAt: 'december 3, 2026', book: { ...book, updatedAt: 'Wed, 01 Jan 2020 00:00:00 GMT' } };
  await blobs.getStore(STORE_NAME).setJSON(`operations/${stored.operationId}`, stored);
  const state = await readState(blobs);
  assert.deepEqual(state.books, [stored.book]);
  assert.deepEqual(state.books, mergeOperations([stored]).books);
});
