import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyOperation,
  createShelfItem,
  finishShelfItem,
  mergeOperations,
  mergeStates,
  sanitizeState,
  stableUuid,
  validBook,
  validShelfItem,
  validateOperation,
  validateShelfItem,
  visibleBooks,
  visibleShelf
} from '../src/state.js';
import { validateShelfItem as serverValidateShelfItem } from '../netlify/functions/validation.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const itemId = '123e4567-e89b-42d3-a456-426614174100';
const T0 = '2026-12-01T10:00:00.000Z';
const T1 = '2026-12-02T10:00:00.000Z';
const T2 = '2026-12-03T10:00:00.000Z';

const baseItem = () => createShelfItem({ reader: 'hugo', status: 'reading', title: 'Ronja Røverdatter', author: 'Astrid Lindgren', pages: 240, progress: 37, note: 'Læser med far' }, T0, itemId);
const shelfOp = (item, n = 1) => ({ operationId: `123e4567-e89b-42d3-a456-${String(426614175000 + n)}`, type: 'shelf', createdAt: typeof item.updatedAt === 'string' && !Number.isNaN(Date.parse(item.updatedAt)) ? item.updatedAt : T0, item });
const totalPages = state => visibleBooks(state).reduce((sum, book) => sum + book.pages, 0);

test('createShelfItem trimmer tekst, laver tal og sætter startedAt kun for "reading"', () => {
  const reading = createShelfItem({ reader: 'marie', status: 'reading', title: '  Momo ', author: ' Michael Ende ', pages: '304', progress: '12', note: ' god ' }, T0, itemId);
  assert.deepEqual(reading, {
    id: itemId, reader: 'marie', status: 'reading', title: 'Momo', author: 'Michael Ende', pages: 304, progress: 12, note: 'god',
    createdAt: T0, updatedAt: T0, startedAt: T0, finishedAt: null, deletedAt: null
  });
  assert.equal(validShelfItem(reading), true);
  const wish = createShelfItem({ reader: 'alfred', status: 'wish', title: 'Gummi-Tarzan' }, T0, itemId);
  assert.equal(wish.startedAt, null);
  assert.equal(wish.pages, 0);
  assert.equal(wish.progress, 0);
  assert.equal(wish.author, '');
  assert.equal(wish.note, '');
  assert.equal(validShelfItem(wish), true);
  assert.match(createShelfItem({ reader: 'hugo', status: 'wish', title: 'X' }).id, UUID);
});

