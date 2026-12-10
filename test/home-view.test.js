import test from 'node:test';
import assert from 'node:assert/strict';
import { GOAL, READERS } from '../src/config.js';
import { familyStats, pace, readerStats } from '../src/derive.js';
import { fmt } from '../src/ui/dom.js';
import { createBook, createShelfItem, sanitizeState, stableUuid } from '../src/state.js';
import {
  CHEERS, PAGE_SIZE, canSubmit, chipFill, entryLabel, filterBooks, heroChips, heroSub, journeyMarks, launchPlan,
  logCount, logRows, matchShelfTitle, nextRankText, percentText, personLabel, personSignature, remainingPages, shareOf, shelfSuggestions
} from '../src/ui/home-logic.js';
import { familyState } from '../fixtures/family.js';

const T0 = '2026-12-09T10:00:00.000Z';
const family = () => sanitizeState(structuredClone(familyState));
let seq = 0;
const book = (fields = {}) => createBook({
  title: `Bog ${++seq}`, author: '', pages: 100, reader: 'hugo', emoji: '🤩', comment: '', date: '2026-12-01', ...fields
}, fields.createdAt || T0, stableUuid(`hjem-bog-${seq}`));
const item = (reader, status, fields = {}) => createShelfItem({ reader, status, title: `Hylde ${++seq}`, ...fields }, T0, stableUuid(`hjem-hylde-${seq}`));

test('tæller-linjen: dansk tusindtal og højst én decimal', () => {
  assert.equal(heroSub(9673), '9.673 af 20.000 sider · 48,3 % af målet');
  assert.equal(heroSub(0), '0 af 20.000 sider · 0 % af målet');
  assert.equal(heroSub(10000), '10.000 af 20.000 sider · 50 % af målet');
  assert.equal(percentText(20000), '100');
});

test('mærkaterne: foran/efter planen, dag, tempo og bøger på vej', () => {
  const date = new Date('2026-12-09T12:00:00');
  const reading = { readingCount: 4, pagesInProgress: 421 };
  const ahead = heroChips(9673, reading, date);
  const plan = pace(9673, date);
  assert.deepEqual(ahead.map(chip => chip.text), [`${fmt(plan.diff)} sider foran planen`, 'Dag 131 af 365', `≈ ${plan.daily} sider om dagen herfra`, '📖 421 sider på vej i 4 bøger']);
  assert.equal(ahead[0].variant, 'good');
  assert.equal(ahead[3].action, 'shelf');
  assert.equal(ahead[3].variant, 'warn');

  const behind = heroChips(1000, { readingCount: 1, pagesInProgress: 10 }, date);
  assert.equal(behind[0].text, `${fmt(-pace(1000, date).diff)} sider efter planen`);
  assert.equal(behind[0].variant, 'warn');
  assert.equal(behind[3].text, '📖 10 sider på vej i 1 bog');

  const done = heroChips(GOAL, { readingCount: 0, pagesInProgress: 0 }, date);
  assert.equal(done.length, 3);
  assert.deepEqual(done[2], { text: 'Målet er nået 🎉', variant: 'good' });
});

test('resten af vejen og milepælene på rejsen', () => {
  assert.equal(remainingPages(9673), '10.327 sider');
  assert.equal(remainingPages(GOAL), null);
  assert.equal(remainingPages(GOAL + 5), null);
  assert.deepEqual(journeyMarks(10000), [
    { share: .25, label: '5.000', sub: '25 %', reached: true },
    { share: .5, label: '10.000', sub: '50 %', reached: true },
    { share: .75, label: '15.000', sub: '75 %', reached: false }
  ]);
  assert.equal(shareOf(9673), 9673 / GOAL);
  assert.equal(shareOf(GOAL * 2), 1);
});

