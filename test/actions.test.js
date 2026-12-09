import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_OPERATION_BYTES, OUTBOX_KEY, STORAGE_KEY } from '../src/config.js';
import { LEGACY_PRIZE_TIME } from '../src/legacy.js';
import { mergeStates, operationFits, sanitizeState, validateNewOperation, validateOperation, visibleBooks, visibleShelf } from '../src/state.js';
import { createStore } from '../src/store.js';
import { createActions, importOperations, importPlan, stampAfter } from '../src/ui/actions.js';
import { expected, familyState } from '../fixtures/family.js';

/* ---------- testdobler ---------- */

function fakeStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    full: false,
    getItem: key => (values.has(key) ? values.get(key) : null),
    setItem(key, value) {
      if (this.full) throw new DOMException('Lageret er fuldt', 'QuotaExceededError');
      values.set(key, String(value));
    },
    removeItem: key => values.delete(key),
    json: key => JSON.parse(values.get(key) ?? 'null')
  };
}

// Enheden er offline i disse test: handlingerne skal virke uden netværk.
const offline = async () => { throw new TypeError('Failed to fetch'); };

function device(state = null) {
  const storage = fakeStorage(state ? { [STORAGE_KEY]: JSON.stringify(state) } : {});
  const store = createStore({ storage, fetch: offline, events: null });
  return { storage, store, actions: createActions(store), outbox: () => storage.json(OUTBOX_KEY) ?? [] };
}

const pages = state => visibleBooks(state).reduce((sum, book) => sum + book.pages, 0);
const BOOK = { title: 'Gummi-Tarzan', author: 'Ole Lund Kirkegaard', pages: 96, reader: 'alfred', emoji: '😂', comment: '', date: '2026-12-01' };
const FUTURE = '2031-01-01T00:00:00.000Z';

/* ---------- stampAfter ---------- */

test('stampAfter giver nu, når uret er foran den gamle version', () => {
  const before = new Date().toISOString();
  const stamp = stampAfter('2026-08-01T10:00:00.000Z', undefined, null);
  assert.ok(stamp >= before);
  assert.ok(stamp > '2026-08-01T10:00:00.000Z');
});

test('stampAfter vinder også over en version fra en enhed, hvis ur går forud', () => {
  for (const stamp of [stampAfter(FUTURE), stampAfter('2026-08-01T10:00:00.000Z', FUTURE, '2029-01-01T00:00:00.000Z')]) {
    assert.ok(stamp > FUTURE, stamp);
    assert.ok(stamp <= '2031-01-01T00:00:01.000Z', stamp);
    assert.equal(new Date(stamp).toISOString(), stamp);
  }
});

test('stampAfter: to enheder, der retter samme version med et ur bagud, får sjældent samme stempel', () => {
  const stamps = new Set(Array.from({ length: 200 }, () => stampAfter(FUTURE)));
  assert.ok(stamps.size > 100, `kun ${stamps.size} forskellige stempler`);
});

/* ---------- læste bøger ---------- */

test('addBook gemmer bogen lokalt og lægger én gyldig operation i udbakken', () => {
  const { store, actions, outbox } = device();
  const result = actions.addBook(BOOK);
  assert.equal(result.ok, true);
  assert.deepEqual(visibleBooks(store.getState()).map(book => book.title), ['Gummi-Tarzan']);
  assert.equal(outbox().length, 1);
  assert.equal(outbox()[0].type, 'upsert');
  assert.deepEqual(validateOperation(outbox()[0]), { ok: true });
  assert.equal(outbox()[0].book.id, result.book.id);
});

test('addBook afviser en ugyldig bog uden at gemme noget', () => {
  const { store, actions, outbox } = device();
  for (const fields of [{ ...BOOK, title: '   ' }, { ...BOOK, pages: 0 }, { ...BOOK, pages: 'mange' }, { ...BOOK, reader: 'onkel' }, { ...BOOK, date: 'i går' }, { ...BOOK, emoji: '🙂' }]) {
    const result = actions.addBook(fields);
    assert.equal(result.ok, false, JSON.stringify(fields));
    assert.equal(typeof result.error, 'string');
  }
  assert.equal(store.getState().books.length, 0);
  assert.equal(outbox().length, 0);
});

test('de eksisterende bøger er urørte efter en ny bog', () => {
  const { store, actions } = device(familyState);
  const before = structuredClone(store.getState().books);
  assert.equal(pages(store.getState()), expected.total);
  actions.addBook(BOOK);
  const after = store.getState().books;
  assert.equal(after.length, before.length + 1);
  for (const book of before) assert.deepEqual(after.find(entry => entry.id === book.id), book);
  assert.equal(pages(store.getState()), expected.total + 96);
});

