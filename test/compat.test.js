import test from 'node:test';
import assert from 'node:assert/strict';
import { EMOJIS, READERS } from '../src/config.js';
import * as current from '../src/state.js';
import * as server from '../netlify/functions/validation.mjs';
import * as frozen from '../fixtures/v2-app/src/state.js';
import * as frozenServer from '../fixtures/v2-server/validation.mjs';
import { migrateLegacyState } from '../fixtures/v2-app/src/legacy.js';
import { expected, familyBooks, familyOperations, familyState } from '../fixtures/family.js';

// Differentialtests: den nye kode skal regne præcis det samme ud af gammelt
// format som de frosne kopier i fixtures/v2-app og fixtures/v2-server.

const RUNS = 400;
const clone = value => structuredClone(value);

// mulberry32 — lille, seedet PRNG så en fejl altid kan genskabes ud fra seed.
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
  const random = {
    chance: p => next() < p,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: list => list[Math.floor(next() * list.length)],
    // Fletter to lister sammen og bevarer rækkefølgen inden for hver liste.
    interleave: (first, second) => {
      const result = [];
      let i = 0;
      let j = 0;
      while (i < first.length || j < second.length) {
        const takeFirst = j >= second.length || (i < first.length && next() < 0.7);
        result.push(takeFirst ? first[i++] : second[j++]);
      }
      return result;
    },
    shuffle: list => {
      const copy = [...list];
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    }
  };
  return random;
}