test('personkortet: etiket, næste rang og signatur', () => {
  const state = family();
  const marie = readerStats(state, 'marie');
  assert.equal(personLabel(marie), `Maries boghylde: ${marie.pages.toLocaleString('da-DK')} sider, ${marie.bookCount} bøger`);
  assert.deepEqual(nextRankText(marie), { bold: `${marie.nextRank.remaining} sider`, rest: ` til ${marie.nextRank.title}` });
  assert.deepEqual(nextRankText({ nextRank: null }), { bold: '', rest: 'Højeste rang nået!' });
  assert.deepEqual(nextRankText({ nextRank: { remaining: 1, title: 'Rumhelt' } }), { bold: '1 side', rest: ' til Rumhelt' });
  const one = readerStats(sanitizeState({ books: [book({ reader: 'alfred' })] }), 'alfred');
  assert.match(personLabel(one), /1 bog$/);
  // Samme data = samme signatur; en ny bog = en anden.
  assert.equal(personSignature(marie), personSignature(readerStats(family(), 'marie')));
  const more = sanitizeState({ ...state, books: [...state.books, book({ reader: 'marie' })] });
  assert.notEqual(personSignature(marie), personSignature(readerStats(more, 'marie')));
});

test('forslag fra hylden: læser nu først, så ønsker, højst seks', () => {
  const shelf = [item('hugo', 'wish'), item('hugo', 'reading'), ...Array.from({ length: 6 }, () => item('hugo', 'wish')), item('marie', 'reading')];
  const stats = readerStats(sanitizeState({ books: [], shelf }), 'hugo');
  const list = shelfSuggestions(stats);
  assert.equal(list.length, 6);
  assert.equal(list[0].status, 'reading');
  assert.ok(list.every(entry => entry.reader === 'hugo'));
  assert.deepEqual(shelfSuggestions(null), []);
});

test('en titel kobles til hyldebogen uanset store bogstaver og mellemrum', () => {
  const items = [{ id: 'a', title: 'Vildheks: Ildprøven' }, { id: 'b', title: 'Æblet' }];
  assert.equal(matchShelfTitle(items, '  vildheks: ILDPRØVEN ').id, 'a');
  assert.equal(matchShelfTitle(items, 'æBLET').id, 'b');
  assert.equal(matchShelfTitle(items, 'Vildheks'), null);
  assert.equal(matchShelfTitle(items, '   '), null);
});

test('et tryk på en hyldebog overskriver aldrig barnets eget sidetal', () => {
  const shelfBook = { title: 'Eragon', author: 'Christopher Paolini', pages: 592 };
  assert.deepEqual(chipFill(shelfBook, { pages: '' }, false), { title: 'Eragon', author: 'Christopher Paolini', pages: '592' });
  assert.deepEqual(chipFill(shelfBook, { pages: '300' }, false), { title: 'Eragon', author: 'Christopher Paolini' });
  assert.deepEqual(chipFill(shelfBook, { pages: '160' }, true), { title: 'Eragon', author: 'Christopher Paolini', pages: '592' });
  assert.deepEqual(chipFill({ title: 'Ukendt', pages: 0 }, { pages: '' }, false), { title: 'Ukendt', author: '' });
});

test('formularen kan først sendes med læser, titel og sider', () => {
  assert.equal(canSubmit({ reader: 'hugo', title: 'X', pages: '12' }), true);
  assert.equal(canSubmit({ reader: '', title: 'X', pages: '12' }), false);
  assert.equal(canSubmit({ reader: 'hugo', title: '  ', pages: '12' }), false);
  assert.equal(canSubmit({ reader: 'hugo', title: 'X', pages: '0' }), false);
  assert.equal(canSubmit({ reader: 'hugo', title: 'X', pages: '' }), false);
});