test('editBook beholder id og oprettelsestid og vinder over den gamle version', () => {
  const { store, actions } = device();
  const { book } = actions.addBook(BOOK);
  const result = actions.editBook(book.id, { ...BOOK, pages: 104, comment: 'Sjov!' });
  assert.equal(result.ok, true);
  assert.equal(result.book.id, book.id);
  assert.equal(result.book.createdAt, book.createdAt);
  assert.ok(result.book.updatedAt > book.updatedAt);
  assert.equal(pages(store.getState()), 104);
  // Sammenflettet med en enhed, der kun har den gamle version, vinder rettelsen begge veje.
  const old = sanitizeState({ books: [book] });
  assert.equal(pages(mergeStates(old, store.getState())), 104);
  assert.equal(pages(mergeStates(store.getState(), old)), 104);
});

test('en rettelse vinder, selv om den gamle version er stemplet af et ur, der går forud', () => {
  const skewed = { ...sanitizeState({}), books: [{ id: '11111111-1111-4111-8111-111111111111', ...BOOK, createdAt: FUTURE, updatedAt: FUTURE, deletedAt: null }] };
  const { store, actions } = device(skewed);
  const result = actions.editBook(skewed.books[0].id, { ...BOOK, pages: 200 });
  assert.equal(result.ok, true);
  assert.ok(result.book.updatedAt > FUTURE);
  assert.equal(pages(mergeStates(skewed, store.getState())), 200);
  const trashed = actions.trashBook(skewed.books[0].id);
  assert.ok(trashed.book.deletedAt > FUTURE);
  assert.equal(pages(mergeStates(skewed, store.getState())), 0);
});

test('en post med et stempel, ingen rigtig klient skriver, giver en ærlig fejl i stedet for "gemt"', () => {
  const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
  const stamps = ['Wed, 01 Jan 2020 00:00:00 GMT', '9999-12-31T23:59:59.999Z', 'december 3, 2026'];
  const books = ids.map((id, index) => ({ id, ...BOOK, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: stamps[index], deletedAt: null }));
  const item = { id: '44444444-4444-4444-8444-444444444444', reader: 'hugo', status: 'reading', title: 'Momo', author: '', pages: 200, progress: 10, note: '', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '9999-12-31T23:59:59.999Z', startedAt: null, finishedAt: null, deletedAt: null };
  const poisoned = { ...sanitizeState({}), books, shelf: [item], profiles: { hugo: { avatar: '👽', updatedAt: '9999-12-31T23:59:59.999Z' } }, prize: 'Spam', prizeUpdatedAt: 'Wed, 01 Jan 2020 00:00:00 GMT' };
  const { store, actions } = device(poisoned);
  const before = structuredClone(store.getState());
  const results = [
    ...ids.flatMap(id => [actions.trashBook(id), actions.editBook(id, { pages: 5 }), actions.restoreBook(id)]),
    actions.updateShelfItem(item.id, { progress: 50 }), actions.removeShelfItem(item.id),
    actions.finishFromShelf(item.id, { pages: 200, date: '2026-12-08', emoji: '🤩' }),
    actions.setAvatar('hugo', '🦊'), actions.setPrize('Biffen')
  ];
  for (const result of results) {
    assert.equal(result.ok, false);
    assert.match(result.error, /forkert dato/);
  }
  const after = store.getState();
  assert.deepEqual(after.books, before.books);
  assert.deepEqual(after.profiles, before.profiles);
  assert.equal(after.prize, 'Spam');
  assert.deepEqual(after.shelf, before.shelf);
  // Almindelige poster ved siden af virker som altid.
  assert.equal(actions.addBook(BOOK).ok, true);
});

test('editBook med ugyldige felter ændrer ingenting', () => {
  const { store, actions, outbox } = device();
  const { book } = actions.addBook(BOOK);
  assert.equal(actions.editBook(book.id, { ...BOOK, pages: -5 }).ok, false);
  assert.equal(actions.editBook('findes-ikke', BOOK).ok, false);
  assert.deepEqual(store.getState().books, [book]);
  assert.equal(outbox().length, 1);
});

test('editBook med kun kommentaren beholder et nyere sidetal fra en anden enhed', () => {
  const first = device();
  const { book } = first.actions.addBook(BOOK);
  // En anden enhed retter sidetallet, og rettelsen når hertil, mens formularen står åben.
  const second = device(first.store.getState());
  assert.equal(second.actions.editBook(book.id, { pages: 200 }).ok, true);
  first.store.commit(second.outbox().at(-1));
  assert.equal(first.store.getState().books[0].pages, 200);
  const result = first.actions.editBook(book.id, { comment: 'Vildt sjov!' });
  assert.equal(result.ok, true);
  const stored = first.store.getState().books.find(entry => entry.id === book.id);
  assert.equal(stored.pages, 200);
  assert.equal(stored.comment, 'Vildt sjov!');
  assert.equal(stored.title, BOOK.title);
  assert.equal(pages(first.store.getState()), 200);
  assert.deepEqual(validateOperation(first.outbox().at(-1)), { ok: true });
});

