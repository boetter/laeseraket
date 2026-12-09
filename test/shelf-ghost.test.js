import test from 'node:test';
import assert from 'node:assert/strict';
import { createShelfItem, emptyState, finishShelfItem, visibleShelf } from '../src/state.js';
import { familyStats, readerStats } from '../src/derive.js';

// En hyldebog og den læste bog, den bliver til, deler id. Normalt markeres hyldebogen i samme
// hug som afsluttet — men de to ændringer rejser hver for sig. Når kun bogen når frem til en
// enhed, må bogen ikke både stå som "læser nu" og tælle med som læst.

const STAMP = '2026-12-01T10:00:00.000Z';
const LATER = '2026-12-09T18:00:00.000Z';
const item = createShelfItem({ reader: 'hugo', status: 'reading', title: 'Hobbitten', pages: 310, progress: 200 }, STAMP, '70000000-0000-4000-8000-000000000001');
const other = createShelfItem({ reader: 'hugo', status: 'reading', title: 'Eragon', pages: 500, progress: 50 }, STAMP, '70000000-0000-4000-8000-000000000002');
const { book, item: finished } = finishShelfItem(item, { pages: 310, date: '2026-12-09', emoji: '🤩' }, LATER);
const trashed = { ...book, deletedAt: LATER, updatedAt: LATER };

test('kun den læste bog nåede frem: hyldebogen står ikke længere på hylden', () => {
  const state = { ...emptyState(), books: [book], shelf: [item, other] };
  assert.deepEqual(visibleShelf(state).map(entry => entry.id), [other.id]);
  const stats = readerStats(state, 'hugo');
  assert.deepEqual(stats.reading.map(entry => entry.id), [other.id]);
  assert.equal(stats.pagesInProgress, 50);
  assert.equal(stats.pages, 310);
  assert.equal(familyStats(state).readingCount, 1);
  assert.equal(familyStats(state).pagesInProgress, 50);
  assert.equal(stats.badges.find(badge => badge.id === 'finisher').earned, true, 'bogen blev læst færdig fra hylden');
});

test('den læste bog ligger i papirkurven, og hyldebogen er ikke afsluttet: den står på hylden igen', () => {
  const state = { ...emptyState(), books: [trashed], shelf: [item] };
  assert.deepEqual(visibleShelf(state).map(entry => entry.id), [item.id]);
  const stats = readerStats(state, 'hugo');
  assert.equal(stats.reading.length, 1);
  assert.equal(stats.pagesInProgress, 200);
  assert.equal(stats.pages, 0);
  assert.equal(stats.badges.find(badge => badge.id === 'finisher').earned, false);
});

test('en afsluttet hyldebog forbliver afsluttet, også når den læste bog slettes', () => {
  const state = { ...emptyState(), books: [trashed], shelf: [finished] };
  assert.deepEqual(visibleShelf(state), []);
  assert.deepEqual(readerStats(state, 'hugo').reading, []);
});

test('visibleShelf tåler en tilstand uden bøger eller hylde', () => {
  assert.deepEqual(visibleShelf({}), []);
  assert.deepEqual(visibleShelf(null), []);
  assert.deepEqual(visibleShelf({ shelf: [item] }).map(entry => entry.id), [item.id]);
});