test('filterBooks: søgning, læser, måned, reaktion og sortering', () => {
  const books = [
    book({ title: 'Ærø-sagaen', author: 'Anna', reader: 'marie', date: '2026-11-03', emoji: '😍', pages: 50 }),
    book({ title: 'Banan', author: 'Øjvind Østergård', reader: 'hugo', date: '2026-12-01', pages: 300 }),
    book({ title: 'Citron', author: 'Bo', reader: 'hugo', date: '2026-12-01', pages: 120, createdAt: '2026-12-09T11:00:00.000Z' }),
    { ...book({ title: 'Slettet', date: '2026-12-05' }), deletedAt: T0 }
  ];
  const frozen = Object.freeze([...books]);
  assert.deepEqual(filterBooks(frozen).map(entry => entry.title), ['Citron', 'Banan', 'Ærø-sagaen']);
  assert.deepEqual(filterBooks(frozen, { search: 'østergå' }).map(entry => entry.title), ['Banan']);
  assert.deepEqual(filterBooks(frozen, { search: 'ÆRØ' }).map(entry => entry.title), ['Ærø-sagaen']);
  assert.deepEqual(filterBooks(frozen, { reader: 'marie' }).map(entry => entry.title), ['Ærø-sagaen']);
  assert.deepEqual(filterBooks(frozen, { month: '2026-11' }).map(entry => entry.title), ['Ærø-sagaen']);
  assert.deepEqual(filterBooks(frozen, { emoji: '😍' }).map(entry => entry.title), ['Ærø-sagaen']);
  assert.deepEqual(filterBooks(frozen, { sort: 'pages' }).map(entry => entry.pages), [300, 120, 50]);
  // Dansk alfabet: Æ kommer efter C.
  assert.deepEqual(filterBooks(frozen, { sort: 'title' }).map(entry => entry.title), ['Banan', 'Citron', 'Ærø-sagaen']);
  assert.deepEqual(filterBooks(frozen, { search: 'findes ikke' }), []);
});

test('logRows: måneds-overskrifter kun ved dato-sortering, og højst limit bøger', () => {
  const books = filterBooks(family().books);
  const rows = logRows(books);
  assert.equal(rows.filter(row => row.type === 'book').length, PAGE_SIZE);
  assert.equal(rows[0].type, 'month');
  assert.equal(rows[0].label, 'december 2026');
  assert.equal(logRows(books, { sort: 'pages', limit: 5 }).every(row => row.type === 'book'), true);
  assert.equal(logRows(books, { limit: 1000 }).filter(row => row.type === 'book').length, books.length);
});

test('tekster i logbogen', () => {
  const stats = familyStats(family());
  assert.equal(logCount(stats.bookCount, stats.total), '28 bøger · 9.673 sider');
  assert.equal(logCount(1, 5), '1 bog · 5 sider');
  assert.equal(entryLabel(book({ title: 'Dune', pages: 1200, reader: 'jacob', date: '2026-11-22' })), 'Dune, 1.200 sider, Jacob, 22. november 2026');
});

test('opsendelsen: op = fest, ned = stille glid, ny enhed = ingen fest', () => {
  const up = launchPlan({ totalBefore: 9673, totalAfter: 9923, local: true, news: true });
  assert.deepEqual(up, { up: true, share: 9923 / GOAL, total: 9923, boost: true, say: '+250 sider', whoosh: true, burst: 60 });
  assert.equal(launchPlan({ totalBefore: 9673, totalAfter: 10923, local: false, news: true }, { hidden: true }).whoosh, false);
  assert.equal(launchPlan({ totalBefore: 9673, totalAfter: 10923, local: false, news: true }, { hidden: false }).say, '+1.250 sider');
  const down = launchPlan({ totalBefore: 9923, totalAfter: 9673, local: true, news: true });
  assert.equal(down.boost, false);
  assert.equal(down.say, '');
  assert.equal(down.burst, 0);
  assert.equal(launchPlan({ totalBefore: 0, totalAfter: 9673, local: false, news: false }).boost, false);
  assert.equal(launchPlan({ totalBefore: 5, totalAfter: 5 }), null);
  assert.equal(CHEERS.length, 4);
  assert.equal(READERS.length, 4);
});
