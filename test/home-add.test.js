import test from 'node:test';
import assert from 'node:assert/strict';
import { readerStats } from '../src/derive.js';
import { createBook, createShelfItem, finishShelfItem, sanitizeState, stableUuid } from '../src/state.js';
import {
  addedText, changedFields, dateProblem, followToday, hasSameTitle, keepsLink, matchShelfTitle, missingField, shelfCandidates, shelfSuggestions
} from '../src/ui/home-logic.js';

// "Ny bog læst?" og bog-redigeringen: de rene regler bag formularerne.

const T0 = '2026-12-01T10:00:00.000Z';
const T1 = '2026-12-09T18:00:00.000Z';
const DAY = '2026-12-09';
let seq = 0;
const item = (fields = {}) => createShelfItem({ reader: 'hugo', status: 'wish', title: `Hylde ${++seq}`, ...fields }, fields.createdAt || T0, stableUuid(`add-hylde-${seq}`));
const book = (fields = {}) => createBook({ title: `Bog ${++seq}`, author: '', pages: 100, reader: 'hugo', emoji: '🤩', comment: '', date: '2026-12-01', ...fields }, T0, stableUuid(`add-bog-${seq}`));
const stateOf = (books, shelf) => sanitizeState({ books, shelf, profiles: {} });

test('en titel kobles til alle læserens hyldebøger, også den syvende, der ikke vises som forslag', () => {
  const shelf = Array.from({ length: 8 }, (_, index) => item({ title: `Ønske ${index + 1}`, createdAt: `2026-11-0${index + 1}T10:00:00.000Z` }));
  const stats = readerStats(stateOf([], shelf), 'hugo');
  assert.equal(shelfSuggestions(stats).length, 6);
  assert.equal(shelfCandidates(stats).length, 8);
  assert.equal(matchShelfTitle(shelfCandidates(stats), 'ønske 8')?.id, shelf[7].id);
  assert.equal(matchShelfTitle(shelfSuggestions(stats), 'ønske 8'), null);
  assert.deepEqual(shelfCandidates(null), []);
});

test('keepsLink: koblingen holder, når hyldebogen er sendt afsted et andet sted, men ikke når den er fjernet', () => {
  const reading = item({ status: 'reading', title: 'Ronja Røverdatter', pages: 240 });
  assert.equal(keepsLink(stateOf([], [reading]), reading.id, 'hugo'), true);
  // Sendt afsted på en anden enhed: både bogen og den afsluttede hyldebog er nået frem.
  const finished = finishShelfItem(reading, { pages: 240, date: DAY, emoji: '🤩' }, T1);
  assert.equal(keepsLink(stateOf([finished.book], [finished.item]), reading.id, 'hugo'), true);
  // Kun bogen er nået frem endnu.
  assert.equal(keepsLink(stateOf([finished.book], [reading]), reading.id, 'hugo'), true);
  // Fjernet fra hylden (ikke læst): intet at koble til.
  assert.equal(keepsLink(stateOf([], [{ ...reading, deletedAt: T1, updatedAt: T1 }]), reading.id, 'hugo'), false);
  // Den læste bog ligger i papirkurven, og hyldebogen er afsluttet: ingen kobling.
  assert.equal(keepsLink(stateOf([{ ...finished.book, deletedAt: T1 }], [finished.item]), reading.id, 'hugo'), false);
  assert.equal(keepsLink(stateOf([], [reading]), reading.id, 'marie'), false);
  assert.equal(keepsLink(stateOf([], [reading]), '', 'hugo'), false);
});

test('missingField: det første, der mangler, med børnevenlige ord', () => {
  const full = { reader: 'hugo', title: 'Momo', pages: '240', date: DAY };
  assert.equal(missingField(full, DAY), null);
  assert.deepEqual(missingField({ ...full, reader: '', title: '' }, DAY), { field: 'reader', message: 'Vælg først, hvem der har læst bogen.' });
  assert.deepEqual(missingField({ ...full, title: '   ' }, DAY), { field: 'title', message: 'Skriv bogens titel.' });
  for (const pages of ['', '0', '-5', '12.5', '10001', '99999', 'abc']) {
    assert.deepEqual(missingField({ ...full, pages }, DAY), { field: 'pages', message: 'Sidetallet skal være et helt tal fra 1 til 10.000.' }, pages);
  }
  assert.equal(missingField({ ...full, pages: '10000' }, DAY), null);
  assert.equal(missingField({ ...full, pages: ' 1 ' }, DAY), null);
  assert.deepEqual(missingField({ ...full, date: '2026-12-10' }, DAY), { field: 'date', message: 'Datoen kan ikke ligge ude i fremtiden.' });
  assert.equal(missingField({ ...full, date: '' }, DAY).field, 'date');
});