test('editBook ignorerer ukendte felter og felter uden for bogens indhold', () => {
  const { store, actions } = device();
  const { book } = actions.addBook(BOOK);
  const result = actions.editBook(book.id, {
    comment: 'Ny', id: '22222222-2222-4222-8222-222222222222', createdAt: '2020-01-01T00:00:00.000Z',
    updatedAt: '2099-01-01T00:00:00.000Z', deletedAt: '2026-12-01T00:00:00.000Z', ekstra: 'hemmelig'
  });
  assert.equal(result.ok, true);
  const stored = store.getState().books[0];
  assert.deepEqual(Object.keys(stored).sort(), Object.keys(book).sort());
  assert.equal(stored.id, book.id);
  assert.equal(stored.createdAt, book.createdAt);
  assert.equal(stored.deletedAt, null);
  assert.ok(stored.updatedAt > book.updatedAt && stored.updatedAt < '2099');
  assert.deepEqual({ ...stored, comment: '', updatedAt: book.updatedAt }, book);
});

test('editBook uden ændrede felter skriver intet, men svarer ok', () => {
  const { store, actions, outbox, storage } = device();
  const { book } = actions.addBook(BOOK);
  const saved = storage.values.get(STORAGE_KEY);
  for (const fields of [{}, { pages: 96, title: 'Gummi-Tarzan' }, { ...BOOK }, { pages: '96', ekstra: 1 }]) {
    const result = actions.editBook(book.id, fields);
    assert.equal(result.ok, true, JSON.stringify(fields));
    assert.deepEqual(result.book, book);
  }
  assert.deepEqual(store.getState().books, [book]);
  assert.equal(outbox().length, 1);
  assert.equal(storage.values.get(STORAGE_KEY), saved);
});

test('trashBook og restoreBook: bogen forsvinder fra tallet og kommer uændret tilbage', () => {
  const { store, actions } = device(familyState);
  const victim = visibleBooks(store.getState())[0];
  const trashed = actions.trashBook(victim.id);
  assert.equal(trashed.ok, true);
  assert.equal(pages(store.getState()), expected.total - victim.pages);
  assert.ok(store.getState().books.some(book => book.id === victim.id && book.deletedAt), 'bogen ligger i papirkurven, ikke slettet');
  const restored = actions.restoreBook(victim.id);
  assert.equal(restored.ok, true);
  assert.equal(pages(store.getState()), expected.total);
  const { updatedAt, ...rest } = store.getState().books.find(book => book.id === victim.id);
  const { updatedAt: was, ...original } = victim;
  assert.deepEqual(rest, original);
  assert.ok(updatedAt > was);
});

/* ---------- boghylden ---------- */

test('hyldebøger tæller ikke med i sidetallet og kan rettes', () => {
  const { store, actions } = device(familyState);
  const added = actions.addShelfItem({ reader: 'hugo', status: 'wish', title: 'Hobbitten', author: 'J.R.R. Tolkien', pages: 310 });
  assert.equal(added.ok, true);
  assert.equal(pages(store.getState()), expected.total);
  assert.equal(added.item.startedAt ?? null, null);

  const started = actions.updateShelfItem(added.item.id, { status: 'reading', progress: 40 });
  assert.equal(started.ok, true);
  assert.equal(started.item.status, 'reading');
  assert.equal(started.item.progress, 40);
  assert.ok(started.item.startedAt);
  assert.ok(started.item.updatedAt > added.item.updatedAt);

  // Sidetallet rettes ned under bogmærket: bogmærket følger med, så posten forbliver gyldig.
  const shorter = actions.updateShelfItem(added.item.id, { pages: 30 });
  assert.equal(shorter.ok, true);
  assert.equal(shorter.item.progress, 30);

  assert.equal(actions.updateShelfItem(added.item.id, { progress: 31 }).ok, false, 'længere end bogen er ugyldigt');
  assert.equal(actions.updateShelfItem(added.item.id, { title: '' }).ok, false);
  assert.equal(store.getState().shelf.find(item => item.id === added.item.id).progress, 30);
  assert.equal(pages(store.getState()), expected.total);
});

test('addShelfItem afviser ugyldige hyldebøger', () => {
  const { store, actions, outbox } = device();
  assert.equal(actions.addShelfItem({ reader: 'hugo', status: 'wish', title: '' }).ok, false);
  assert.equal(actions.addShelfItem({ reader: 'nabo', status: 'wish', title: 'Hobbitten' }).ok, false);
  assert.equal(actions.addShelfItem({ reader: 'hugo', status: 'måske', title: 'Hobbitten' }).ok, false);
  assert.equal(store.getState().shelf.length, 0);
  assert.equal(outbox().length, 0);
});

