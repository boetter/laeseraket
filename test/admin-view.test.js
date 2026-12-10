import test from 'node:test';
import assert from 'node:assert/strict';
import { importPlan } from '../src/ui/actions.js';
import { createBook, createShelfItem, sanitizeState, stableUuid } from '../src/state.js';
import { backupFileName, buildCsv, bookMeta, importCount, importSummary, looksLikeBackup, metaLine, rejectedTitle, shelfMeta, syncText, trashedBooks, trashedShelf, unwrapBackup, whenText } from '../src/ui/admin-text.js';
import { BACKUP_KEY, OUTBOX_KEY, STORAGE_KEY } from '../src/config.js';
import { loadLocal } from '../src/sync.js';
import { familyState } from '../fixtures/family.js';

const family = () => sanitizeState(structuredClone(familyState));
let seq = 0;
const book = (fields = {}, stamp = '2026-12-01T10:00:00.000Z') => ({
  ...createBook({ title: `Bog ${++seq}`, author: 'A', pages: 100, reader: 'hugo', emoji: '🤩', comment: '', date: '2026-12-01', ...fields }, stamp, stableUuid(`admin-${seq}`))
});

test('backupFileName bruger den lokale dato', () => {
  assert.equal(backupFileName(new Date(2026, 11, 9, 23, 59)), 'laeseraket-backup-2026-12-09.json');
  assert.equal(backupFileName(new Date(2027, 0, 3, 0, 1)), 'laeseraket-backup-2027-01-03.json');
});

test('buildCsv: BOM, overskrift, læserens navn og alt i anførselstegn', () => {
  const csv = buildCsv([book({ title: 'Ronja "Røverdatter"', author: 'Astrid', pages: 240, reader: 'marie', comment: 'Sjov, og lang', date: '2026-10-02' })]);
  assert.ok(csv.startsWith('﻿'));
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines[0], '"Titel","Forfatter","Sider","Læser","Dato","Reaktion","Kommentar"');
  assert.equal(lines[1], '"Ronja ""Røverdatter""","Astrid","240","Marie","2026-10-02","🤩","Sjov, og lang"');
  assert.equal(lines[2], '');
});

test('buildCsv: formler bliver aldrig udført i et regneark', () => {
  const csv = buildCsv([book({ title: '=HYPERLINK("x")', author: '+45', comment: '-1', date: '2026-11-01' }), book({ title: '@SUM(A1)', author: 'Ok', comment: 'a=b', date: '2026-11-02' })]);
  const lines = csv.slice(1).split('\r\n');
  assert.ok(lines[1].startsWith('"\'=HYPERLINK(""x"")","\'+45"'));
  assert.ok(lines[1].endsWith('"\'-1"'));
  assert.ok(lines[2].startsWith('"\'@SUM(A1)","Ok"'));
  assert.ok(lines[2].endsWith('"a=b"'), 'kun det første tegn tæller');
});

test('buildCsv springer slettede bøger over og sorterer efter dato', () => {
  const state = family();
  const csv = buildCsv(state.books);
  const rows = csv.trim().split('\r\n').slice(1);
  assert.equal(rows.length, state.books.filter(entry => !entry.deletedAt).length);
  const dates = rows.map(row => row.split('","')[4]);
  assert.deepEqual(dates, [...dates].sort());
  assert.equal(buildCsv([]), '﻿"Titel","Forfatter","Sider","Læser","Dato","Reaktion","Kommentar"\r\n');
});

test('looksLikeBackup kender en kopi fra Læseraketten', () => {
  assert.equal(looksLikeBackup({ books: [] }), true);
  assert.equal(looksLikeBackup({ shelf: [] }), true);
  assert.equal(looksLikeBackup(family()), true);
  for (const value of [null, 3, 'tekst', [], {}, { books: 'nej' }]) assert.equal(looksLikeBackup(value), false, JSON.stringify(value));
});

// Sådan som enheden selv gemte kopien lige før opdateringen (writeBackupOnce i src/sync.js).
function storedBackup(state, outbox) {
  const values = new Map([[STORAGE_KEY, JSON.stringify(state)]]);
  if (outbox) values.set(OUTBOX_KEY, JSON.stringify(outbox));
  const storage = { getItem: key => (values.has(key) ? values.get(key) : null), setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key) };
  loadLocal(storage);
  // Filen, som "Hent sikkerhedskopien" giver, er præcis den gemte tekst.
  return JSON.parse(values.get(BACKUP_KEY));
}