test('dateProblem: i dag og tidligere er fint — også før læseåret; fremtiden afvises', () => {
  assert.equal(dateProblem(DAY, DAY), '');
  assert.equal(dateProblem('2025-05-01', DAY), '');
  assert.equal(dateProblem('2026-12-10', DAY), 'Datoen kan ikke ligge ude i fremtiden.');
  assert.equal(dateProblem('2027-12-01', DAY), 'Datoen kan ikke ligge ude i fremtiden.');
  assert.ok(dateProblem('', DAY));
  assert.ok(dateProblem('9.12.2026', DAY));
});

test('followToday: datofeltet følger dagen, indtil nogen selv har valgt en dato', () => {
  // Siden blev hentet i går aftes, og ingen har rørt feltet.
  assert.deepEqual(followToday({ value: '2026-12-08', defaultValue: '2026-12-08' }, DAY), { value: DAY, defaultValue: DAY, max: DAY });
  // Barnet har selv valgt en dato: den bliver, men grænsen og standarden følger dagen.
  assert.deepEqual(followToday({ value: '2026-12-01', defaultValue: '2026-12-08' }, DAY), { value: '2026-12-01', defaultValue: DAY, max: DAY });
  // Et tømt felt får dagen igen.
  assert.deepEqual(followToday({ value: '', defaultValue: '2026-12-08' }, DAY), { value: DAY, defaultValue: DAY, max: DAY });
});

test('hasSameTitle: samme læser, samme titel (store/små bogstaver og mellemrum er ligegyldige)', () => {
  const gurli = book({ title: 'Gurli Gris', reader: 'alfred' });
  const books = [gurli, book({ title: 'Momo', reader: 'hugo' })];
  assert.equal(hasSameTitle(books, { id: '', reader: 'alfred', title: '  gurli   GRIS ' }), true);
  assert.equal(hasSameTitle(books, { id: '', reader: 'hugo', title: 'Gurli Gris' }), false);
  assert.equal(hasSameTitle(books, { id: gurli.id, reader: 'alfred', title: 'Gurli Gris' }), false, 'bogen selv tæller ikke');
  assert.equal(hasSameTitle([{ ...gurli, deletedAt: T1 }], { id: '', reader: 'alfred', title: 'Gurli Gris' }), false, 'papirkurven tæller ikke');
});

test('addedText: beskeden siger det, når læseren allerede har en bog med samme titel', () => {
  const ronja = { title: 'Ronja Røverdatter', reader: 'hugo' };
  assert.equal(addedText(ronja), '“Ronja Røverdatter” er tilføjet.');
  assert.equal(addedText(ronja, { again: true }), '“Ronja Røverdatter” er tilføjet. Hugo har allerede en bog med den titel.');
});

test('changedFields: kun det, der er rettet i forhold til det, formularen blev fyldt med', () => {
  const initial = { title: 'Momo', author: 'Michael Ende', pages: 240, date: '2026-12-01', comment: 'Vildt god!', reader: 'hugo', emoji: '🤩' };
  const form = { title: 'Momo', author: 'Michael Ende', pages: '240', date: '2026-12-01', comment: 'Vildt god!', reader: 'hugo', emoji: '🤩' };
  assert.deepEqual(changedFields(initial, form), {});
  assert.deepEqual(changedFields(initial, { ...form, emoji: '😂' }), { emoji: '😂' });
  assert.deepEqual(changedFields(initial, { ...form, pages: '250', comment: 'NY' }), { pages: '250', comment: 'NY' });
  assert.deepEqual(changedFields(initial, { ...form, pages: ' 240 ' }), {});
  // Felter, formularen ikke kender, sendes aldrig med.
  assert.deepEqual(changedFields(initial, { ...form, deletedAt: 'x' }), {});
});