test('removeShelfItem og restoreShelfItem', () => {
  const { store, actions } = device();
  const { item } = actions.addShelfItem({ reader: 'marie', status: 'reading', title: 'Tante Ulrikkes vej', pages: 254, progress: 157 });
  assert.equal(visibleShelf(store.getState()).length, 1);
  assert.equal(actions.removeShelfItem(item.id).ok, true);
  assert.equal(visibleShelf(store.getState()).length, 0);
  assert.equal(actions.updateShelfItem(item.id, { progress: 160 }).ok, false, 'en fjernet hyldebog kan ikke rettes');
  assert.equal(actions.restoreShelfItem(item.id).ok, true);
  assert.equal(visibleShelf(store.getState()).length, 1);
  assert.equal(visibleShelf(store.getState())[0].progress, 157);
});

test('finishFromShelf: hyldebogen bliver til én læst bog med samme id — to operationer, bogen først', () => {
  const { store, actions, outbox } = device(familyState);
  const { item } = actions.addShelfItem({ reader: 'hugo', status: 'reading', title: 'Harry Potter og Dødsregalierne', author: 'J.K. Rowling', pages: 607, progress: 109 });
  const result = actions.finishFromShelf(item.id, { pages: 607, date: '2026-12-09', emoji: '🤩', comment: 'Vildt god' });
  assert.equal(result.ok, true);
  assert.equal(result.book.id, item.id);
  assert.equal(result.book.title, 'Harry Potter og Dødsregalierne');
  assert.equal(result.book.reader, 'hugo');
  assert.equal(pages(store.getState()), expected.total + 607);
  assert.equal(visibleShelf(store.getState()).length, 0, 'bogen står ikke længere som "læser nu"');
  assert.ok(store.getState().shelf.find(entry => entry.id === item.id).finishedAt);
  assert.deepEqual(outbox().map(operation => operation.type), ['shelf', 'upsert', 'shelf']);
  for (const operation of outbox()) assert.deepEqual(validateOperation(operation), { ok: true });

  // Et dobbelttryk må ikke give to bøger.
  const again = actions.finishFromShelf(item.id, { pages: 607, date: '2026-12-09', emoji: '🤩' });
  assert.equal(again.ok, false);
  assert.equal(pages(store.getState()), expected.total + 607);
  assert.equal(outbox().length, 3);
});

test('finishFromShelf afviser ugyldige oplysninger uden at røre hylden', () => {
  const { store, actions } = device();
  const { item } = actions.addShelfItem({ reader: 'hugo', status: 'reading', title: 'Hobbitten', pages: 0 });
  assert.equal(actions.finishFromShelf(item.id, { pages: 0, date: '2026-12-09', emoji: '🤩' }).ok, false, 'en læst bog skal have et sidetal');
  assert.equal(actions.finishFromShelf(item.id, { pages: 310, date: 'snart', emoji: '🤩' }).ok, false);
  assert.equal(actions.finishFromShelf('findes-ikke', { pages: 310, date: '2026-12-09', emoji: '🤩' }).ok, false);
  assert.equal(store.getState().books.length, 0);
  assert.equal(visibleShelf(store.getState()).length, 1);
});

test('to enheder gør samme hyldebog færdig: familien får én bog og siderne tælles én gang', () => {
  const first = device();
  const { item } = first.actions.addShelfItem({ reader: 'hugo', status: 'reading', title: 'Hobbitten', pages: 310 });
  const second = device(first.store.getState());
  first.actions.finishFromShelf(item.id, { pages: 310, date: '2026-12-08', emoji: '🤩' });
  second.actions.finishFromShelf(item.id, { pages: 312, date: '2026-12-09', emoji: '😍' });
  for (const merged of [mergeStates(first.store.getState(), second.store.getState()), mergeStates(second.store.getState(), first.store.getState())]) {
    assert.equal(visibleBooks(merged).length, 1);
    assert.ok([310, 312].includes(pages(merged)));
    assert.equal(visibleShelf(merged).length, 0);
  }
});

test('reopenShelfItem fortryder "Færdig!": bogen i papirkurven, hyldebogen tilbage med bogmærket', () => {
  const { store, actions, outbox } = device(familyState);
  const { item } = actions.addShelfItem({ reader: 'hugo', status: 'reading', title: 'Hobbitten', pages: 310, progress: 120 });
  const finished = actions.finishFromShelf(item.id, { pages: 312, date: '2026-12-09', emoji: '🤩' });
  assert.deepEqual(finished.before, { pages: 310, progress: 120 });
  assert.equal(pages(store.getState()), expected.total + 312);

  const undone = actions.reopenShelfItem(item.id, finished.before);
  assert.equal(undone.ok, true);
  assert.equal(pages(store.getState()), expected.total, 'siderne tæller ikke længere med');
  const [back] = visibleShelf(store.getState());
  assert.equal(back.id, item.id);
  assert.equal(back.pages, 310);
  assert.equal(back.progress, 120);
  assert.equal(back.finishedAt, null);
  assert.ok(store.getState().books.find(book => book.id === item.id).deletedAt, 'bogen ligger i papirkurven, ikke væk');
  for (const operation of outbox()) assert.deepEqual(validateOperation(operation), { ok: true });

  // Bogen kan gøres færdig igen — og er stadig kun én bog.
  assert.equal(actions.finishFromShelf(item.id, { pages: 310, date: '2026-12-10', emoji: '😍' }).ok, true);
  assert.equal(visibleBooks(store.getState()).filter(book => book.id === item.id).length, 1);
  assert.equal(pages(store.getState()), expected.total + 310);
  assert.equal(visibleShelf(store.getState()).length, 0);
});

