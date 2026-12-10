import test from 'node:test';
import assert from 'node:assert/strict';
import { AVATARS, EMOJIS, OUTBOX_KEY, READERS, STORAGE_KEY } from '../src/config.js';
import { applyOperation, applyOperations, createShelfItem, stableUuid } from '../src/state.js';
import { createStore } from '../src/store.js';
import { queue, queueMany } from '../src/sync.js';
import { familyState } from '../fixtures/family.js';

// Egenskabstest: applyOperations (ét gennemløb, bruges til import) skal give PRÆCIS samme
// tilstand som at lægge de samme operationer på én ad gangen med applyOperation — også for
// skrald, uafgjorte stempler, slettede poster og mærkelige stempler. Generatorerne er lånt
// fra test/compat.test.js.

const RUNS = 600;

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeRandom(seed) {
  const next = mulberry32(seed);
  return {
    chance: p => next() < p,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: list => list[Math.floor(next() * list.length)]
  };
}

const BOOK_IDS = [1, 2, 3, 4, 5].map(n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`);
const SHELF_IDS = [1, 2, 3, 4].map(n => stableUuid(`hylde-${n}`));
// Få stempler, så uafgjort forekommer ofte — og nogle, som kun den løse regel tager imod.
const TIMES = [
  '2026-08-10T10:00:00.000Z',
  '2026-09-01T10:00:00.000Z',
  '2026-12-01T10:00:00.000Z',
  '2026-12-01T10:00:00Z',
  '1970-01-01T00:00:00.000Z',
  '9999-12-31T23:59:59.999Z',
  'Tue, 01 Dec 2026 10:00:00 GMT',
  'december 3, 2026'
];
const ODD = ['ugyldig', '', undefined, null, 12, 0, { tid: 1 }, ['2026']];

function randomBook(random) {
  const book = {
    id: random.pick(BOOK_IDS),
    title: random.pick(['Momo', '  Ronja ', 'Hobbitten']),
    author: random.pick(['', 'Michael Ende']),
    pages: random.pick([1, 10, 303, 870]),
    reader: random.pick(READERS).id,
    emoji: random.pick(EMOJIS),
    comment: random.pick(['', 'Sjov']),
    date: random.pick(['2026-08-10', '2026-12-01']),
    createdAt: random.pick(TIMES),
    updatedAt: random.pick(TIMES),
    deletedAt: random.chance(0.2) ? random.pick(TIMES) : null
  };
  if (random.chance(0.15)) book[random.pick(['id', 'title', 'pages', 'reader', 'updatedAt', 'deletedAt'])] = random.pick(ODD);
  if (random.chance(0.03)) return random.pick([null, 'bog', 7, []]);
  return book;
}

function randomItem(random) {
  const item = createShelfItem({
    reader: random.pick(READERS).id,
    status: random.pick(['reading', 'wish']),
    title: random.pick(['Momo', 'Ronja']),
    pages: random.pick([0, 120, 300]),
    progress: 0
  }, random.pick(TIMES.filter(time => /\.\d{3}Z$/.test(time))), random.pick(SHELF_IDS));
  item.updatedAt = random.pick(TIMES);
  if (random.chance(0.25)) item.finishedAt = random.pick(TIMES);
  if (random.chance(0.2)) item.deletedAt = random.pick(TIMES);
  if (random.chance(0.1)) item.title = '';
  return item;
}

function randomOperation(random, index, previous) {
  const operationId = stableUuid(`op-${index}`);
  const createdAt = random.pick(TIMES);
  const roll = random.int(0, 99);
  if (roll < 35) return { operationId, type: 'upsert', createdAt, book: randomBook(random) };
  if (roll < 55) return { operationId, type: 'shelf', createdAt, item: randomItem(random) };
  if (roll < 68) {
    return { operationId, type: 'profile', createdAt, updatedAt: random.chance(0.85) ? random.pick(TIMES) : random.pick(ODD), reader: random.pick(['hugo', 'marie', 'alfred', '__proto__', 'nabo']), avatar: random.pick([...AVATARS.slice(0, 3), '💩']) };
  }
  if (roll < 80) {
    return { operationId, type: 'settings', createdAt, updatedAt: random.chance(0.8) ? random.pick(TIMES) : random.pick(ODD), prize: random.pick(['Biffen', 'Legoland', '', 'x'.repeat(201), 5, undefined]) };
  }
  if (roll < 90 && previous.length) return structuredClone(random.pick(previous));
  return random.pick([null, 'tekst', 42, { type: 'delete' }, { operationId, type: 'upsert', book: undefined }, { type: 'shelf', item: null }, { type: 'profile' }]);
}

function randomState(random) {
  if (random.chance(0.1)) return random.pick([undefined, null, 'tekst', {}]);
  return {
    books: Array.from({ length: random.int(0, 6) }, () => randomBook(random)),
    shelf: Array.from({ length: random.int(0, 4) }, () => randomItem(random)),
    profiles: random.chance(0.5) ? { hugo: { avatar: AVATARS[0], updatedAt: random.pick(TIMES) }, nabo: { avatar: AVATARS[1], updatedAt: TIMES[0] } } : random.pick([undefined, 'x', {}]),
    prize: random.pick(['Jubiii!', '', 7, 'y'.repeat(250)]),
    prizeUpdatedAt: random.pick([...TIMES, '', 5, null]),
    celebrated: random.pick([[25, 25, 50], [], [30, 25], 'nej']),
    muted: random.pick([true, false, 1, 'ja', undefined])
  };
}

test('applyOperations giver nøjagtig samme tilstand som applyOperation én ad gangen', () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const random = makeRandom(seed);
    const state = randomState(random);
    const operations = [];
    const length = random.pick([0, 1, 2, 3, random.int(4, 80)]);
    for (let index = 0; index < length; index++) operations.push(randomOperation(random, index, operations));
    const expected = operations.reduce(applyOperation, state);
    const actual = applyOperations(state, operations);
    assert.deepStrictEqual(actual, expected, `seed ${seed}`);
    // Samme bytes, når tilstanden gemmes — også nøglernes rækkefølge.
    assert.equal(JSON.stringify(actual), JSON.stringify(expected), `seed ${seed}`);
  }
});

test('applyOperations på familiens data med en stor import er hurtig og ens', () => {
  const books = Array.from({ length: 3000 }, (_, n) => ({
    id: stableUuid(`stor-${n % 2500}`), title: `Bog ${n}`, author: '', pages: 100, reader: 'hugo', emoji: '🤩', comment: '', date: '2026-10-01',
    createdAt: '2026-10-01T10:00:00.000Z', updatedAt: `2026-10-01T10:00:0${n % 10}.000Z`, deletedAt: n % 7 ? null : '2026-10-02T10:00:00.000Z'
  }));
  const operations = books.map(book => ({ operationId: stableUuid(`op-${book.id}-${book.updatedAt}`), type: 'upsert', createdAt: book.updatedAt, book }));
  const started = performance.now();
  const actual = applyOperations(familyState, operations);
  assert.ok(performance.now() - started < 1000);
  assert.deepStrictEqual(actual, operations.reduce(applyOperation, familyState));
});

/* ---------- udbakken skrives én gang ---------- */

function countingStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  const writes = new Map();
  return {
    writes,
    getItem: key => (values.has(key) ? values.get(key) : null),
    setItem(key, value) {
      writes.set(key, (writes.get(key) || 0) + 1);
      values.set(key, String(value));
    },
    removeItem: key => values.delete(key),
    json: key => JSON.parse(values.get(key) ?? 'null')
  };
}

test('queueMany giver samme udbakke som queue én ad gangen — samme rækkefølge, ingen dubletter, én skrivning', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const random = makeRandom(seed);
    const existing = [];
    for (let index = 0; index < random.int(0, 5); index++) existing.push(randomOperation(random, 100 + index, existing));
    const operations = [];
    for (let index = 0; index < random.int(0, 30); index++) operations.push(random.chance(0.2) && existing.length ? structuredClone(random.pick(existing)) : randomOperation(random, index, operations));
    const initial = { [OUTBOX_KEY]: JSON.stringify(existing) };
    const one = countingStorage(initial);
    for (const operation of operations) queue(operation, one);
    const many = countingStorage(initial);
    queueMany(operations, many);
    assert.equal(many.getItem(OUTBOX_KEY), one.getItem(OUTBOX_KEY), `seed ${seed}`);
    assert.ok((many.writes.get(OUTBOX_KEY) || 0) <= 1);
  }
});

test('store.commit af en stor import: samme tilstand og udbakke som én ad gangen, og udbakken skrives én gang', () => {
  const offline = async () => { throw new TypeError('Failed to fetch'); };
  const operations = Array.from({ length: 400 }, (_, n) => {
    const book = { id: stableUuid(`imp-${n % 300}`), title: `Bog ${n}`, author: '', pages: 50, reader: 'marie', emoji: '😍', comment: '', date: '2026-11-01', createdAt: '2026-11-01T10:00:00.000Z', updatedAt: `2026-11-01T10:00:0${n % 4}.000Z`, deletedAt: null };
    return { operationId: stableUuid(`imp-op-${n % 350}`), type: 'upsert', createdAt: book.updatedAt, book };
  });
  const storage = countingStorage({ [STORAGE_KEY]: JSON.stringify(familyState) });
  const store = createStore({ storage, fetch: offline, events: null });
  const start = store.getState();
  storage.writes.clear();
  store.commit(operations);
  assert.equal(storage.writes.get(OUTBOX_KEY), 1);
  assert.equal(storage.writes.get(STORAGE_KEY), 1);
  assert.deepStrictEqual(store.getState(), operations.reduce(applyOperation, start));
  const expectedOutbox = countingStorage();
  for (const operation of operations) queue(operation, expectedOutbox);
  assert.equal(storage.getItem(OUTBOX_KEY), expectedOutbox.getItem(OUTBOX_KEY));
});
