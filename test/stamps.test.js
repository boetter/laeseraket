import test from 'node:test';
import assert from 'node:assert/strict';
import { OUTBOX_KEY, STAMP_LIMIT, STORAGE_KEY } from '../src/config.js';
import { legacyUuid, migrateLegacyBook } from '../src/legacy.js';
import { healOperations } from '../src/sync.js';
import { createShelfItem, realStamp, sanitizeState, stableUuid, validateNewOperation, validateOperation } from '../src/state.js';
import { createStore } from '../src/store.js';
import { createActions, importOperations, importPlan, stampAfter } from '../src/ui/actions.js';
import * as frozen from '../fixtures/v2-app/src/state.js';
import { migrateLegacyBook as frozenMigrateLegacyBook, migrateLegacyState as frozenMigrateLegacyState } from '../fixtures/v2-app/src/legacy.js';
import { familyOperations, familyState } from '../fixtures/family.js';

// Reglen for nye stempler: præcis Date#toISOString med firecifret år og før STAMP_LIMIT.
// Testene her viser, at alt hvad rigtige klienter skriver, går igennem — den gamle app,
// v1-migreringen og den nye app — mens stempler, ingen klient skriver, bliver afvist.

const BAD = ['Wed, 01 Jan 2020 00:00:00 GMT', 'december 3, 2026', '9999-12-31T23:59:59.999Z', '+010000-01-01T00:00:00.000Z',
  '2026-12-01T10:00:00Z', '2026-12-01T10:00:00.000+01:00', '2026-02-30T10:00:00.000Z', STAMP_LIMIT, '2100-06-01T00:00:00.000Z', '', 'ugyldig', 12, null];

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

function fakeStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: key => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
    json: key => JSON.parse(values.get(key) ?? 'null')
  };
}

const offline = async () => { throw new TypeError('Failed to fetch'); };
const passes = operation => assert.deepEqual(validateNewOperation(operation), { ok: true }, JSON.stringify(operation));