test('reopenShelfItem uden bogmærke-oplysninger og med ukendt bog', () => {
  const { store, actions } = device();
  const { item } = actions.addShelfItem({ reader: 'alfred', status: 'reading', title: 'Gummi-Tarzan', pages: 96, progress: 34 });
  actions.finishFromShelf(item.id, { pages: 96, date: '2026-12-09', emoji: '😂' });
  assert.equal(actions.reopenShelfItem('findes-ikke').ok, false);
  assert.equal(actions.reopenShelfItem(item.id).ok, true);
  const [back] = visibleShelf(store.getState());
  assert.equal(back.progress, 96, 'uden oplysninger står bogmærket på sidste side');
  assert.equal(visibleBooks(store.getState()).length, 0);
});

test('én enhed fortryder "Færdig!", mens en anden endnu kun kender den færdige bog: fortrydelsen vinder', () => {
  const first = device();
  const { item } = first.actions.addShelfItem({ reader: 'hugo', status: 'reading', title: 'Hobbitten', pages: 310, progress: 200 });
  const finished = first.actions.finishFromShelf(item.id, { pages: 310, date: '2026-12-08', emoji: '🤩' });
  const second = device(first.store.getState());
  first.actions.reopenShelfItem(item.id, finished.before);
  for (const merged of [mergeStates(first.store.getState(), second.store.getState()), mergeStates(second.store.getState(), first.store.getState())]) {
    assert.equal(visibleBooks(merged).length, 0);
    assert.equal(visibleShelf(merged).length, 1);
    assert.equal(visibleShelf(merged)[0].progress, 200);
  }
});

test('addBook med en bog fra hylden afslutter hyldebogen i samme hug', () => {
  const { store, actions } = device();
  const { item } = actions.addShelfItem({ reader: 'alfred', status: 'reading', title: 'Gummi-Tarzan', pages: 96, progress: 34 });
  const result = actions.addBook(BOOK, { shelfItemId: item.id });
  assert.equal(result.ok, true);
  assert.equal(result.book.id, item.id);
  assert.equal(visibleBooks(store.getState()).length, 1);
  assert.equal(visibleShelf(store.getState()).length, 0);
});

test('addBook kobler ikke til en anden læsers hyldebog', () => {
  const { store, actions } = device();
  const { item } = actions.addShelfItem({ reader: 'hugo', status: 'reading', title: 'Gummi-Tarzan', pages: 96 });
  const result = actions.addBook(BOOK, { shelfItemId: item.id });
  assert.equal(result.ok, true);
  assert.notEqual(result.book.id, item.id);
  assert.equal(visibleShelf(store.getState()).length, 1, 'Hugos hyldebog står der stadig');
});

// Hugo skriver titlen på sin hyldebog her, mens den bliver sendt afsted fra en anden enhed.
function finishedElsewhere() {
  const here = device();
  const { item } = here.actions.addShelfItem({ reader: 'alfred', status: 'reading', title: 'Gummi-Tarzan', pages: 96, progress: 34 });
  const there = device(here.store.getState());
  assert.equal(there.actions.finishFromShelf(item.id, { pages: 96, date: '2026-12-08', emoji: '🤩' }).ok, true);
  const [upsert, shelf] = there.outbox().slice(-2);
  return { here, item, upsert, shelf };
}

const sentOnce = (here, item) => {
  assert.equal(visibleBooks(here.store.getState()).length, 1);
  assert.equal(pages(here.store.getState()), 96);
  assert.equal(here.store.getState().books[0].id, item.id);
};

test('addBook til en hyldebog, der er sendt afsted fra en anden enhed, tæller ikke siderne to gange', () => {
  const { here, item, upsert, shelf } = finishedElsewhere();
  here.store.commit([upsert, shelf]);
  const before = here.outbox().length;
  const result = here.actions.addBook(BOOK, { shelfItemId: item.id });
  assert.deepEqual(result, { ok: false, already: true, error: '“Gummi-Tarzan” er allerede sendt afsted — siderne tæller med.' });
  sentOnce(here, item);
  assert.equal(here.outbox().length, before);
});

