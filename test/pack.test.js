import test from 'node:test';
import { Buffer } from 'node:buffer';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { isDeepStrictEqual } from 'node:util';
import { handleOperations, handleState, MAX_DEPTH, STORE_NAME } from '../netlify/lib/handlers.mjs';
import { PACK_KEY, PACK_MIN_NEW } from '../netlify/lib/pack.mjs';
import { createMemoryBlobs } from '../netlify/lib/memory-store.mjs';
import { emptyState, mergeOperations } from '../src/state.js';
import { LEGACY_BLOB_KEY, LEGACY_STORE, migrateLegacyState } from '../src/legacy.js';
import { AVATARS, EMOJIS, READERS } from '../src/config.js';

// Pakken (packs/operations-v1) må kun gøre GET /api/state billigere — aldrig ændre svaret.
// Facit regnes her uden én linje pakkekode: list, læs hver blob, drop for dybe, fold
// oven på v1-basen. Hvert svar skal være tegn-for-tegn det samme som facit.

// Den frosne v2-server importerer '@netlify/blobs'; peg den over på hukommelses-storen (som i handlers.test.js).
const hooks = `export async function resolve(specifier, context, next) {
  if (specifier === '@netlify/blobs') {
    return { url: 'data:text/javascript,export const getStore = (...args) => globalThis.__laeseraketBlobs.getStore(...args);', shortCircuit: true };
  }
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);
const { default: frozenState } = await import('../fixtures/v2-server/state.mjs');

const ORIGIN = 'https://laeseraket.example';
const getRequest = () => new Request(`${ORIGIN}/api/state`);

// mulberry32 — seedet PRNG, så en fejl altid kan genskabes ud fra seed.
function makeRandom(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const random = {
    next,
    chance: p => next() < p,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: list => list[Math.floor(next() * list.length)],
    hex: length => Array.from({ length }, () => Math.floor(next() * 16).toString(16)).join(''),
    uuid: () => `${random.hex(8)}-${random.hex(4)}-4${random.hex(3)}-${random.pick(['8', '9', 'a', 'b'])}${random.hex(3)}-${random.hex(12)}`
  };
  return random;
}

// ---------- Facit uden pakke ----------

function referenceTooDeep(value) {
  const stack = [[value, 1]];
  while (stack.length) {
    const [current, depth] = stack.pop();
    if (current === null || typeof current !== 'object') continue;
    if (depth > MAX_DEPTH) return true;
    for (const child of Object.values(current)) stack.push([child, depth + 1]);
  }
  return false;
}

async function referenceBody(blobs) {
  const store = blobs.getStore(STORE_NAME);
  const { blobs: listed } = await store.list({ prefix: 'operations/' });
  const operations = [];
  for (const blob of listed) operations.push(await store.get(blob.key, { type: 'json' }));
  const usable = operations.filter(operation => operation && !referenceTooDeep(operation));
  let base = emptyState();
  try {
    const legacy = await blobs.getStore(LEGACY_STORE).get(LEGACY_BLOB_KEY, { type: 'json' });
    if (legacy) base = migrateLegacyState(legacy);
  } catch {
    base = emptyState();
  }
  return JSON.stringify(mergeOperations(usable, base));
}

async function getBody(blobs, options = {}) {
  const response = await handleState(getRequest(), { getStore: blobs.getStore, ...options });
  assert.equal(response.status, 200);
  return response.text();
}

const readCalls = (blobs, from) => blobs.calls.slice(from).filter(call => call.method === 'get');
const packWrites = (blobs, from) => blobs.calls.slice(from).filter(call => call.method === 'setJSON' && call.key === PACK_KEY);
const operationReads = (blobs, from) => readCalls(blobs, from).filter(call => call.key.startsWith('operations/'));

// ---------- Tilfældige lagre ----------

// Bevidst få tidsstempler, så ens createdAt og ens updatedAt forekommer ofte.
const TIMES = ['2026-08-10T10:00:00.000Z', '2026-09-01T10:00:00.000Z', '2026-12-01T10:00:00.000Z', '2026-12-09T10:00:00.000Z'];

function makeWorld(random) {
  return {
    bookIds: Array.from({ length: 5 }, () => random.uuid()),
    shelfIds: Array.from({ length: 4 }, () => random.uuid()),
    written: []
  };
}

function randomOperation(random, world) {
  const operationId = random.uuid();
  const createdAt = random.pick(TIMES);
  const kind = random.int(0, 9);
  if (kind <= 3) {
    const updatedAt = random.pick(TIMES);
    return {
      operationId, type: 'upsert', createdAt,
      book: {
        id: random.pick(world.bookIds), title: `Bog ${random.int(1, 99)}`, author: random.pick(['', 'Astrid']), pages: random.int(1, 400),
        reader: random.pick(READERS).id, emoji: random.pick(EMOJIS), comment: random.pick(['', 'god']), date: '2026-08-10',
        createdAt: TIMES[0], updatedAt, deletedAt: random.chance(0.2) ? updatedAt : null
      }
    };
  }
  if (kind <= 5) {
    const updatedAt = random.pick(TIMES);
    return {
      operationId, type: 'shelf', createdAt,
      item: {
        id: random.pick(world.shelfIds), reader: random.pick(READERS).id, status: random.pick(['reading', 'wish']), title: `Hylde ${random.int(1, 9)}`,
        author: '', pages: 300, progress: random.int(0, 300), note: '', createdAt: TIMES[0], updatedAt,
        startedAt: null, finishedAt: null, deletedAt: random.chance(0.1) ? updatedAt : null
      }
    };
  }
  if (kind === 6) {
    return { operationId, type: 'profile', createdAt, updatedAt: random.pick(TIMES), reader: random.pick(READERS).id, avatar: random.pick(AVATARS) };
  }
  if (kind === 7) return { operationId, type: 'settings', createdAt, updatedAt: random.pick(TIMES), prize: `Præmie ${random.int(1, 9)}` };
  // Ugyldige operationer af forskellig slags.
  return random.pick([
    { operationId, type: 'upsert', createdAt, book: { id: 'nope' } },
    { operationId, type: 'ukendt', createdAt },
    { operationId: 'ikke-et-uuid', type: 'settings', createdAt, updatedAt: createdAt, prize: 'x' },
    { operationId, type: 'settings', createdAt: 'ugyldig', updatedAt: createdAt, prize: 'x' }
  ]);
}

const deepText = depth => `{"operationId":"x","type":"upsert","createdAt":"${TIMES[0]}","n":${'['.repeat(depth)}${']'.repeat(depth)}}`;

// Skriver én ny "blob" i operations/ — oftest en almindelig operation, men også alt det skæve,
// som en ægte log kan rumme.
async function addRandomBlob(random, world, store) {
  const roll = random.next();
  const key = `operations/${random.uuid()}`;
  if (roll < 0.05) {
    // For dyb operation, skrevet som rå tekst under sit eget id.
    const id = key.slice('operations/'.length);
    await store.set(key, deepText(random.int(MAX_DEPTH, 40)).replace('"x"', `"${id}"`));
  } else if (roll < 0.08) {
    // Indhold, hvis operationId ikke er nøglens.
    await store.setJSON(key, randomOperation(random, world));
  } else if (roll < 0.1) {
    // Ikke-objekter og rå tal, som JSON ikke kan føre tilbage uændret.
    const id = key.slice('operations/'.length);
    await store.set(key, random.pick(['5', '"x"', '[]', 'true',
      `{"operationId":"${id}","type":"upsert","createdAt":"${TIMES[0]}","book":{"id":"${world.bookIds[0]}","title":"Uendelig","author":"","pages":1,"reader":"hugo","emoji":"😂","comment":"","date":"2026-08-10","createdAt":"${TIMES[0]}","updatedAt":"2027-01-01T00:00:00.000Z","deletedAt":1e400}}`]));
  } else if (roll < 0.14 && world.written.length) {
    // Samme createdAt og samme updatedAt som en eksisterende, men andet indhold: rækkefølgen afgør.
    const twin = structuredClone(random.pick(world.written));
    twin.operationId = key.slice('operations/'.length);
    if (twin.book) twin.book.title = `Tvilling ${random.int(1, 99)}`;
    if (twin.item) twin.item.progress = random.int(0, 300);
    if (twin.prize) twin.prize = `Tvilling ${random.int(1, 9)}`;
    await store.setJSON(key, twin);
    world.written.push(twin);
  } else {
    const operation = randomOperation(random, world);
    operation.operationId = key.slice('operations/'.length);
    await store.setJSON(key, operation);
    world.written.push(operation);
  }
}

// ---------- Pakke-tilstande ----------

async function listing(store) {
  return (await store.list({ prefix: 'operations/' })).blobs;
}

// En pakke med den rigtige etag er ifølge designet beviset på, at kopien ER bloben. Testens egne
// pakker må derfor kun rumme kopier, der overlever JSON uændret (1e400 gør ikke) — ligesom serverens.
const jsonSafe = value => isDeepStrictEqual(JSON.parse(JSON.stringify(value)), value);

async function completePack(store) {
  const operations = {};
  for (const blob of await listing(store)) {
    const operation = await store.get(blob.key, { type: 'json' });
    const id = blob.key.slice('operations/'.length);
    if (operation && typeof operation === 'object' && operation.operationId === id && !referenceTooDeep(operation) && jsonSafe(operation)) {
      operations[id] = { etag: blob.etag, operation };
    }
  }
  return { version: 1, operations };
}

// Ændrer pakken, så den både rummer gode og alle slags dårlige poster. Skrives som rå tekst,
// så nøgler som "__proto__" kommer med som almindelige nøgler.
async function corruptPack(random, store) {
  const blobs = await listing(store);
  let pack;
  try {
    pack = JSON.parse((await store.get(PACK_KEY)) ?? 'null');
  } catch {
    pack = null;
  }
  const choice = random.int(0, 11);
  if (choice === 0) return store.set(PACK_KEY, random.pick(['null', '[]', '"x"', '{ "operations": 5 }', '{"version":2,"operations":{}}', '{"version":1,"operations":[]}', '{ikke json', '{"version":1}']));
  if (!pack || typeof pack !== 'object' || typeof pack.operations !== 'object' || !pack.operations || Array.isArray(pack.operations)) {
    pack = await completePack(store);
  }
  const ops = pack.operations;
  const ids = Object.keys(ops);
  const someBlob = () => random.pick(blobs);
  // Kun poster, der stadig er objekter, kan fordærves videre.
  const objectIds = ids.filter(id => ops[id] && typeof ops[id] === 'object' && !Array.isArray(ops[id]));
  const victim = objectIds.length ? random.pick(objectIds) : null;
  if (choice === 1 && victim) ops[victim].etag = '"forkert"';
  if (choice === 2 && victim) {
    // Forkert etag OG forkert indhold: må aldrig bruges.
    ops[victim].etag = '"gammel"';
    ops[victim].operation = { ...ops[victim].operation, type: 'settings', prize: 'FORFALSKET', updatedAt: '2099-01-01T00:00:00.000Z' };
  }
  if (choice === 3) {
    // Poster for nøgler, der ikke findes: de må aldrig vække noget til live.
    const ghost = makeRandom(random.int(1, 1e9)).uuid();
    ops[ghost] = { etag: '"mem-1"', operation: { operationId: ghost, type: 'settings', createdAt: TIMES[3], updatedAt: '2099-01-01T00:00:00.000Z', prize: 'SPØGELSE' } };
  }
  if (choice === 4 && victim && blobs.length > 1) {
    // Rigtig etag, men en anden nøgles operation.
    const other = someBlob();
    const otherId = other.key.slice('operations/'.length);
    if (otherId !== victim && ops[otherId]?.operation) ops[victim].operation = ops[otherId].operation;
  }
  if (choice === 5 && victim) ops[victim] = random.pick([null, [], 'x', 5, { etag: ops[victim].etag }, { etag: ops[victim].etag, operation: null }, { etag: ops[victim].etag, operation: [] }, { etag: ops[victim].etag, operation: 'x' }]);
  if (choice === 6 && victim) delete ops[victim];
  if (choice === 7 && blobs.length) {
    // Rigtig etag for en blob, hvis indhold har et andet operationId end nøglen.
    const blob = someBlob();
    const id = blob.key.slice('operations/'.length);
    const content = await store.get(blob.key, { type: 'json' });
    if (content && typeof content === 'object' && jsonSafe(content)) ops[id] = { etag: blob.etag, operation: content };
  }
  if (choice === 8 && victim) ops[victim].etag = undefined;
  const text = JSON.stringify(pack);
  if (choice === 9) {
    // Fjendtlige nøgler, som ville ramme prototypen ved en naiv tildeling.
    const extra = `"__proto__":{"etag":"\\"mem-1\\"","operation":{"operationId":"__proto__","type":"settings","createdAt":"${TIMES[3]}","updatedAt":"2099-01-01T00:00:00.000Z","prize":"PROTO"}},"constructor":{"etag":"\\"mem-2\\"","operation":{"operationId":"constructor"}}`;
    return store.set(PACK_KEY, text.replace('"operations":{', `"operations":{${extra}${Object.keys(ops).length ? ',' : ''}`));
  }
  if (choice === 10) return store.delete(PACK_KEY);
  return store.set(PACK_KEY, text);
}

// ---------- Ækvivalens ----------

test('svaret er tegn-for-tegn det samme som uden pakke, uanset lager og pakke', async () => {
  for (let seed = 1; seed <= 60; seed++) {
    const random = makeRandom(seed);
    const world = makeWorld(random);
    const legacy = random.chance(0.4)
      ? { books: [{ id: 1_754_000_000_000 + seed, t: 'Mumitroldene', a: '', p: 100 + seed, r: 'alfred', e: '😂', c: '', d: '2026-08-10' }], prize: 'Biffen' }
      : null;
    const blobs = createMemoryBlobs({ seed: legacy ? { [LEGACY_STORE]: { [LEGACY_BLOB_KEY]: legacy } } : {} });
    const store = blobs.getStore(STORE_NAME);
    const initial = random.int(0, 80);
    for (let n = 0; n < initial; n++) await addRandomBlob(random, world, store);
    // Startpakke: ingen, komplet eller en vilkårlig fordærvet udgave.
    const start = random.int(0, 2);
    if (start === 1) await store.setJSON(PACK_KEY, await completePack(store));
    if (start === 2) await corruptPack(random, store);
    for (let round = 0; round < 6; round++) {
      const options = random.chance(0.2) ? { packMaxBytes: random.int(0, 6000) } : {};
      const expected = await referenceBody(blobs);
      assert.equal(await getBody(blobs, options), expected, `seed ${seed}, runde ${round}`);
      // Et nyt svar uden ændringer i lageret skal også være det samme (nu med den pakke, GET selv skrev).
      assert.equal(await getBody(blobs, options), expected, `seed ${seed}, runde ${round}, igen`);
      // Nye operationer imellem, af og til en fordærvet pakke, af og til en overskrevet blob.
      const added = random.pick([0, 1, 5, PACK_MIN_NEW - 1, PACK_MIN_NEW, 35]);
      for (let n = 0; n < added; n++) await addRandomBlob(random, world, store);
      if (random.chance(0.5)) await corruptPack(random, store);
      if (random.chance(0.2)) {
        const blobsNow = await listing(store);
        if (blobsNow.length) {
          const blob = random.pick(blobsNow);
          const operation = randomOperation(random, world);
          operation.operationId = blob.key.slice('operations/'.length);
          await store.setJSON(blob.key, operation);
        }
      }
    }
  }
});

test('den nye servers svar via handleOperations og en pakke er de samme som facit', async () => {
  const random = makeRandom(4242);
  const world = makeWorld(random);
  const blobs = createMemoryBlobs();
  for (let round = 0; round < 8; round++) {
    for (let n = 0; n < 25; n++) {
      const operation = randomOperation(random, world);
      await handleOperations(new Request(`${ORIGIN}/api/operations`, { method: 'POST', body: JSON.stringify(operation) }), { getStore: blobs.getStore });
    }
    assert.equal(await getBody(blobs), await referenceBody(blobs), `runde ${round}`);
  }
});

// ---------- Omkostning ----------

async function seedOperations(blobs, count, prefix = 'op') {
  const store = blobs.getStore(STORE_NAME);
  const random = makeRandom(count * 31 + prefix.length);
  const world = makeWorld(random);
  for (let n = 0; n < count; n++) {
    const operation = randomOperation(random, world);
    operation.operationId = random.uuid();
    await store.setJSON(`operations/${operation.operationId}`, operation, { onlyIfNew: true });
  }
}

test('med en varm pakke læser en GET kun pakken, v1-basen og de nye operationer', async () => {
  const blobs = createMemoryBlobs();
  await seedOperations(blobs, 300);
  let mark = blobs.calls.length;
  await getBody(blobs);
  assert.equal(operationReads(blobs, mark).length, 300, 'første GET læser alt');
  assert.equal(packWrites(blobs, mark).length, 1, 'og skriver pakken');

  // referenceBody læser selv alt, så den kaldes før mærket sættes: kun GET'ens egne kald tælles.
  let expected = await referenceBody(blobs);
  mark = blobs.calls.length;
  assert.equal(await getBody(blobs), expected);
  const reads = readCalls(blobs, mark);
  assert.deepEqual(reads.map(call => call.key).sort(), [LEGACY_BLOB_KEY, PACK_KEY].sort(), 'varm pakke: 1 pakke + 1 v1-base, ingen operationer');
  assert.equal(packWrites(blobs, mark).length, 0);

  // 19 nye: læses enkeltvis, ingen ny pakke.
  await seedOperations(blobs, PACK_MIN_NEW - 1, 'nitten');
  expected = await referenceBody(blobs);
  mark = blobs.calls.length;
  assert.equal(await getBody(blobs), expected);
  assert.equal(readCalls(blobs, mark).length, 2 + PACK_MIN_NEW - 1);
  assert.equal(operationReads(blobs, mark).length, PACK_MIN_NEW - 1);
  assert.equal(packWrites(blobs, mark).length, 0, '19 nye operationer skriver ingen pakke');

  // Én mere: nu 20 upakkede, og pakken skrives.
  await seedOperations(blobs, 1, 'den-tyvende');
  mark = blobs.calls.length;
  await getBody(blobs);
  assert.equal(operationReads(blobs, mark).length, PACK_MIN_NEW);
  assert.equal(packWrites(blobs, mark).length, 1, '20 nye operationer skriver en ny pakke');

  mark = blobs.calls.length;
  const body = await getBody(blobs);
  assert.equal(operationReads(blobs, mark).length, 0, 'GET efter den nye pakke læser ingen operationer enkeltvis');
  assert.equal(readCalls(blobs, mark).length, 2);
  assert.equal(body, await referenceBody(blobs));
});

test('præcis 20 nye operationer oven på en varm pakke skriver en ny pakke', async () => {
  const blobs = createMemoryBlobs();
  await seedOperations(blobs, 300);
  await getBody(blobs);
  await seedOperations(blobs, PACK_MIN_NEW, 'tyve');
  let mark = blobs.calls.length;
  await getBody(blobs);
  assert.equal(operationReads(blobs, mark).length, PACK_MIN_NEW);
  assert.equal(packWrites(blobs, mark).length, 1);
  mark = blobs.calls.length;
  await getBody(blobs);
  assert.equal(operationReads(blobs, mark).length, 0);
});

test('svaret fortæller i en header, hvor mange operationer der kom fra pakken', async () => {
  const blobs = createMemoryBlobs();
  const packed = async () => (await handleState(getRequest(), { getStore: blobs.getStore })).headers.get('x-operations-packed');
  assert.equal(await packed(), '0/0', 'tomt lager');
  await seedOperations(blobs, 25);
  assert.equal(await packed(), '0/25', 'første GET læser alt enkeltvis og skriver pakken');
  assert.equal(await packed(), '25/25', 'næste GET får alt fra pakken');
  await seedOperations(blobs, 3, 'tre-nye');
  assert.equal(await packed(), '25/28', 'nye operationer læses enkeltvis, indtil pakken skrives igen');
});

// ---------- Fejl ----------

test('en pakke, der ikke kan læses, giver samme svar som uden pakke', async () => {
  const blobs = createMemoryBlobs();
  await seedOperations(blobs, 60);
  await getBody(blobs);
  const expected = await referenceBody(blobs);
  const getStore = name => {
    const store = blobs.getStore(name);
    return { ...store, get: (key, options) => (key === PACK_KEY ? Promise.reject(new Error('pakken er væk')) : store.get(key, options)) };
  };
  const response = await handleState(getRequest(), { getStore });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), expected);
});

test('en pakke, der ikke kan skrives, giver samme svar og status 200', async () => {
  const blobs = createMemoryBlobs();
  await seedOperations(blobs, 60);
  const expected = await referenceBody(blobs);
  blobs.failNext('setJSON', new Error('skrivning fejler'));
  const mark = blobs.calls.length;
  const response = await handleState(getRequest(), { getStore: blobs.getStore });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), expected);
  assert.equal(packWrites(blobs, mark).length, 1, 'skrivningen blev forsøgt');
  assert.equal(blobs.dump()[STORE_NAME][PACK_KEY], undefined);
  // Næste GET læser bare alt igen og prøver på ny.
  assert.equal(await getBody(blobs), expected);
  assert.ok(blobs.dump()[STORE_NAME][PACK_KEY]);
});

test('en enkelt læsning, der fejler, fejler svaret som hidtil, og der skrives ingen pakke', async () => {
  const blobs = createMemoryBlobs();
  await seedOperations(blobs, 60);
  const { blobs: listed } = await blobs.getStore(STORE_NAME).list({ prefix: 'operations/' });
  const broken = listed[30].key;
  const getStore = name => {
    const store = blobs.getStore(name);
    return { ...store, get: (key, options) => (key === broken ? Promise.reject(new Error('læsning fejler')) : store.get(key, options)) };
  };
  const mark = blobs.calls.length;
  await assert.rejects(handleState(getRequest(), { getStore }), /læsning fejler/);
  assert.equal(packWrites(blobs, mark).length, 0);
  assert.equal(blobs.dump()[STORE_NAME][PACK_KEY], undefined);
});

test('en listet blob, der læses som null, springes over og kommer ikke i pakken', async () => {
  const blobs = createMemoryBlobs();
  await seedOperations(blobs, 60);
  const { blobs: listed } = await blobs.getStore(STORE_NAME).list({ prefix: 'operations/' });
  const missing = listed[10].key;
  const getStore = name => {
    const store = blobs.getStore(name);
    return { ...store, get: (key, options) => (key === missing ? Promise.resolve(null) : store.get(key, options)) };
  };
  const response = await handleState(getRequest(), { getStore });
  const state = await response.json();
  const missingId = missing.slice('operations/'.length);
  const pack = blobs.dump()[STORE_NAME][PACK_KEY];
  assert.equal(Object.keys(pack.operations).length, 59);
  assert.equal(Object.hasOwn(pack.operations, missingId), false);
  assert.ok(state);
  // Næste gang læses netop den blob igen.
  const mark = blobs.calls.length;
  assert.equal(await getBody(blobs), await referenceBody(blobs));
  assert.deepEqual(operationReads(blobs, mark).slice(0, 1).map(call => call.key), [missing]);
});

// ---------- Overskrevet blob ----------

test('en blob, der overskrives efter pakningen, læses igen, og det nye indhold bruges', async () => {
  const blobs = createMemoryBlobs();
  const store = blobs.getStore(STORE_NAME);
  await seedOperations(blobs, 40);
  await getBody(blobs);
  const { blobs: listed } = await store.list({ prefix: 'operations/' });
  const key = listed[5].key;
  const id = key.slice('operations/'.length);
  const replacement = { operationId: id, type: 'settings', createdAt: '2099-01-01T00:00:00.000Z', updatedAt: '2099-01-01T00:00:00.000Z', prize: 'Ny præmie' };
  await store.setJSON(key, replacement);
  const mark = blobs.calls.length;
  const body = await getBody(blobs);
  assert.deepEqual(operationReads(blobs, mark).map(call => call.key), [key]);
  assert.equal(JSON.parse(body).prize, 'Ny præmie');
  assert.equal(body, await referenceBody(blobs));
});

// ---------- Byte-loft ----------

test('med et lille byte-loft pakkes kun det, der kan være der, og svaret er uændret', async () => {
  const blobs = createMemoryBlobs();
  await seedOperations(blobs, 80);
  const expected = await referenceBody(blobs);
  const packMaxBytes = 20_000;
  assert.equal(await getBody(blobs, { packMaxBytes }), expected);
  const raw = await blobs.getStore(STORE_NAME).get(PACK_KEY);
  const packed = Object.values(JSON.parse(raw).operations);
  assert.ok(packed.length >= PACK_MIN_NEW && packed.length < 80, `${packed.length} pakket`);
  assert.ok(Buffer.byteLength(raw) <= packMaxBytes);
  const mark = blobs.calls.length;
  assert.equal(await getBody(blobs, { packMaxBytes }), expected);
  assert.equal(operationReads(blobs, mark).length, 80 - packed.length, 'resten læses stadig enkeltvis');
  // Loft 0: intet kan pakkes, så der skrives heller ingen (tom) pakke — og svaret er det samme.
  const empty = createMemoryBlobs();
  await seedOperations(empty, 30);
  assert.equal(await getBody(empty, { packMaxBytes: 0 }), await referenceBody(empty));
  assert.equal(empty.dump()[STORE_NAME][PACK_KEY], undefined);
});

// En gyldig indstillings-operation under et valgt id — så testen styrer, hvor i listningen den lander.
const settingsAt = (id, n) => ({ operationId: id, type: 'settings', createdAt: TIMES[n % TIMES.length], updatedAt: TIMES[n % TIMES.length], prize: `Præmie ${n} 🚀 æøå` });
const idAt = (prefix, n) => `${prefix}${String(n).padStart(7, '0')}-0000-4000-8000-000000000000`;

test('når loftet er nået, skriver hver GET ikke pakken igen uden gevinst', async () => {
  const blobs = createMemoryBlobs();
  const store = blobs.getStore(STORE_NAME);
  for (let n = 0; n < 100; n++) await store.setJSON(`operations/${idAt('5', n)}`, settingsAt(idAt('5', n), n), { onlyIfNew: true });
  const packMaxBytes = 20_000;
  await getBody(blobs, { packMaxBytes });
  const packedCount = Object.keys(blobs.dump()[STORE_NAME][PACK_KEY].operations).length;
  assert.ok(packedCount >= PACK_MIN_NEW && packedCount <= 100 - PACK_MIN_NEW, `${packedCount} pakket`);

  // Resten (mindst 20) kan ikke være der. De læses enkeltvis, men pakken skrives ikke igen.
  for (let round = 0; round < 3; round++) {
    const expected = await referenceBody(blobs);
    const mark = blobs.calls.length;
    assert.equal(await getBody(blobs, { packMaxBytes }), expected);
    assert.equal(operationReads(blobs, mark).length, 100 - packedCount);
    assert.equal(packWrites(blobs, mark).length, 0, `runde ${round}: fuld pakke skrives ikke igen`);
  }

  // 25 nye, der ligger først i listningen, ville kun skubbe lige så mange gamle ud: ingen gevinst.
  for (let n = 0; n < 25; n++) await store.setJSON(`operations/${idAt('0', n)}`, settingsAt(idAt('0', n), n), { onlyIfNew: true });
  // Og 25, der ligger sidst, kan slet ikke være der.
  for (let n = 0; n < 25; n++) await store.setJSON(`operations/${idAt('f', n)}`, settingsAt(idAt('f', n), n), { onlyIfNew: true });
  const expected = await referenceBody(blobs);
  const mark = blobs.calls.length;
  assert.equal(await getBody(blobs, { packMaxBytes }), expected);
  assert.equal(packWrites(blobs, mark).length, 0, 'nye operationer, der kun fortrænger gamle, skriver ingen pakke');
  assert.equal(await getBody(blobs, { packMaxBytes }), expected);
});

test('byte-loftet gælder hele den gemte pakke i UTF-8 — etags, nøgler og æøå/emoji medregnet', async () => {
  const blobs = createMemoryBlobs();
  const store = blobs.getStore(STORE_NAME);
  for (let n = 0; n < 200; n++) await store.setJSON(`operations/${idAt('a', n)}`, settingsAt(idAt('a', n), n), { onlyIfNew: true });
  for (const packMaxBytes of [10_000, 20_000, 40_000]) {
    await store.delete(PACK_KEY);
    assert.equal(await getBody(blobs, { packMaxBytes }), await referenceBody(blobs));
    const raw = await store.get(PACK_KEY);
    const count = Object.keys(JSON.parse(raw).operations).length;
    assert.ok(count >= PACK_MIN_NEW, `loft ${packMaxBytes}: ${count} pakket`);
    assert.ok(Buffer.byteLength(raw) <= packMaxBytes, `loft ${packMaxBytes}: pakken fylder ${Buffer.byteLength(raw)} bytes`);
    // Og loftet udnyttes: én post mere ville ikke have kunnet være der.
    assert.ok(Buffer.byteLength(raw) > packMaxBytes - 300, `loft ${packMaxBytes}: kun ${Buffer.byteLength(raw)} bytes brugt`);
  }
});

// ---------- Listning uden etag ----------

test('en listning uden brugbar etag pakker intet, så en overskrevet blob altid ses', async () => {
  for (const missing of [undefined, '', null]) {
    const blobs = createMemoryBlobs();
    const store = blobs.getStore(STORE_NAME);
    await seedOperations(blobs, 40);
    // Samme lager, men listningen giver ingen (eller en tom) etag.
    const getStore = name => {
      const inner = blobs.getStore(name);
      return { ...inner, list: async options => ({ ...(await inner.list(options)), blobs: (await inner.list(options)).blobs.map(blob => ({ ...blob, etag: missing })) }) };
    };
    const body = async () => (await handleState(getRequest(), { getStore })).text();
    assert.equal(await body(), await referenceBody(blobs));
    const { blobs: listed } = await store.list({ prefix: 'operations/' });
    const key = listed[5].key;
    const id = key.slice('operations/'.length);
    await store.setJSON(key, { operationId: id, type: 'settings', createdAt: '2099-01-01T00:00:00.000Z', updatedAt: '2099-01-01T00:00:00.000Z', prize: 'Overskrevet' });
    const after = await body();
    assert.equal(JSON.parse(after).prize, 'Overskrevet', `etag ${JSON.stringify(missing)}`);
    assert.equal(after, await referenceBody(blobs));
    assert.equal(blobs.dump()[STORE_NAME][PACK_KEY], undefined, 'intet kunne pakkes, så ingen pakke');
  }
});

// ---------- Ting, der aldrig pakkes ----------

test('for dybe, fremmede og ikke-JSON-sikre operationer pakkes aldrig, men læses hver gang', async () => {
  const blobs = createMemoryBlobs();
  const store = blobs.getStore(STORE_NAME);
  await seedOperations(blobs, 30);
  const random = makeRandom(7);
  const deepId = random.uuid();
  await store.set(`operations/${deepId}`, deepText(50).replace('"x"', `"${deepId}"`));
  const foreignKey = `operations/${random.uuid()}`;
  await store.setJSON(foreignKey, { operationId: random.uuid(), type: 'settings', createdAt: TIMES[0], updatedAt: TIMES[0], prize: 'fremmed' });
  // deletedAt: 1e400 læses som Infinity (ugyldig bog). En JSON-kopi ville give null (gyldig bog).
  const infId = random.uuid();
  const bookId = random.uuid();
  await store.set(`operations/${infId}`, `{"operationId":"${infId}","type":"upsert","createdAt":"${TIMES[0]}","book":{"id":"${bookId}","title":"Uendelig","author":"","pages":1,"reader":"hugo","emoji":"😂","comment":"","date":"2026-08-10","createdAt":"${TIMES[0]}","updatedAt":"${TIMES[0]}","deletedAt":1e400}}`);
  const expected = await referenceBody(blobs);
  assert.equal(JSON.parse(expected).books.some(book => book.id === bookId), false);
  assert.equal(await getBody(blobs), expected);
  const pack = blobs.dump()[STORE_NAME][PACK_KEY];
  assert.equal(Object.keys(pack.operations).length, 30);
  const mark = blobs.calls.length;
  assert.equal(await getBody(blobs), expected);
  assert.deepEqual(operationReads(blobs, mark).map(call => call.key).sort(), [`operations/${deepId}`, foreignKey, `operations/${infId}`].sort());
});

test('en pakke med __proto__ og constructor ødelægger hverken svaret eller prototypen', async () => {
  const blobs = createMemoryBlobs();
  const store = blobs.getStore(STORE_NAME);
  for (const id of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    await store.setJSON(`operations/${id}`, { operationId: id, type: 'settings', createdAt: TIMES[0], updatedAt: TIMES[0], prize: id });
  }
  await seedOperations(blobs, 25);
  const expected = await referenceBody(blobs);
  assert.equal(await getBody(blobs), expected);
  const raw = await store.get(PACK_KEY);
  assert.ok(raw.includes('"__proto__":{'), 'id "__proto__" er gemt som almindelig nøgle');
  assert.equal(await getBody(blobs), expected);
  assert.equal(Object.prototype.prize, undefined);
});

// ---------- Den frosne server ----------

test('den frosne v2-server svarer med de samme bøger, når lageret rummer en pakke', async () => {
  for (let seed = 1; seed <= 10; seed++) {
    const random = makeRandom(1000 + seed);
    const world = makeWorld(random);
    const blobs = createMemoryBlobs();
    globalThis.__laeseraketBlobs = blobs;
    const store = blobs.getStore(STORE_NAME);
    for (let n = 0; n < 60; n++) {
      const operation = randomOperation(random, world);
      await store.setJSON(`operations/${operation.operationId}`, operation, { onlyIfNew: true });
    }
    const before = await (await frozenState(getRequest())).json();
    await getBody(blobs);
    assert.ok(blobs.dump()[STORE_NAME][PACK_KEY], 'der ligger nu en pakke');
    if (seed % 2) await corruptPack(random, store);
    const after = await (await frozenState(getRequest())).json();
    assert.deepEqual(after, before);
    // Og den nye server er stadig enig med facit bagefter (fx efter en tilbagerulning og tilbage igen).
    assert.equal(await getBody(blobs), await referenceBody(blobs));
  }
});