const BOOK_IDS = [1, 2, 3, 4, 5, 6].map(n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`);
// Bevidst få tidsstempler, så uafgjort og ens createdAt forekommer ofte.
const TIMES = [
  '2026-08-10T10:00:00.000Z',
  '2026-09-01T10:00:00.000Z',
  '2026-09-01T10:00:00.000Z',
  '2026-12-01T10:00:00.000Z',
  '2026-12-01T10:00:00Z',
  '1970-01-01T00:00:00.000Z',
  '2026-12-09T23:59:59.999Z',
  // Ikke-ISO men gyldige for Date.parse: her er localeCompare og tegnkode-orden uenige.
  'Tue, 01 Dec 2026 10:00:00 GMT',
  'tue, 01 Dec 2026 10:00:00 GMT',
  'december 3, 2026',
  'Wed Dec 02 2026'
];
const BAD_TIMES = ['ugyldig', '', undefined, null, 12];
const DATES = ['2026-08-10', '2026-12-01', '2027-02-28'];
const BAD_VALUES = {
  id: ['nope', undefined, 123, null, '10000000-0000-7000-8000-000000000001', [BOOK_IDS[0]]],
  title: ['', '   ', 'x'.repeat(161), 42, null],
  author: ['x'.repeat(121), null, 5],
  pages: [0, 10_001, 2.5, '12', -3, null, Number.NaN],
  reader: ['mormor', '__proto__', 'Marie', null],
  emoji: ['x', '<script>', null, '🚀'],
  date: ['2026-13-01', 'i dag', '', null, '2026-8-1'],
  comment: ['x'.repeat(501), null, 1],
  createdAt: BAD_TIMES,
  updatedAt: BAD_TIMES,
  deletedAt: ['ugyldig', 0, '']
};

function randomBook(random) {
  const book = {
    id: random.pick(BOOK_IDS),
    title: random.pick(['Momo', '  Ronja ', 'Hobbitten', 'Æblet & ørnen', 'x'.repeat(160)]),
    author: random.pick(['', 'Michael Ende', 'Tolkien', 'x'.repeat(120)]),
    pages: random.pick([1, 10, 303, 870, 10_000]),
    reader: random.pick(READERS).id,
    emoji: random.pick(EMOJIS),
    comment: random.pick(['', 'Sjov', 'x'.repeat(500)]),
    date: random.pick(DATES),
    createdAt: random.pick(TIMES),
    updatedAt: random.pick(TIMES),
    deletedAt: random.chance(0.15) ? random.pick(TIMES) : random.pick([null, null, undefined])
  };
  if (random.chance(0.2)) {
    const field = random.pick(Object.keys(BAD_VALUES));
    book[field] = random.pick(BAD_VALUES[field]);
  }
  if (random.chance(0.05)) book.ekstra = { ukendt: true };
  if (random.chance(0.03)) return random.pick([null, 'bog', 7, [], {}]);
  return book;
}

function randomOperation(random, index, previous) {
  const operationId = random.chance(0.95) ? current.stableUuid(`op-${index}`) : random.pick(['x', undefined, 5]);
  const createdAt = random.chance(0.9) ? random.pick(TIMES) : random.pick(['ugyldig', undefined, '']);
  const roll = random.int(0, 99);
  if (roll < 55) {
    return { operationId, type: 'upsert', createdAt, book: randomBook(random) };
  }
  if (roll < 70 && previous.length) {
    // Rettelse, sletning eller gendannelse af en tidligere bog.
    const earlier = random.pick(previous.filter(op => op?.type === 'upsert')) ?? previous[0];
    const source = earlier?.book && typeof earlier.book === 'object' ? earlier.book : randomBook(random);
    const book = source && typeof source === 'object' ? { ...source } : {};
    const updatedAt = random.pick(TIMES);
    const variant = random.pick(['edit', 'delete', 'restore']);
    if (variant === 'edit') Object.assign(book, { pages: random.int(1, 900), updatedAt });
    if (variant === 'delete') Object.assign(book, { deletedAt: updatedAt, updatedAt });
    if (variant === 'restore') Object.assign(book, { deletedAt: null, updatedAt });
    return { operationId, type: 'upsert', createdAt, book };
  }
  if (roll < 82) {
    const prize = random.pick(['Biffen', 'Legoland', '', 'x'.repeat(200), 'x'.repeat(201), 5, undefined]);
    const updatedAt = random.chance(0.9) ? random.pick(TIMES) : random.pick(BAD_TIMES);
    return { operationId, type: 'settings', createdAt, updatedAt, prize };
  }
  if (roll < 90 && previous.length) return clone(random.pick(previous));
  if (roll < 95) return { operationId, type: random.pick(['delete', 'UPSERT', undefined, 'shelfish']), createdAt, book: randomBook(random) };
  return { operationId, type: 'upsert', createdAt, book: undefined };
}

function randomLog(random) {
  const log = [];
  const length = random.int(0, 60);
  for (let i = 0; i < length; i++) log.push(randomOperation(random, i, log));
  return random.shuffle(log);
}

function randomLegacyBook(random, n) {
  return {
    id: random.chance(0.9) ? 1_754_000_000_000 + n * 1000 : random.pick(['x', null, 1e20]),
    t: random.pick(['Mumitroldene', '', '  Hobbitten  ', 'x'.repeat(200)]),
    a: random.pick(['Tove Jansson', undefined, '']),
    p: random.pick([180, '200', 0, 10_001, 12.7]),
    r: random.pick(['marie', 'hugo', 'ukendt']),
    e: random.pick([...EMOJIS, '?']),
    c: random.pick(['', 'God', undefined]),
    d: random.pick(['2026-08-10', 'forkert', undefined])
  };
}

function randomBase(random) {
  if (random.chance(0.4)) return frozenServer.emptyState();
  const books = Array.from({ length: random.int(0, 8) }, (_, n) => randomLegacyBook(random, n));
  return migrateLegacyState({ books, prize: random.pick(['Tur i biffen', '', undefined]), celebrated: random.pick([[25], [], [25, 30]]) });
}

function randomShelfItem(random, n) {
  const item = current.createShelfItem({
    reader: random.pick(READERS).id,
    status: random.pick(['reading', 'wish']),
    title: random.pick(['Momo', 'Ronja']),
    pages: random.pick([0, 120, 300]),
    progress: 0
  }, random.pick(TIMES), current.stableUuid(`hylde-${n % 5}`));
  if (random.chance(0.2)) item.finishedAt = random.pick(TIMES);
  if (random.chance(0.2)) item.deletedAt = random.pick(TIMES);
  if (random.chance(0.1)) item.title = '';
  return item;
}

function randomNewOperations(random, count) {
  return Array.from({ length: count }, (_, n) => {
    const operationId = current.stableUuid(`ny-op-${n}`);
    const createdAt = random.pick(TIMES);
    if (random.chance(0.6)) return { operationId, type: 'shelf', createdAt, item: randomShelfItem(random, n) };
    return { operationId, type: 'profile', createdAt, updatedAt: random.pick(TIMES), reader: random.pick(['hugo', 'marie', '__proto__']), avatar: random.pick(['🦊', '🐲', '💩']) };
  });
}

const OLD_KEYS = ['books', 'prize', 'prizeUpdatedAt', 'celebrated', 'muted'];
const oldPart = state => Object.fromEntries(OLD_KEYS.filter(key => key in state).map(key => [key, state[key]]));
const pagesByReader = books => {
  const visible = books.filter(book => !book.deletedAt);
  const readers = {};
  for (const { id } of READERS) {
    const own = visible.filter(book => book.reader === id);
    readers[id] = { books: own.length, pages: own.reduce((sum, book) => sum + book.pages, 0) };
  }
  return { total: visible.reduce((sum, book) => sum + book.pages, 0), bookCount: visible.length, readers };
};

test('I1: serverens fold giver præcis det samme som den frosne server (seedet property-test)', () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const random = makeRandom(seed);
    const log = randomLog(random);
    const base = randomBase(random);
    const before = frozenServer.mergeOperations(clone(log), clone(base));
    const after = current.mergeOperations(clone(log), clone(base));
    assert.deepStrictEqual(oldPart(after), before, `seed ${seed}`);
    assert.deepStrictEqual(server.mergeOperations(clone(log), clone(base)), after, `seed ${seed}: validation.mjs skal være samme kode`);
    // Den nye fold må ikke ændre sine input (den gamle gjorde, men ingen kaldere afhang af det).
    const frozenLog = clone(log);
    const frozenBase = clone(base);
    current.mergeOperations(frozenLog, frozenBase);
    assert.deepStrictEqual(frozenLog, log);
    assert.deepStrictEqual(frozenBase, base);
  }
});

test('I1: klientens sanitizeState, mergeStates og applyOperation matcher den frosne klient', () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const random = makeRandom(10_000 + seed);
    const makeState = () => ({
      books: Array.from({ length: random.int(0, 12) }, () => randomBook(random)),
      prize: random.pick(['Biffen', 'x'.repeat(250), 5, undefined]),
      prizeUpdatedAt: random.pick([...TIMES, '', undefined, 7]),
      celebrated: random.pick([[25], [25, 50, 50], [30, 'x'], undefined]),
      muted: random.pick([true, false, 0, 'ja', undefined])
    });
    const local = makeState();
    const remote = makeState();
    assert.deepStrictEqual(oldPart(current.sanitizeState(clone(local))), frozen.sanitizeState(clone(local)), `seed ${seed}`);
    assert.deepStrictEqual(oldPart(current.mergeStates(clone(local), clone(remote))), frozen.mergeStates(clone(local), clone(remote)), `seed ${seed}`);
    const log = randomLog(random);
    const foldedOld = log.reduce((state, op) => frozen.applyOperation(state, clone(op)), clone(local));
    const foldedNew = log.reduce((state, op) => current.applyOperation(state, clone(op)), clone(local));
    assert.deepStrictEqual(oldPart(foldedNew), foldedOld, `seed ${seed}`);
    assert.deepStrictEqual(current.visibleBooks(foldedNew), frozen.visibleBooks(foldedOld));
  }
});

test('I5: validering er identisk med den gamle klient og server, og klient = server', () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const random = makeRandom(20_000 + seed);
    for (const op of randomLog(random)) {
      assert.deepStrictEqual(current.validateOperation(op), frozenServer.validateOperation(op), `seed ${seed}`);
      assert.deepStrictEqual(server.validateOperation(op), current.validateOperation(op));
      const book = op?.book;
      const oldClient = Boolean(frozen.validBook(book));
      assert.equal(current.validBook(book), oldClient, `seed ${seed}: ${JSON.stringify(book)}`);
      assert.equal(frozenServer.validateBook(book) === '', oldClient, 'den gamle klient og server var også enige');
      assert.equal(current.validateBook(book), frozenServer.validateBook(book));
      assert.equal(server.validateBook(book), current.validateBook(book));
    }
  }
  assert.equal(server.validateBook, current.validateBook, 'serveren re-eksporterer klientens regel');
  assert.equal(server.validateOperation, current.validateOperation);
  assert.equal(server.mergeOperations, current.mergeOperations);
});

test('I2: nyt format får aldrig den frosne klient til at kaste eller tælle anderledes', () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const random = makeRandom(30_000 + seed);
    const log = randomLog(random);
    const extra = randomNewOperations(random, random.int(1, 10));
    const mixed = random.interleave(log, extra);
    const response = current.mergeOperations(clone(mixed), randomBase(makeRandom(seed)));
    const withoutNew = { ...response };
    delete withoutNew.shelf;
    delete withoutNew.profiles;
    const local = { books: Array.from({ length: random.int(0, 6) }, () => randomBook(random)) };
    // Den nye servers svar (med shelf og profiles) læst af den gamle klient.
    assert.deepStrictEqual(frozen.sanitizeState(clone(response)), frozen.sanitizeState(clone(withoutNew)));
    assert.deepStrictEqual(frozen.mergeStates(clone(local), clone(response)), frozen.mergeStates(clone(local), clone(withoutNew)), `seed ${seed}`);
    // Gamle klienter og en gammel server ignorerer de nye operationer helt.
    const oldFold = mixed.reduce((state, op) => frozen.applyOperation(state, clone(op)), frozen.sanitizeState(clone(local)));
    const oldFoldWithout = log.reduce((state, op) => frozen.applyOperation(state, clone(op)), frozen.sanitizeState(clone(local)));
    assert.deepStrictEqual(oldFold.books, oldFoldWithout.books);
    for (const op of extra) assert.equal(frozenServer.validateOperation(op).ok, false);
    assert.deepStrictEqual(frozenServer.mergeOperations(clone(mixed)).books, frozenServer.mergeOperations(clone(log)).books);
    // Og den nye fold giver samme bøger med og uden de nye operationer.
    assert.deepStrictEqual(current.mergeOperations(clone(mixed)).books, current.mergeOperations(clone(log)).books, `seed ${seed}`);
    assert.deepStrictEqual(pagesByReader(response.books), pagesByReader(current.mergeOperations(clone(log), randomBase(makeRandom(seed))).books));
  }
});

test('I3: alt hvad den frosne klient kan producere, accepterer den nye server', () => {
  const fields = { title: '  Mumitroldene ', author: ' Tove Jansson ', pages: '180', reader: 'marie', emoji: '🤩', comment: ' God ', date: '2026-08-10' };
  const operation = book => ({ operationId: frozen.uuid(), type: 'upsert', createdAt: frozen.now(), book });
  const produced = [];
  for (const reader of READERS) {
    for (const emoji of EMOJIS) {
      const created = frozen.createBook({ ...fields, reader: reader.id, emoji });
      const edited = { ...frozen.createBook({ ...fields, reader: reader.id, emoji, pages: 10_000 }, created.createdAt, created.id), createdAt: created.createdAt, updatedAt: frozen.now(), deletedAt: created.deletedAt ?? null };
      const deleted = { ...edited, deletedAt: frozen.now(), updatedAt: frozen.now() };
      const restored = { ...deleted, deletedAt: null, updatedAt: frozen.now() };
      produced.push(...[created, edited, deleted, restored].map(operation));
    }
  }
  for (const prize of ['', 'Tur i biffen', 'x'.repeat(200)]) {
    produced.push({ operationId: frozen.uuid(), type: 'settings', createdAt: frozen.now(), updatedAt: frozen.now(), prize });
  }
  // v1-bøger, som den gamle klient migrerer og lægger i udbakken.
  const legacy = migrateLegacyState({ books: Array.from({ length: 20 }, (_, n) => randomLegacyBook(makeRandom(n), n)) });
  produced.push(...legacy.books.map(operation));
  // Familiens rigtige operationslog og import af en eksporteret backup (filtreret med validBook).
  produced.push(...familyOperations);
  produced.push(...familyBooks.filter(frozen.validBook).map(operation));
  for (const op of produced) {
    assert.equal(frozenServer.validateOperation(op).ok, true, 'testdata skal være gyldige for den gamle server');
    assert.deepStrictEqual(current.validateOperation(op), { ok: true }, JSON.stringify(op));
    assert.deepStrictEqual(server.validateOperation(JSON.parse(JSON.stringify(op))), { ok: true });
  }
  assert.ok(produced.length > 150);
});

test('I4: familiens data overlever alle nye kodestier uændret', () => {
  const check = (books, label) => {
    assert.equal(books.length, 29, `${label}: 29 bogposter inkl. tombstone`);
    assert.equal(books.filter(book => book.deletedAt).length, 1, `${label}: én tombstone`);
    assert.deepStrictEqual(pagesByReader(books), expected, label);
  };
  check(current.sanitizeState(clone(familyState)).books, 'sanitizeState');
  assert.deepStrictEqual(current.sanitizeState(clone(familyState)).books, familyBooks, 'posterne må hverken omskrives eller omsorteres');
  check(current.mergeStates(clone(familyState), clone(familyState)).books, 'mergeStates med sig selv');
  check(current.mergeStates({}, clone(familyState)).books, 'mergeStates ind i tom enhed');
  check(current.mergeStates(clone(familyState), {}).books, 'mergeStates med tom server');
  const folded = familyOperations.reduce((state, op) => current.applyOperation(state, clone(op)), {});
  check(folded.books, 'applyOperation');
  assert.equal(folded.prize, 'Jubiii!');
  const serverState = current.mergeOperations(clone(familyOperations));
  check(serverState.books, 'mergeOperations');
  assert.equal(serverState.prize, 'Jubiii!');
  assert.deepStrictEqual(serverState.books, frozenServer.mergeOperations(clone(familyOperations)).books);
  assert.deepStrictEqual(current.mergeOperations(clone(familyOperations).reverse()).books.sort((a, b) => a.id.localeCompare(b.id)), [...familyBooks].sort((a, b) => a.id.localeCompare(b.id)));
  assert.equal(current.visibleBooks(serverState).reduce((sum, book) => sum + book.pages, 0), 9673);
  const dune = serverState.books.find(book => book.title === 'Dune');
  assert.equal(dune.pages, 287, 'rettelsen af Dune vinder');
});

test('I4: hyldebøger og profiler oven på familiens data ændrer ikke deres tal — kun en afsluttet bog lægges til', () => {
  const T = '2026-12-09T12:00:00.000Z';
  const item = current.createShelfItem({ reader: 'alfred', status: 'reading', title: 'Ternet Ninja', pages: 220, progress: 40 }, T, current.stableUuid('alfred-ninja'));
  const wish = current.createShelfItem({ reader: 'marie', status: 'wish', title: 'Fluernes Herre', pages: 9999 }, T, current.stableUuid('marie-fluer'));
  const extra = [
    { operationId: current.stableUuid('x1'), type: 'shelf', createdAt: T, item },
    { operationId: current.stableUuid('x2'), type: 'shelf', createdAt: T, item: wish },
    { operationId: current.stableUuid('x3'), type: 'profile', createdAt: T, updatedAt: T, reader: 'hugo', avatar: '🦖' }
  ];
  const withShelf = current.mergeOperations([...clone(familyOperations), ...extra]);
  assert.deepStrictEqual(pagesByReader(withShelf.books), expected);
  assert.equal(current.visibleShelf(withShelf).length, 2);
  assert.deepStrictEqual(withShelf.profiles, { hugo: { avatar: '🦖', updatedAt: T } });
  const done = current.finishShelfItem(item, { pages: 220, date: '2026-12-09', emoji: '🤩' }, '2026-12-09T13:00:00.000Z');
  const finishing = [
    { operationId: current.stableUuid('x4'), type: 'upsert', createdAt: done.book.createdAt, book: done.book },
    { operationId: current.stableUuid('x5'), type: 'shelf', createdAt: done.item.updatedAt, item: done.item }
  ];
  const finished = current.mergeOperations([...clone(familyOperations), ...extra, ...finishing, ...finishing]);
  const totals = pagesByReader(finished.books);
  assert.equal(totals.total, 9673 + 220);
  assert.deepStrictEqual(totals.readers.alfred, { books: 3, pages: 329 + 220 });
  assert.deepStrictEqual(current.visibleShelf(finished).map(entry => entry.id), [wish.id]);
  // Den gamle klient ser den afsluttede bog som en helt almindelig bog.
  assert.equal(frozen.visibleBooks(frozen.mergeStates(clone(familyState), clone(finished))).reduce((sum, book) => sum + book.pages, 0), 9673 + 220);
});