test('addBook: kun den læste bog er nået hertil, hyldebogen ser stadig ulæst ud — intet nyt', () => {
  const { here, item, upsert } = finishedElsewhere();
  here.store.commit(upsert);
  assert.equal(here.store.getState().shelf[0].finishedAt, null);
  const book = structuredClone(here.store.getState().books[0]);
  const result = here.actions.addBook({ ...BOOK, pages: 120, comment: 'Anden udgave' }, { shelfItemId: item.id });
  assert.equal(result.ok, false);
  assert.equal(result.already, true);
  sentOnce(here, item);
  assert.deepEqual(here.store.getState().books[0], book, 'den anden enheds bog er urørt');
});

test('addBook: en hyldebog, der blev fjernet fra hylden, giver en helt almindelig ny bog', () => {
  const { store, actions } = device();
  const { item } = actions.addShelfItem({ reader: 'alfred', status: 'wish', title: 'Gummi-Tarzan' });
  assert.equal(actions.removeShelfItem(item.id).ok, true);
  const result = actions.addBook(BOOK, { shelfItemId: item.id });
  assert.equal(result.ok, true);
  assert.notEqual(result.book.id, item.id);
  assert.equal(pages(store.getState()), 96);
  assert.ok(store.getState().shelf[0].deletedAt);
});

test('addBook: en anden læsers færdige hyldebog med samme titel stopper ikke en ny bog', () => {
  const { here, item, upsert, shelf } = finishedElsewhere();
  here.store.commit([upsert, shelf]);
  const result = here.actions.addBook({ ...BOOK, reader: 'marie' }, { shelfItemId: item.id });
  assert.equal(result.ok, true);
  assert.notEqual(result.book.id, item.id);
  assert.equal(result.book.reader, 'marie');
  assert.equal(pages(here.store.getState()), 192);
});

/* ---------- præmie, figur, enhedens egne valg ---------- */

test('setPrize overtager en præmie fra den gamle version 1', () => {
  const { store, actions, outbox } = device({ ...familyState, prize: 'Jubiii!', prizeUpdatedAt: LEGACY_PRIZE_TIME });
  assert.equal(actions.setPrize('  En tur i Legoland  ').ok, true);
  assert.equal(store.getState().prize, 'En tur i Legoland');
  assert.ok(store.getState().prizeUpdatedAt > '2026-01-01');
  assert.equal(outbox().at(-1).type, 'settings');
});

test('setAvatar gemmer en kendt figur og afviser en ukendt', () => {
  const { store, actions } = device();
  assert.equal(actions.setAvatar('hugo', '🐲').ok, true);
  assert.equal(store.getState().profiles.hugo.avatar, '🐲');
  const first = store.getState().profiles.hugo.updatedAt;
  assert.equal(actions.setAvatar('hugo', '🦖').ok, true);
  assert.ok(store.getState().profiles.hugo.updatedAt > first);
  assert.equal(actions.setAvatar('hugo', '💩').ok, false);
  assert.equal(actions.setAvatar('nabo', '🐲').ok, false);
  assert.equal(store.getState().profiles.hugo.avatar, '🦖');
});

test('lyd og viste milepæle bliver på enheden og sendes ikke til serveren', () => {
  const { store, actions, outbox } = device();
  actions.setMuted(true);
  actions.markCelebrated([25]);
  actions.markCelebrated([25, 50]);
  assert.equal(store.getState().muted, true);
  assert.deepEqual(store.getState().celebrated, [25, 50]);
  assert.equal(outbox().length, 0);
});

test('et fuldt lager giver en fejlbesked i stedet for at vælte appen', () => {
  const { storage, store, actions } = device(familyState);
  storage.full = true;
  let result;
  assert.doesNotThrow(() => { result = actions.addBook(BOOK); });
  assert.equal(result.ok, false);
  assert.match(result.error, /gemme/);
  storage.full = false;
  assert.equal(pages(sanitizeState(storage.json(STORAGE_KEY))), expected.total, 'de gemte bøger er urørte');
  assert.ok(pages(store.getState()) >= expected.total);
});

/* ---------- import ---------- */

test('import af familiens egen eksport ændrer ingenting', () => {
  const { store, actions, outbox } = device(familyState);
  const exported = JSON.parse(JSON.stringify(store.getState()));
  const plan = actions.previewImport(exported);
  assert.equal(plan.books.total, familyState.books.length);
  assert.equal(plan.books.valid, familyState.books.length);
  assert.equal(plan.books.fresh.length, 0);
  const result = actions.importData(exported);
  assert.deepEqual({ ok: result.ok, imported: result.imported }, { ok: true, imported: 0 });
  assert.equal(outbox().length, 0);
  assert.deepEqual(store.getState().books, familyState.books);
});

