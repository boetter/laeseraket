// Når en ændring ikke kan gemmes, får familien en besked, de kan forstå — og intet gemmes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { OUTBOX_KEY, STORAGE_KEY } from '../src/config.js';
import { sanitizeState } from '../src/state.js';
import { createStore } from '../src/store.js';
import { createActions } from '../src/ui/actions.js';

function device(state) {
  const values = new Map([[STORAGE_KEY, JSON.stringify(state)]]);
  const storage = { getItem: key => (values.has(key) ? values.get(key) : null), setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key) };
  const store = createStore({ storage, fetch: async () => { throw new TypeError('Failed to fetch'); }, events: null });
  return { store, actions: createActions(store), outbox: () => JSON.parse(values.get(OUTBOX_KEY) ?? '[]') };
}

const STUCK = /forkert dato/;
const BOOK = { title: 'Gummi-Tarzan', author: '', pages: 96, reader: 'alfred', emoji: '😂', comment: '', date: '2026-12-01' };

test('en bog, hvis egen oprettelsesdato de nye regler ikke tager imod, giver den venlige besked', () => {
  // Gemt af en ældre klient uden millisekunder, i år 9999 eller som tekst: den kan ikke rettes,
  // slettes eller hentes tilbage — og familien får at vide hvorfor, uden tekniske ord.
  const stamps = ['2026-08-01T10:00:00Z', '9999-12-31T23:59:59.999Z', 'Wed, 01 Jan 2020 00:00:00 GMT'];
  const books = stamps.map((stamp, index) => ({ id: `5555555${index}-5555-4555-8555-555555555555`, ...BOOK, createdAt: stamp, updatedAt: stamp, deletedAt: null }));
  const gone = { id: '66666666-6666-4666-8666-666666666666', ...BOOK, createdAt: '2026-08-01T10:00:00Z', updatedAt: '2026-08-01T10:00:00Z', deletedAt: '2026-08-02T10:00:00.000Z' };
  const { store, actions, outbox } = device({ ...sanitizeState({}), books: [...books, gone] });
  const before = structuredClone(store.getState());
  const results = [
    ...books.flatMap(book => [actions.editBook(book.id, { comment: 'Ny' }), actions.trashBook(book.id)]),
    actions.restoreBook(gone.id)
  ];
  for (const result of results) {
    assert.equal(result.ok, false);
    assert.match(result.error, STUCK);
    assert.doesNotMatch(result.error, /Versionsdato/);
  }
  assert.deepEqual(store.getState().books, before.books, 'intet er ændret');
  assert.deepEqual(outbox(), [], 'intet venter på at blive sendt');
});

test('en hyldebog med en oprettelsesdato, reglerne ikke tager imod, giver også den venlige besked', () => {
  // Hyldebøger skal altid have den præcise form; her er det året, der er for langt ude.
  const item = { id: '77777777-7777-4777-8777-777777777777', reader: 'hugo', status: 'reading', title: 'Momo', author: '', pages: 200, progress: 10, note: '', createdAt: '2150-01-01T00:00:00.000Z', updatedAt: '2026-08-01T10:00:00.000Z', startedAt: null, finishedAt: null, deletedAt: null };
  const { actions, outbox } = device({ ...sanitizeState({}), shelf: [item] });
  for (const result of [actions.updateShelfItem(item.id, { progress: 20 }), actions.removeShelfItem(item.id)]) {
    assert.equal(result.ok, false);
    assert.match(result.error, STUCK);
  }
  assert.deepEqual(outbox(), []);
});

test('en ugyldig ny værdi er stadig en almindelig fejl — det er kun den gemte dato, der giver den venlige besked', () => {
  const book = { id: '88888888-8888-4888-8888-888888888888', ...BOOK, createdAt: '2026-08-01T10:00:00Z', updatedAt: '2026-08-01T10:00:00Z', deletedAt: null };
  const { actions } = device({ ...sanitizeState({}), books: [book] });
  for (const pages of [0, 20_000]) {
    assert.deepEqual(actions.editBook(book.id, { pages }), { ok: false, error: 'Sidetal skal være et heltal mellem 1 og 10.000' });
  }
});

test('en bog, der er slettet på en anden enhed, mens formularen stod åben: intet gemmes, og det siges', () => {
  const book = { id: '99999999-9999-4999-8999-999999999999', ...BOOK, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-02T10:00:00.000Z', deletedAt: '2026-12-02T10:00:00.000Z' };
  const { store, actions, outbox } = device({ ...sanitizeState({}), books: [book] });
  const result = actions.editBook(book.id, { pages: 120 });
  assert.deepEqual(result, { ok: false, error: 'Bogen er slettet på en anden enhed. Den ligger i papirkurven under Data.' });
  assert.deepEqual(store.getState().books, [book]);
  assert.deepEqual(outbox(), []);
  // Hentes den tilbage fra papirkurven, kan den rettes som altid.
  assert.equal(actions.restoreBook(book.id).ok, true);
  assert.equal(actions.editBook(book.id, { pages: 120 }).ok, true);
});