test('unwrapBackup: kopien fra før opdateringen kan læses ind — tilstanden plus det, der ventede i udbakken', () => {
  const state = family();
  const waiting = book({ title: 'Ventede i udbakken', pages: 55 }, '2026-12-05T10:00:00.000Z');
  const edited = { ...state.books[0], pages: state.books[0].pages + 10, updatedAt: '2026-12-06T10:00:00.000Z' };
  const outbox = [
    { operationId: stableUuid('bk-1'), type: 'upsert', createdAt: waiting.createdAt, book: waiting },
    { operationId: stableUuid('bk-2'), type: 'upsert', createdAt: edited.updatedAt, book: edited },
    { operationId: stableUuid('bk-3'), type: 'settings', createdAt: '2026-12-07T10:00:00.000Z', updatedAt: '2026-12-07T10:00:00.000Z', prize: 'Legoland' }
  ];
  const file = storedBackup(familyState, outbox);
  assert.deepEqual(Object.keys(file), ['savedAt', 'state', 'outbox']);
  assert.equal(looksLikeBackup(file), false, 'før udpakningen ligner den ikke en kopi');
  const candidate = unwrapBackup(file);
  assert.equal(looksLikeBackup(candidate), true);
  const plan = importPlan(sanitizeState({}), candidate);
  assert.equal(plan.books.total, state.books.length + 2);
  assert.equal(plan.books.valid, plan.books.total);
  assert.equal(plan.books.fresh.length, state.books.length + 1);
  assert.equal(plan.books.fresh.find(entry => entry.id === edited.id).pages, edited.pages, 'den nyeste version vinder');
  assert.deepEqual(plan.prize, { prize: 'Legoland', updatedAt: '2026-12-07T10:00:00.000Z' });
  // På familiens nuværende enhed (som har det hele) er der kun det, der ventede, tilbage.
  const current = sanitizeState({ ...familyState, books: [...familyState.books.filter(entry => entry.id !== edited.id), edited, waiting], prizeUpdatedAt: '2026-12-08T10:00:00.000Z' });
  assert.equal(importCount(importPlan(current, candidate)), 0);
  // En kopi uden udbakke er bare tilstanden.
  assert.equal(importPlan(sanitizeState({}), unwrapBackup(storedBackup(familyState))).books.fresh.length, state.books.length);
});

test('unwrapBackup: alt andet kommer uændret tilbage, og skrald i kopien vælter intet', () => {
  for (const value of [familyState, null, 42, 'tekst', [], { books: [] }, { state: '{}' }, { savedAt: 'x', state: 5 }]) assert.equal(unwrapBackup(value), value);
  for (const file of [{ savedAt: 'x', state: 'null', outbox: null }, { savedAt: 'x', state: '{ ødelagt', outbox: '[null, 5, {"type":"upsert"}]' }, { savedAt: 'x', state: '[]', outbox: 'ikke json' }]) {
    const candidate = unwrapBackup(file);
    assert.equal(looksLikeBackup(candidate), true);
    assert.equal(importCount(importPlan(sanitizeState({}), candidate)), 0);
  }
  const sneaky = unwrapBackup({ savedAt: 'x', state: '{"books":[],"profiles":{"__proto__":{"avatar":"🐲","updatedAt":"2026-12-01T10:00:00.000Z"},"nabo":{}}}', outbox: JSON.stringify([{ type: 'profile', reader: '__proto__', avatar: '🐲', updatedAt: '2026-12-01T10:00:00.000Z' }]) });
  assert.deepEqual(Object.keys(sneaky.profiles), []);
  assert.equal(Object.getPrototypeOf(sneaky.profiles), Object.prototype);
});

test('importSummary: en fil med nye og ulæselige bøger, hylde, figurer og præmie', () => {
  const state = sanitizeState({});
  const shelf = [1, 2].map(n => createShelfItem({ reader: 'hugo', status: 'wish', title: `Ønske ${n}` }, '2026-12-01T10:00:00.000Z', stableUuid(`admin-shelf-${n}`)));
  const candidate = {
    books: [book(), book(), book(), { title: 'Ødelagt' }],
    shelf,
    profiles: { hugo: { avatar: '🐲', updatedAt: '2026-12-02T10:00:00.000Z' } },
    prize: 'Sommerland', prizeUpdatedAt: '2026-12-03T10:00:00.000Z'
  };
  const plan = importPlan(state, candidate);
  assert.deepEqual(importSummary(plan), [
    'Filen indeholder 4 bøger. 3 af dem er nye eller nyere end dem, I har.',
    '1 af bøgerne kan ikke læses og springes over.',
    'Hyldebøger: 2, heraf 2 nye.',
    'Figurer: 1 nye.',
    'Præmien i filen er nyere og overtager den nuværende.'
  ]);
  assert.equal(importCount(plan), 7);
});