test('hyldebøger: tabel over gyldige og ugyldige felter og grænser', () => {
  const ok = baseItem();
  const accept = [
    {},
    { status: 'wish', startedAt: null },
    { author: '' },
    { note: '' },
    { title: 'x'.repeat(160) },
    { author: 'x'.repeat(120) },
    { note: 'x'.repeat(500) },
    { pages: 0, progress: 0 },
    { pages: 0, progress: 10_000 },
    { pages: 10_000, progress: 10_000 },
    { pages: 240, progress: 240 },
    { startedAt: undefined, finishedAt: undefined, deletedAt: undefined },
    { finishedAt: T1 },
    { deletedAt: T1 },
    { ekstra: 'ukendte felter ignoreres', nested: { a: 1 } },
    { reader: 'marie' }, { reader: 'jacob' }, { reader: 'alfred' }
  ];
  for (const patch of accept) {
    assert.equal(validateShelfItem({ ...ok, ...patch }), '', `skal accepteres: ${JSON.stringify(patch)}`);
  }
  const reject = [
    [{ id: 'ikke-et-uuid' }, 'Hyldebogens id skal være et UUID'],
    [{ id: undefined }, 'Hyldebogens id skal være et UUID'],
    [{ id: '123e4567-e89b-62d3-a456-426614174100' }, 'Hyldebogens id skal være et UUID'],
    [{ reader: 'mormor' }, 'Ukendt læser'],
    [{ reader: '__proto__' }, 'Ukendt læser'],
    [{ status: 'done' }, 'Ukendt status på hyldebogen'],
    [{ status: undefined }, 'Ukendt status på hyldebogen'],
    [{ title: '' }, 'Titlen skal være 1–160 tegn'],
    [{ title: '   ' }, 'Titlen skal være 1–160 tegn'],
    [{ title: 'x'.repeat(161) }, 'Titlen skal være 1–160 tegn'],
    [{ title: 42 }, 'Titlen skal være 1–160 tegn'],
    [{ author: 'x'.repeat(121) }, 'Forfatteren må højst være 120 tegn'],
    [{ author: null }, 'Forfatteren må højst være 120 tegn'],
    [{ pages: -1 }, 'Sidetal skal være et heltal mellem 0 og 10.000'],
    [{ pages: 10_001 }, 'Sidetal skal være et heltal mellem 0 og 10.000'],
    [{ pages: 12.5 }, 'Sidetal skal være et heltal mellem 0 og 10.000'],
    [{ pages: '240' }, 'Sidetal skal være et heltal mellem 0 og 10.000'],
    [{ pages: Number.NaN }, 'Sidetal skal være et heltal mellem 0 og 10.000'],
    [{ progress: -1 }, 'Læst til side skal være et heltal mellem 0 og 10.000'],
    [{ progress: 10_001, pages: 0 }, 'Læst til side skal være et heltal mellem 0 og 10.000'],
    [{ progress: 1.5 }, 'Læst til side skal være et heltal mellem 0 og 10.000'],
    [{ progress: null }, 'Læst til side skal være et heltal mellem 0 og 10.000'],
    [{ progress: 241 }, 'Man kan ikke være nået længere end bogens sidste side'],
    [{ note: 'x'.repeat(501) }, 'Noten må højst være 500 tegn'],
    [{ note: undefined }, 'Noten må højst være 500 tegn'],
    [{ createdAt: 'i går' }, 'Versionsdatoen er ugyldig'],
    [{ createdAt: undefined }, 'Versionsdatoen er ugyldig'],
    [{ updatedAt: 12 }, 'Versionsdatoen er ugyldig'],
    [{ startedAt: 'snart' }, 'Versionsdatoen er ugyldig'],
    [{ finishedAt: 'aldrig' }, 'Versionsdatoen er ugyldig'],
    [{ deletedAt: 0 }, 'Versionsdatoen er ugyldig']
  ];
  for (const [patch, message] of reject) {
    const item = { ...ok, ...patch };
    assert.equal(validateShelfItem(item), message, `skal afvises: ${JSON.stringify(patch)}`);
    assert.equal(validShelfItem(item), false);
    // Samme regel på serveren — der findes kun én implementering.
    assert.equal(serverValidateShelfItem(item), message);
    assert.deepEqual(validateOperation(shelfOp(item)), { ok: false, error: message });
  }
  for (const garbage of [null, undefined, 0, 'bog', [], true, Symbol('x'), () => {}]) {
    assert.equal(validShelfItem(garbage), false);
  }
  assert.equal(validShelfItem({ ...ok, id: Symbol('id') }), false, 'et Symbol må ikke vælte valideringen');
});

test('shelf-operationer valideres og afvises med danske fejl', () => {
  const item = baseItem();
  assert.deepEqual(validateOperation(shelfOp(item)), { ok: true });
  assert.deepEqual(validateOperation({ ...shelfOp(item), operationId: 'x' }), { ok: false, error: 'Operation-id skal være et UUID' });
  assert.deepEqual(validateOperation({ ...shelfOp(item), createdAt: 'nu' }), { ok: false, error: 'Operationens dato er ugyldig' });
  assert.deepEqual(validateOperation({ ...shelfOp(item), item: undefined }), { ok: false, error: 'Hyldebogens id skal være et UUID' });
});

test('hyldebøger tæller aldrig med i sidetallet', () => {
  const state = applyOperation({ books: [] }, shelfOp({ ...baseItem(), pages: 9000, progress: 9000 }));
  assert.equal(state.shelf.length, 1);
  assert.equal(state.books.length, 0);
  assert.equal(totalPages(state), 0);
});

test('finishShelfItem laver en bog med samme id og en afsluttet hyldebog', () => {
  const item = baseItem();
  const { book, item: finished } = finishShelfItem(item, { pages: '250', date: '2026-12-03', emoji: '🤩', comment: '  Super ' }, T2);
  assert.deepEqual(book, {
    id: itemId, title: 'Ronja Røverdatter', author: 'Astrid Lindgren', pages: 250, reader: 'hugo', emoji: '🤩', comment: 'Super',
    date: '2026-12-03', createdAt: T2, updatedAt: T2, deletedAt: null
  });
  assert.equal(validBook(book), true);
  assert.deepEqual(finished, { ...item, finishedAt: T2, updatedAt: T2, pages: 250, progress: 250 });
  assert.equal(validShelfItem(finished), true);
  const renamed = finishShelfItem(item, { pages: 250, date: '2026-12-03', emoji: '😍', title: ' Ronja ', author: '' }, T2).book;
  assert.equal(renamed.title, 'Ronja');
  assert.equal(renamed.author, '');
  assert.equal(renamed.comment, '');
});