test('import på en tom enhed henter alt — og anden gang intet', () => {
  const source = device(familyState);
  source.actions.addShelfItem({ reader: 'hugo', status: 'wish', title: 'Hobbitten' });
  source.actions.setAvatar('hugo', '🐲');
  source.actions.setPrize('En tur i Legoland');
  const exported = JSON.parse(JSON.stringify(source.store.getState()));

  const target = device();
  const result = target.actions.importData(exported);
  assert.equal(result.ok, true);
  assert.equal(result.imported, familyState.books.length + 3);
  assert.equal(pages(target.store.getState()), expected.total);
  assert.equal(visibleShelf(target.store.getState()).length, 1);
  assert.equal(target.store.getState().profiles.hugo.avatar, '🐲');
  assert.equal(target.store.getState().prize, 'En tur i Legoland');
  for (const operation of target.outbox()) assert.deepEqual(validateOperation(operation), { ok: true });

  assert.equal(target.actions.importData(exported).imported, 0);
  assert.equal(target.outbox().length, result.imported);
});

test('samme fil giver samme operationer på alle enheder', () => {
  const exported = JSON.parse(JSON.stringify(familyState));
  const ids = () => importOperations(importPlan(sanitizeState({}), exported)).map(operation => operation.operationId);
  assert.deepEqual(ids(), ids());
  assert.equal(new Set(ids()).size, ids().length);
});

test('en gammel backup kan ikke overskrive nyere ændringer eller slette nye bøger', () => {
  const { store, actions } = device(familyState);
  const backup = JSON.parse(JSON.stringify(store.getState()));
  const edited = visibleBooks(store.getState())[0];
  actions.editBook(edited.id, { ...edited, pages: edited.pages + 10 });
  const { book: added } = actions.addBook(BOOK);
  const victim = visibleBooks(store.getState()).find(book => book.id !== edited.id && book.id !== added.id);
  actions.trashBook(victim.id);
  const before = pages(store.getState());

  const result = actions.importData(backup);
  assert.equal(result.imported, 0);
  assert.equal(pages(store.getState()), before);
  assert.ok(store.getState().books.some(book => book.id === added.id));
  assert.ok(store.getState().books.find(book => book.id === victim.id).deletedAt, 'bogen bliver i papirkurven');
});