test('importSummary: intet nyt, når filen er familiens egen tilstand', () => {
  const state = family();
  const plan = importPlan(state, structuredClone(state));
  assert.equal(importCount(plan), 0);
  const lines = importSummary(plan);
  assert.equal(lines[0], `Filen indeholder ${state.books.length} bøger.`);
  assert.equal(lines.at(-1), 'Alt i filen findes allerede her. Der er intet at læse ind.');
});

test('importSummary: en gammel fil uden hylde og figurer', () => {
  const state = sanitizeState({});
  const old = { books: structuredClone(family().books), prize: '' };
  const plan = importPlan(state, old);
  const lines = importSummary(plan);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^Filen indeholder \d+ bøger\. \d+ af dem er nye eller nyere end dem, I har\.$/);
  assert.equal(importCount(plan), plan.books.fresh.length);
});

test('importSummary: en fil helt uden bøger', () => {
  const plan = importPlan(sanitizeState({}), { books: [] });
  assert.deepEqual(importSummary(plan), ['Filen indeholder ingen læste bøger.', 'Alt i filen findes allerede her. Der er intet at læse ind.']);
});

test('syncText: alle faser i ord', () => {
  const at = new Date(2026, 11, 9, 17, 29);
  assert.equal(syncText({ phase: 'online', pending: 0, lastSync: at }), 'Sidst synkroniseret kl. 17.29');
  assert.equal(syncText({ phase: 'syncing', pending: 2, lastSync: at }), 'Synkroniserer…');
  assert.equal(syncText({ phase: 'offline', pending: 3, lastSync: null }), 'Offline lige nu — 3 ændringer venter og sendes, når der er net');
  assert.equal(syncText({ phase: 'offline', pending: 1, lastSync: null }), 'Offline lige nu — 1 ændring venter og sendes, når der er net');
  assert.equal(syncText({ phase: 'offline', pending: 0, lastSync: null }), 'Offline lige nu — alt er gemt på denne enhed');
  assert.equal(syncText({ phase: 'idle', pending: 0, lastSync: null }), 'Venter på første synkronisering…');
});

test('rejectedTitle og whenText beskriver afviste ændringer', () => {
  assert.equal(rejectedTitle({ type: 'upsert', book: { title: 'Dune' } }), 'Bogen “Dune”');
  assert.equal(rejectedTitle({ type: 'shelf', item: { title: 'Eragon' } }), 'Hyldebogen “Eragon”');
  assert.equal(rejectedTitle({ type: 'profile', reader: 'alfred' }), 'Figur for Alfred');
  assert.equal(rejectedTitle({ type: 'settings' }), 'Præmien');
  assert.equal(rejectedTitle(null), 'En ændring');
  assert.match(whenText(new Date(2026, 11, 3, 17, 29).toISOString()), /^3\. dec\.? kl\. 17\.29$/);
  assert.equal(whenText('ikke en dato'), '');
});

test('papirkurven: nyeste sletning først og forståelige linjer', () => {
  const older = { ...book({ reader: 'jacob', pages: 212 }), deletedAt: '2026-12-01T10:00:00.000Z' };
  const newer = { ...book(), deletedAt: '2026-12-05T10:00:00.000Z' };
  const alive = book();
  assert.deepEqual(trashedBooks([older, alive, newer]).map(entry => entry.id), [newer.id, older.id]);
  assert.match(bookMeta(older), /^Jacob · 212 sider · slettet 1\. dec\.?$/);
  const item = { ...createShelfItem({ reader: 'marie', status: 'wish', title: 'X', pages: 300 }, '2026-12-01T10:00:00.000Z', stableUuid('admin-x')), deletedAt: '2026-12-02T10:00:00.000Z' };
  assert.deepEqual(trashedShelf([item, { ...item, id: 'y', deletedAt: null }]).map(entry => entry.id), [item.id]);
  assert.deepEqual(trashedShelf(undefined), []);
  assert.match(shelfMeta(item), /^Marie · vil læse · 300 sider · slettet 2\. dec\.?$/);
});

test('metaLine tæller bøger, hyldebøger og ventende ændringer', () => {
  assert.equal(metaLine({ books: 28, shelf: 12, pending: 0 }), '28 bøger · 12 hyldebøger · ingen ændringer venter på at blive sendt');
  assert.equal(metaLine({ books: 1, shelf: 1, pending: 1 }), '1 bog · 1 hyldebog · 1 ændring venter på at blive sendt');
});