test('to enheder afslutter samme hyldebog samtidig: én bog, ingen dobbelttælling', () => {
  const item = baseItem();
  const start = applyOperation({ books: [] }, shelfOp(item));
  const deviceA = finishShelfItem(item, { pages: 240, date: '2026-12-03', emoji: '🤩' }, '2026-12-03T10:00:00.000Z');
  const deviceB = finishShelfItem(item, { pages: 240, date: '2026-12-03', emoji: '😍' }, '2026-12-03T10:00:01.000Z');
  const opsA = [
    { operationId: stableUuid('a-book'), type: 'upsert', createdAt: deviceA.book.createdAt, book: deviceA.book },
    { operationId: stableUuid('a-item'), type: 'shelf', createdAt: deviceA.item.updatedAt, item: deviceA.item }
  ];
  const opsB = [
    { operationId: stableUuid('b-book'), type: 'upsert', createdAt: deviceB.book.createdAt, book: deviceB.book },
    { operationId: stableUuid('b-item'), type: 'shelf', createdAt: deviceB.item.updatedAt, item: deviceB.item }
  ];
  const a = opsA.reduce(applyOperation, start);
  const b = opsB.reduce(applyOperation, start);
  for (const merged of [mergeStates(a, b), mergeStates(b, a)]) {
    assert.equal(merged.books.length, 1);
    assert.equal(totalPages(merged), 240);
    assert.equal(merged.books[0].emoji, '😍', 'den seneste afslutning vinder');
    assert.equal(merged.shelf.length, 1);
    assert.ok(merged.shelf[0].finishedAt);
    assert.deepEqual(visibleShelf(merged), []);
  }
  for (const log of [[...opsA, ...opsB, shelfOp(item)], [...opsB, ...opsA, ...opsA]]) {
    const server = mergeOperations(log);
    assert.equal(server.books.length, 1);
    assert.equal(totalPages(server), 240);
    assert.equal(server.shelf.length, 1);
    assert.equal(server.shelf[0].finishedAt, '2026-12-03T10:00:01.000Z');
  }
});

test('hyldebøger: tombstones og sidste skriver vinder, uafgjort beholder den første', () => {
  const item = baseItem();
  const moved = { ...item, progress: 80, updatedAt: T1 };
  const deleted = { ...item, deletedAt: T2, updatedAt: T2 };
  assert.equal(mergeStates({ shelf: [item] }, { shelf: [moved] }).shelf[0].progress, 80);
  assert.equal(mergeStates({ shelf: [moved] }, { shelf: [item] }).shelf[0].progress, 80, 'en ældre version må ikke vinde');
  const gone = mergeStates({ shelf: [moved] }, { shelf: [deleted] });
  assert.equal(gone.shelf.length, 1, 'tombstonen bevares');
  assert.deepEqual(visibleShelf(gone), []);
  const tie = { ...moved, progress: 99 };
  assert.equal(mergeStates({ shelf: [moved] }, { shelf: [tie] }).shelf[0].progress, 80);
  assert.equal(mergeStates({ shelf: [tie] }, { shelf: [moved] }).shelf[0].progress, 99);
  assert.equal(mergeOperations([shelfOp(moved, 1), shelfOp(tie, 2)]).shelf[0].progress, 80);
  assert.equal(mergeOperations([shelfOp(tie, 2), shelfOp(moved, 1)]).shelf[0].progress, 99);
  assert.equal(mergeOperations([shelfOp(deleted, 3), shelfOp(moved, 1)]).shelf[0].deletedAt, T2);
});

test('visibleShelf viser kun aktive hyldebøger og tåler manglende shelf', () => {
  const item = baseItem();
  const other = { ...item, id: stableUuid('anden') };
  const state = sanitizeState({ shelf: [item, { ...other, deletedAt: T1 }, { ...other, id: stableUuid('tredje'), finishedAt: T1 }] });
  assert.deepEqual(visibleShelf(state).map(entry => entry.id), [itemId]);
  assert.deepEqual(visibleShelf({ books: [] }), []);
  assert.deepEqual(visibleShelf(null), []);
});