test('importen springer ugyldige poster over og tæller dem', () => {
  const { store, actions } = device();
  const good = { id: '22222222-2222-4222-8222-222222222222', ...BOOK, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', deletedAt: null };
  const candidate = {
    books: [good, { ...good, id: 'ikke-et-id' }, { ...good, id: '33333333-3333-4333-8333-333333333333', pages: -1 }, null, 'tekst'],
    shelf: [{ id: 'x' }, 42],
    profiles: { hugo: { avatar: '💩', updatedAt: '2026-12-01T10:00:00.000Z' }, __proto__: { avatar: '🐲', updatedAt: '2026-12-01T10:00:00.000Z' } },
    prize: 12,
    prizeUpdatedAt: 'i går'
  };
  const plan = actions.previewImport(candidate);
  assert.deepEqual([plan.books.total, plan.books.valid, plan.books.fresh.length], [5, 1, 1]);
  assert.deepEqual([plan.shelf.total, plan.shelf.valid, plan.shelf.fresh.length], [2, 0, 0]);
  assert.deepEqual(plan.profiles, []);
  assert.equal(plan.prize, null);
  assert.equal(actions.importData(candidate).imported, 1);
  assert.equal(pages(store.getState()), 96);
  for (const junk of [null, undefined, 42, 'tekst', [], { books: 'nej' }]) {
    assert.equal(actions.importData(junk).imported, 0);
  }
});

test('importen tæller poster med stempler, ingen rigtig klient skriver, som ulæselige — resten læses ind', () => {
  const { store, actions, outbox } = device();
  const good = { id: '22222222-2222-4222-8222-222222222222', ...BOOK, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', deletedAt: null };
  const odd = ['Wed, 01 Jan 2020 00:00:00 GMT', '9999-12-31T23:59:59.999Z', '2026-12-01T10:00:00Z'];
  const item = { id: '44444444-4444-4444-8444-444444444444', reader: 'hugo', status: 'reading', title: 'Momo', author: '', pages: 200, progress: 10, note: '', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', startedAt: null, finishedAt: null, deletedAt: null };
  const candidate = {
    books: [good, ...odd.map((stamp, index) => ({ ...good, id: `3333333${index}-3333-4333-8333-333333333333`, updatedAt: stamp })), { ...good, id: '55555555-5555-4555-8555-555555555555', deletedAt: '9999-01-01T00:00:00.000Z' }],
    shelf: [item, { ...item, id: '66666666-6666-4666-8666-666666666666', finishedAt: '9999-12-31T23:59:59.999Z' }],
    profiles: { hugo: { avatar: '👽', updatedAt: '9999-12-31T23:59:59.999Z' }, marie: { avatar: '🦊', updatedAt: '2026-12-01T10:00:00.000Z' } },
    prize: 'Spam',
    prizeUpdatedAt: 'Wed, 01 Jan 2020 00:00:00 GMT'
  };
  const plan = actions.previewImport(candidate);
  assert.deepEqual([plan.books.total, plan.books.valid, plan.books.fresh.length], [5, 1, 1]);
  assert.deepEqual([plan.shelf.total, plan.shelf.valid, plan.shelf.fresh.length], [2, 1, 1]);
  assert.deepEqual(plan.profiles.map(profile => profile.reader), ['marie']);
  assert.equal(plan.prize, null);
  const result = actions.importData(candidate);
  assert.equal(result.ok, true);
  assert.equal(result.imported, 3);
  assert.equal(pages(store.getState()), 96);
  for (const operation of outbox()) assert.deepEqual(validateNewOperation(operation), { ok: true });
});

test('en fil med flere versioner af samme bog importerer kun den nyeste', () => {
  const { store, actions, outbox } = device();
  const base = { id: '22222222-2222-4222-8222-222222222222', ...BOOK, createdAt: '2026-12-01T10:00:00.000Z', deletedAt: null };
  const result = actions.importData({ books: [{ ...base, pages: 90, updatedAt: '2026-12-01T10:00:00.000Z' }, { ...base, pages: 96, updatedAt: '2026-12-03T10:00:00.000Z' }, { ...base, pages: 93, updatedAt: '2026-12-02T10:00:00.000Z' }] });
  assert.equal(result.imported, 1);
  assert.equal(pages(store.getState()), 96);
  assert.equal(outbox().length, 1);
});

test('en præmie fra version 1 i en importfil overskriver ikke familiens præmie', () => {
  const { store, actions } = device();
  actions.setPrize('En tur i Legoland');
  assert.equal(actions.importData({ books: [], prize: 'Gammel præmie', prizeUpdatedAt: LEGACY_PRIZE_TIME }).imported, 0);
  assert.equal(store.getState().prize, 'En tur i Legoland');
});

/* ---------- størrelsesgrænsen ---------- */

const bytes = value => new TextEncoder().encode(JSON.stringify(value)).length;

test('operationFits måler bytes som UTF-8 JSON mod den fælles grænse', () => {
  const base = { operationId: 'x', padding: '' };
  const room = MAX_OPERATION_BYTES - bytes(base);
  assert.equal(operationFits({ ...base, padding: 'x'.repeat(room) }), true, 'præcis på grænsen');
  assert.equal(operationFits({ ...base, padding: 'x'.repeat(room + 1) }), false);
  // Et emoji fylder fire bytes, men kun to tegn.
  assert.equal(operationFits({ ...base, padding: '🚀'.repeat(Math.ceil(room / 4) + 1) }), false);
  const circular = {};
  circular.self = circular;
  assert.equal(operationFits(circular), false);
});

// En bog, som en ældre eller fremtidig enhed har gemt med et stort ukendt felt: gyldig, men for stor.
const hugeBook = (id = '44444444-4444-4444-8444-444444444444') => ({
  id, ...BOOK, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', deletedAt: null, ekstra: 'x'.repeat(MAX_OPERATION_BYTES)
});

test('en ændring, der er for stor til serveren, gemmes ikke', () => {
  const { store, actions, outbox } = device({ books: [hugeBook()] });
  assert.equal(store.getState().books.length, 1, 'bogen er gyldig og vises');
  const result = actions.editBook(hugeBook().id, { ...BOOK, pages: 120 });
  assert.deepEqual(result, { ok: false, error: 'Ændringen er for stor til at blive gemt.' });
  assert.equal(outbox().length, 0);
  assert.equal(store.getState().books[0].pages, BOOK.pages, 'intet er ændret');
});

test('en for stor post i en importfil tælles som ugyldig og blokerer ikke resten', () => {
  const { store, actions, outbox } = device();
  const good = { id: '22222222-2222-4222-8222-222222222222', ...BOOK, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', deletedAt: null };
  const bigItem = { id: '55555555-5555-4555-8555-555555555555', reader: 'hugo', status: 'wish', title: 'Stor', author: '', pages: 0, progress: 0, note: '',
    createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', startedAt: null, finishedAt: null, deletedAt: null, ekstra: 'x'.repeat(MAX_OPERATION_BYTES) };
  const candidate = { books: [good, hugeBook()], shelf: [bigItem] };
  const plan = actions.previewImport(candidate);
  assert.deepEqual([plan.books.total, plan.books.valid, plan.books.fresh.length], [2, 1, 1]);
  assert.deepEqual([plan.shelf.total, plan.shelf.valid, plan.shelf.fresh.length], [1, 0, 0]);
  const result = actions.importData(candidate);
  assert.equal(result.ok, true);
  assert.equal(result.imported, 1);
  assert.deepEqual(store.getState().books.map(book => book.id), [good.id]);
  assert.equal(outbox().length, 1);
  for (const operation of outbox()) assert.equal(operationFits(operation), true);
});