const book = {
  id: '123e4567-e89b-42d3-a456-426614174000', title: 'Bog', author: '', pages: 10, reader: 'hugo', emoji: '😂', comment: '', date: '2026-08-10',
  createdAt: '2026-08-10T10:00:00.000Z', updatedAt: '2026-08-10T10:00:00.000Z', deletedAt: null
};
const upsert = { operationId: '123e4567-e89b-42d3-a456-426614174010', type: 'upsert', createdAt: '2026-08-10T10:00:00.000Z', book };
const item = createShelfItem({ reader: 'hugo', status: 'reading', title: 'Momo', pages: 200 }, '2026-12-01T10:00:00.000Z', stableUuid('hylde'));
const shelf = { operationId: stableUuid('op-hylde'), type: 'shelf', createdAt: item.updatedAt, item };
const profile = { operationId: stableUuid('op-figur'), type: 'profile', createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', reader: 'hugo', avatar: '🦊' };
const settings = { operationId: stableUuid('op-præmie'), type: 'settings', createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', prize: 'Biffen' };

test('realStamp: kun den form, Date#toISOString giver, og før grænsen', () => {
  for (const value of ['2026-12-09T10:00:00.000Z', '1970-01-01T00:00:00.000Z', '2099-12-31T23:59:59.999Z', new Date().toISOString()]) assert.equal(realStamp(value), true, value);
  for (const value of BAD) assert.equal(realStamp(value), false, String(value));
});

test('validateNewOperation afviser et urigtigt stempel i hvert eneste felt — validateOperation er uændret', () => {
  // null er kun tilladt, hvor feltet må være tomt (deletedAt, startedAt, finishedAt).
  const cases = [];
  for (const bad of BAD) {
    const optional = bad === null;
    cases.push([{ ...upsert, createdAt: bad }, false], [{ ...shelf, createdAt: bad }, false]);
    cases.push([{ ...profile, updatedAt: bad }, false], [{ ...settings, updatedAt: bad }, false]);
    for (const key of ['createdAt', 'updatedAt']) cases.push([{ ...upsert, book: { ...book, [key]: bad } }, false], [{ ...shelf, item: { ...item, [key]: bad } }, false]);
    cases.push([{ ...upsert, book: { ...book, deletedAt: bad } }, optional]);
    for (const key of ['startedAt', 'finishedAt', 'deletedAt']) cases.push([{ ...shelf, item: { ...item, [key]: bad } }, optional]);
  }
  let looseButNew = 0;
  for (const [operation, ok] of cases) {
    const result = validateNewOperation(operation);
    assert.equal(result.ok, ok, JSON.stringify(operation));
    if (!ok) assert.equal(typeof result.error, 'string');
    if (!ok && validateOperation(operation).ok) looseButNew++;
  }
  assert.ok(looseButNew > 40, 'de løse regler for det gemte tager stadig imod de gamle former');
  for (const operation of [upsert, shelf, profile, settings]) passes(operation);
});

test('stampAfter slår altid det, den bygger på, når det er et rigtigt stempel — og holder sig under grænsen', () => {
  const random = mulberry32(7);
  const limit = Date.parse(STAMP_LIMIT);
  const bases = ['2099-12-31T23:59:59.998Z', '2099-12-31T23:59:00.000Z', '2031-01-01T00:00:00.000Z', '1970-01-01T00:00:00.000Z'];
  for (let i = 0; i < 2000; i++) bases.push(new Date(Math.floor(random() * (limit - 1))).toISOString());
  for (const base of bases) {
    const stamp = stampAfter(base, '2026-01-01T00:00:00.000Z');
    assert.ok(stamp > base, `${stamp} > ${base}`);
    assert.equal(realStamp(stamp), true, stamp);
  }
});

test('stampAfter på et stempel, som ingen rigtig klient skriver, kaster aldrig', () => {
  for (const base of BAD.filter(Boolean)) assert.equal(typeof stampAfter(String(base)), 'string');
});

/* ---------- alle rigtige klienter går igennem ---------- */

test('den gamle app (fixtures/v2-app): tilføj, ret, slet, gendan og præmie', () => {
  const operation = entry => ({ operationId: frozen.uuid(), type: 'upsert', createdAt: frozen.now(), book: entry });
  const fields = { title: '  Ronja Røverdatter ', author: 'Astrid Lindgren', pages: '240', reader: 'hugo', emoji: '🤩', comment: '', date: '2026-12-01' };
  const added = frozen.createBook(fields);
  passes(operation(added));
  const edited = { ...frozen.createBook({ ...fields, pages: '250' }, added.createdAt, added.id), createdAt: added.createdAt, updatedAt: frozen.now(), deletedAt: added.deletedAt ?? null };
  passes(operation(edited));
  const deleted = { ...edited, deletedAt: frozen.now(), updatedAt: frozen.now() };
  passes(operation(deleted));
  passes(operation({ ...deleted, deletedAt: null, updatedAt: frozen.now() }));
  passes({ operationId: frozen.uuid(), type: 'settings', createdAt: frozen.now(), updatedAt: frozen.now(), prize: 'Legoland' });
  // Den gamle app retter også bøger, der kom fra v1, og beholder deres createdAt.
  const legacy = frozenMigrateLegacyBook({ id: 1_756_000_000_000, t: 'Mumitroldene', p: 180, r: 'marie', d: '2026-08-24' });
  passes(operation({ ...frozen.createBook({ ...legacy, pages: '190' }, legacy.createdAt, legacy.id), createdAt: legacy.createdAt, updatedAt: frozen.now(), deletedAt: null }));
});

test('v1-migreringen (gammel og ny) med realistiske v1-id’er (Date.now() fra dengang)', () => {
  const random = mulberry32(42);
  const from = Date.parse('2020-01-01T00:00:00.000Z');
  const to = Date.parse('2030-01-01T00:00:00.000Z');
  const legacyBooks = Array.from({ length: 500 }, (_, n) => ({ id: Math.floor(from + random() * (to - from)), t: `Bog ${n}`, a: 'A', p: 100 + n, r: 'jacob', e: '😂', c: '', d: '2026-09-01' }));
  for (const migrate of [migrateLegacyBook, frozenMigrateLegacyBook]) {
    for (const entry of legacyBooks) {
      const migrated = migrate(entry);
      // Sådan lægger både den gamle og den nye app v1-bøger i udbakken.
      passes({ operationId: frozen.uuid(), type: 'upsert', createdAt: frozen.now(), book: migrated });
      assert.equal(migrated.id, legacyUuid(entry.id));
    }
  }
  // … og sådan heler den nye app dem op igen, fx efter en tømt server.
  const migratedState = sanitizeState(frozenMigrateLegacyState({ books: legacyBooks, prize: 'Is' }));
  const heals = healOperations(migratedState, sanitizeState({}), new Set());
  assert.equal(heals.length, legacyBooks.length);
  for (const operation of heals) passes(operation);
});

test('familiens egne data og deres heling går igennem', () => {
  for (const operation of familyOperations) passes(operation);
  for (const operation of healOperations(sanitizeState(familyState), sanitizeState({}), new Set())) passes(operation);
  for (const operation of importOperations(importPlan(sanitizeState({}), familyState))) passes(operation);
});

test('alt hvad den nye apps handlinger skriver, går igennem', () => {
  const storage = fakeStorage({ [STORAGE_KEY]: JSON.stringify(familyState) });
  const store = createStore({ storage, fetch: offline, events: null });
  const actions = createActions(store);
  const fields = { title: 'Gummi-Tarzan', author: '', pages: 96, reader: 'alfred', emoji: '😂', comment: '', date: '2026-12-01' };
  const { book: added } = actions.addBook(fields);
  const steps = [
    () => actions.editBook(added.id, { pages: 100, comment: 'Sjov' }),
    () => actions.trashBook(added.id),
    () => actions.restoreBook(added.id),
    () => actions.setPrize('Biffen'),
    () => actions.setAvatar('hugo', '🐲')
  ];
  const { item: reading } = actions.addShelfItem({ reader: 'hugo', status: 'reading', title: 'Hobbitten', pages: 310 });
  const { item: wish } = actions.addShelfItem({ reader: 'marie', status: 'wish', title: 'Momo' });
  steps.push(
    () => actions.updateShelfItem(reading.id, { progress: 120 }),
    () => actions.updateShelfItem(wish.id, { status: 'reading' }),
    () => actions.removeShelfItem(wish.id),
    () => actions.restoreShelfItem(wish.id),
    () => actions.finishFromShelf(reading.id, { pages: 310, date: '2026-12-08', emoji: '🤩' }),
    () => actions.reopenShelfItem(reading.id, { pages: 310, progress: 120 }),
    () => actions.addBook({ ...fields, title: 'Hobbitten', reader: 'hugo', pages: 310 }, { shelfItemId: reading.id })
  );
  for (const step of steps) assert.equal(step().ok, true);
  const outbox = storage.json(OUTBOX_KEY);
  assert.ok(outbox.length >= 15);
  for (const operation of outbox) passes(operation);
});