test('sanitizeState tåler skrald af enhver type uden at kaste', () => {
  const garbage = [
    null, undefined, 0, 1, NaN, '', 'tekst', true, false, [], [1, 2], Symbol('x'), 10n, () => {},
    { books: null, shelf: null, profiles: null },
    { books: 'abc', shelf: 5, profiles: [] },
    { books: [null, 1, 'x', [], {}], shelf: [null, 1, 'x', [], {}, { id: Symbol('s') }], profiles: 'x' },
    { shelf: [{ ...baseItem(), title: Symbol('t') }] },
    { prize: 5, prizeUpdatedAt: {}, celebrated: 'abc', muted: 'ja' },
    Object.create(null)
  ];
  for (const value of garbage) {
    const state = sanitizeState(value);
    assert.deepEqual(Object.keys(state), ['books', 'shelf', 'profiles', 'prize', 'prizeUpdatedAt', 'celebrated', 'muted']);
    assert.ok(Array.isArray(state.books));
    assert.ok(Array.isArray(state.shelf));
    mergeStates(value, value);
    applyOperation(value, value);
    mergeOperations([value]);
  }
  assert.deepEqual(sanitizeState(null), sanitizeState({}));
});

test('stableUuid er deterministisk, UUID-formet og spreder sig', () => {
  assert.equal(stableUuid('hugo:Ronja'), stableUuid('hugo:Ronja'));
  assert.notEqual(stableUuid('hugo:Ronja'), stableUuid('hugo:Ronjb'));
  const seen = new Set();
  for (let i = 0; i < 20_000; i++) {
    const id = stableUuid(`seed-${i}`);
    assert.match(id, UUID);
    seen.add(id);
  }
  assert.equal(seen.size, 20_000);
  assert.match(stableUuid(''), UUID);
  assert.match(stableUuid('æøå 🚀'), UUID);
  // Eget navnerum: ikke det samme som v1-migreringens id for samme seed.
  assert.notEqual(stableUuid('1'), '1');
});

test('hyldebøger kræver tidspunkter i den præcise form, appen selv skriver — bøger gør ikke', () => {
  const loose = ['Wed, 09 Dec 2026 10:00:00 GMT', '2026-12-09T10:00:00Z', '2026-12-09', '2026-12-09T10:00:00.000+01:00'];
  for (const stamp of loose) {
    for (const field of ['createdAt', 'updatedAt', 'startedAt', 'finishedAt', 'deletedAt']) {
      const item = { ...baseItem(), [field]: stamp };
      assert.equal(validateShelfItem(item), 'Versionsdatoen er ugyldig', `${field}: ${stamp}`);
      assert.deepEqual(validateOperation({ ...shelfOp(item), createdAt: T0 }), { ok: false, error: 'Versionsdatoen er ugyldig' });
      assert.equal(serverValidateShelfItem(item), 'Versionsdatoen er ugyldig');
      assert.deepEqual(sanitizeState({ shelf: [item] }).shelf, [], 'en løs dato kommer heller ikke ind i tilstanden');
    }
  }
  // null/undefined betyder "ikke sat" og er stadig gyldige.
  assert.equal(validateShelfItem({ ...baseItem(), finishedAt: null, deletedAt: undefined }), '');
  // Bøger beholder den løse regel præcis som før: gamle enheder har skrevet andre former.
  const book = { id: itemId, title: 'Ronja', author: '', pages: 10, reader: 'hugo', emoji: '😂', comment: '', date: '2026-12-09', deletedAt: null };
  for (const stamp of ['Wed, 09 Dec 2026 10:00:00 GMT', '2026-12-09T10:00:00Z']) {
    const loose = { ...book, createdAt: stamp, updatedAt: stamp };
    assert.equal(validBook(loose), true, stamp);
    assert.deepEqual(validateOperation({ operationId: stableUuid(`løs-${stamp}`), type: 'upsert', createdAt: stamp, book: loose }), { ok: true });
  }
});

test('alt hvad appen selv laver af hyldebøger, har tidspunkter i den præcise form', () => {
  const item = createShelfItem({ reader: 'hugo', status: 'reading', title: 'Momo' });
  assert.equal(validShelfItem(item), true);
  const { item: finished } = finishShelfItem(item, { pages: 10, date: '2026-12-09', emoji: '🤩' });
  assert.equal(validShelfItem(finished), true);
});
