import test from 'node:test';
import assert from 'node:assert/strict';
import { BADGES, CHALLENGE, GOAL, PERSON_GOAL, RANKS, READERS } from '../src/config.js';
import {
  achievementKeys,
  coverFor,
  familyStats,
  milestones,
  monthlyPages,
  newAchievements,
  pace,
  readerStats
} from '../src/derive.js';
import { createBook, createShelfItem, emptyState, finishShelfItem, mergeOperations, sanitizeState, stableUuid } from '../src/state.js';
import { expected, familyOperations, familyState } from '../fixtures/family.js';

const T0 = '2026-12-09T10:00:00.000Z';
const T1 = '2026-12-09T11:00:00.000Z';
const T2 = '2026-12-09T12:00:00.000Z';

const family = () => sanitizeState(structuredClone(familyState));
const readerOf = id => READERS.find(reader => reader.id === id);
const earnedIds = stats => stats.badges.filter(badge => badge.earned).map(badge => badge.id);
const badgeById = (stats, id) => stats.badges.find(badge => badge.id === id);

let seq = 0;
const book = (reader, pages, date = '2026-12-09', extra = {}) => ({
  ...createBook({ title: `Testbog ${++seq}`, author: '', pages, reader, emoji: '🤩', comment: '', date }, `${date}T12:00:00.000Z`, stableUuid(`bog-${seq}`)),
  ...extra
});
const shelfItem = (reader, status, fields = {}, timestamp = T0) =>
  createShelfItem({ reader, status, title: `Hyldebog ${++seq}`, ...fields }, timestamp, stableUuid(`hylde-${seq}`));
const stateWith = ({ books = [], shelf = [], profiles = {} } = {}) => sanitizeState({ books, shelf, profiles });
const withBooks = (state, ...books) => sanitizeState({ ...state, books: [...state.books, ...books] });

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

// Ordret kopi af pace() fra den gamle app.js — kun total() og new Date() er gjort til parametre.
function oldPace(totalPages, now) {
  const total = () => totalPages;
  const start = new Date(`${CHALLENGE.start}T00:00:00`), end = new Date(`${CHALLENGE.end}T00:00:00`), stamp = now;
  const share = Math.min(Math.max((stamp - start) / (end - start), 0), 1);
  const days = Math.round((end - start) / 864e5);
  return {
    diff: Math.round(total() - GOAL * share),
    day: Math.max(1, Math.min(days, Math.floor((stamp - start) / 864e5) + 1)),
    days,
    daily: Math.max(0, Math.ceil((GOAL - total()) / Math.max(1, Math.round((end - stamp) / 864e5))))
  };
}

// Ordret kopi af månedsberegningen i refreshStats() fra den gamle app.js.
function oldMonths(books) {
  return ['Aug', 'Sep', 'Okt', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'Maj', 'Jun', 'Jul'].map((label, index) => {
    const year = Number(CHALLENGE.start.slice(0, 4)) + (index < 5 ? 0 : 1), month = String((7 + index) % 12 + 1).padStart(2, '0');
    return [label, books.filter(book => book.date.startsWith(`${year}-${month}`)).reduce((sum, book) => sum + book.pages, 0)];
  });
}

function mulberry32(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('config: RANKS og BADGES ser ud som besluttet', () => {
  assert.equal(RANKS.length, 10);
  assert.deepEqual(RANKS.map(rank => rank.min), [0, 250, 500, 1000, 1750, 2500, 3500, 5000, 7500, 10000]);
  assert.deepEqual(RANKS.map(rank => rank.level), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(BADGES.map(badge => badge.id), ['first', 'books5', 'books10', 'pages1000', 'pages2500', 'goal', 'big300', 'big500', 'bookworm', 'shelf3', 'finisher', 'bonus']);
  for (const badge of BADGES) assert.ok(badge.emoji && badge.title && badge.description);
});

test('familyStats: familiens data er det gyldne eksempel', () => {
  for (const state of [family(), mergeOperations(familyOperations)]) {
    const stats = familyStats(state);
    assert.equal(stats.total, expected.total);
    assert.equal(stats.total, 9673);
    assert.equal(stats.bookCount, expected.bookCount);
    assert.equal(stats.average, 9673 / 28);
    assert.equal(stats.biggest.title, 'Harry Potter og Føniksordenen');
    assert.equal(stats.biggest.pages, 870);
    assert.deepEqual(stats.topReader, { reader: readerOf('hugo'), pages: 4851 });
    assert.equal(stats.readingCount, 0);
    assert.equal(stats.wishCount, 0);
    assert.equal(stats.pagesInProgress, 0);
  }
});

test('readerStats: sider, bøger, rang og næste rang for hele familien', () => {
  const state = family();
  const cases = {
    marie: { rank: 'raketfoerer', title: 'Raketfører', next: 'kometjaeger', remaining: 6 },
    jacob: { rank: 'planetforsker', title: 'Planetforsker', next: 'galaksekaptajn', remaining: 751 },
    alfred: { rank: 'stjernespejder', title: 'Stjernespejder', next: 'maanepilot', remaining: 171 },
    hugo: { rank: 'galaksekaptajn', title: 'Galaksekaptajn', next: 'rumhelt', remaining: 149 }
  };
  for (const [id, want] of Object.entries(cases)) {
    const stats = readerStats(state, id);
    assert.equal(stats.reader, readerOf(id));
    assert.equal(stats.bookCount, expected.readers[id].books, id);
    assert.equal(stats.books.length, expected.readers[id].books, id);
    assert.equal(stats.pages, expected.readers[id].pages, id);
    assert.equal(stats.goalShare, expected.readers[id].pages / PERSON_GOAL);
    assert.equal(stats.rank.id, want.rank, id);
    assert.equal(stats.rank.title, want.title, id);
    assert.equal(stats.nextRank.id, want.next, id);
    assert.equal(stats.nextRank.remaining, want.remaining, id);
    assert.equal(stats.profile, null);
    assert.deepEqual(stats.reading, []);
    assert.deepEqual(stats.wish, []);
    assert.equal(stats.pagesInProgress, 0);
  }
  // Den slettede bog på 999 sider tæller ikke med — heller ikke som Jacobs tykkeste.
  assert.equal(readerStats(state, 'jacob').biggest.title, 'Sapiens');
  assert.ok(!readerStats(state, 'jacob').books.some(entry => entry.deletedAt));
});

test('readerStats: medaljerne hver i familien har i dag (regnet i hånden fra fixturen)', () => {
  const state = family();
  // Marie: 5 bøger, 1.744 sider, tykkeste 412, højst 2 bøger i én måned (november).
  assert.deepEqual(earnedIds(readerStats(state, 'marie')), ['first', 'books5', 'pages1000', 'big300']);
  // Jacob: 11 bøger, 2.749 sider, tykkeste 310, 3 bøger i august.
  assert.deepEqual(earnedIds(readerStats(state, 'jacob')), ['first', 'books5', 'books10', 'pages1000', 'pages2500', 'big300', 'bookworm']);
  // Alfred: 2 bøger, 329 sider, tykkeste 182.
  assert.deepEqual(earnedIds(readerStats(state, 'alfred')), ['first']);
  // Hugo: 10 bøger, 4.851 sider, tykkeste 870, 4 bøger i november.
  assert.deepEqual(earnedIds(readerStats(state, 'hugo')), ['first', 'books5', 'books10', 'pages1000', 'pages2500', 'big300', 'big500', 'bookworm']);

  const marie = readerStats(state, 'marie');
  assert.deepEqual(badgeById(marie, 'books10').progress, { current: 5, target: 10 });
  assert.deepEqual(badgeById(marie, 'pages2500').progress, { current: 1744, target: 2500 });
  assert.deepEqual(badgeById(marie, 'big300').progress, { current: 300, target: 300 });
  assert.deepEqual(badgeById(marie, 'big500').progress, { current: 412, target: 500 });
  assert.deepEqual(badgeById(marie, 'bookworm').progress, { current: 2, target: 3 });
  assert.deepEqual(badgeById(marie, 'goal').progress, { current: 1744, target: 5000 });
  const alfred = readerStats(state, 'alfred');
  assert.deepEqual(badgeById(alfred, 'big300').progress, { current: 182, target: 300 });
  assert.deepEqual(badgeById(alfred, 'first').progress, { current: 1, target: 1 });
  assert.deepEqual(badgeById(alfred, 'shelf3').progress, { current: 0, target: 3 });
  const hugo = readerStats(state, 'hugo');
  assert.deepEqual(badgeById(hugo, 'books10').progress, { current: 10, target: 10 });
  assert.deepEqual(badgeById(hugo, 'bookworm').progress, { current: 3, target: 3 });
  assert.deepEqual(badgeById(hugo, 'bonus').progress, { current: 4851, target: 7500 });

  // Medaljerne kommer i BADGES-rækkefølge og bærer deres visningsdata med.
  assert.deepEqual(hugo.badges.map(badge => badge.id), BADGES.map(badge => badge.id));
  assert.deepEqual({ ...hugo.badges[0], earned: undefined, progress: undefined }, { ...BADGES[0], earned: undefined, progress: undefined });
});

test('readerStats: de seks gamle medaljer betyder præcis det samme som i den gamle app.js', () => {
  const random = mulberry32(42);
  for (let run = 0; run < 200; run++) {
    const books = Array.from({ length: Math.floor(random() * 14) }, () =>
      book('marie', 1 + Math.floor(random() * 700), `2026-${String(8 + Math.floor(random() * 5)).padStart(2, '0')}-1${Math.floor(random() * 9)}`));
    const stats = readerStats(stateWith({ books }), 'marie');
    const pages = books.reduce((sum, entry) => sum + entry.pages, 0);
    const old = { first: books.length >= 1, books5: books.length >= 5, pages1000: pages >= 1000, pages2500: pages >= 2500, big300: books.some(entry => entry.pages >= 300), goal: pages >= PERSON_GOAL };
    for (const [id, earned] of Object.entries(old)) assert.equal(badgeById(stats, id).earned, earned, `${id} i kørsel ${run}`);
  }
});

test('readerStats: bøger sorteres nyeste dato først, lige datoer efter createdAt', () => {
  const a = book('hugo', 100, '2026-10-01', { createdAt: '2026-10-01T08:00:00.000Z' });
  const b = book('hugo', 100, '2026-10-01', { createdAt: '2026-10-01T20:00:00.000Z' });
  const c = book('hugo', 100, '2026-11-05');
  const d = book('hugo', 100, '2026-08-20');
  const stats = readerStats(stateWith({ books: [a, d, c, b] }), 'hugo');
  assert.deepEqual(stats.books.map(entry => entry.id), [c.id, b.id, a.id, d.id]);
  assert.equal(readerStats(family(), 'hugo').books[0].title, 'Skammerkrigen');
});

test('rang: grænserne præcis på og lige under hvert trin', () => {
  for (const [index, rank] of RANKS.entries()) {
    const at = readerStats(stateWith({ books: rank.min ? [book('alfred', rank.min)] : [] }), 'alfred');
    assert.equal(at.rank, rank);
    const next = RANKS[index + 1];
    if (next) assert.deepEqual(at.nextRank, { ...next, remaining: next.min - rank.min });
    else assert.equal(at.nextRank, null);
    if (rank.min > 0) {
      const below = readerStats(stateWith({ books: [book('alfred', rank.min - 1)] }), 'alfred');
      assert.equal(below.rank, RANKS[index - 1]);
      assert.deepEqual(below.nextRank, { ...rank, remaining: 1 });
    }
  }
  // Over toppen bliver man ved med at være legende, og goalShare er ikke loftet.
  const legend = readerStats(stateWith({ books: [book('hugo', 10000), book('hugo', 2000)] }), 'hugo');
  assert.equal(legend.rank.id, 'univers-legende');
  assert.equal(legend.nextRank, null);
  assert.equal(legend.goalShare, 12000 / 5000);
});

test('medaljer: grænserne præcis på og lige under', () => {
  const earned = (books, id, extra = {}) => badgeById(readerStats(stateWith({ books, ...extra }), 'jacob'), id).earned;
  const many = (count, pages = 10, date = '2026-12-01') => Array.from({ length: count }, (_, index) => book('jacob', pages, `${date.slice(0, 8)}${String(index % 28 + 1).padStart(2, '0')}`));
  assert.equal(earned([], 'first'), false);
  assert.equal(earned(many(1), 'first'), true);
  assert.equal(earned(many(4), 'books5'), false);
  assert.equal(earned(many(5), 'books5'), true);
  assert.equal(earned(many(9), 'books10'), false);
  assert.equal(earned(many(10), 'books10'), true);
  assert.equal(earned([book('jacob', 999)], 'pages1000'), false);
  assert.equal(earned([book('jacob', 500), book('jacob', 500)], 'pages1000'), true);
  assert.equal(earned([book('jacob', 2499)], 'pages2500'), false);
  assert.equal(earned([book('jacob', 2500)], 'pages2500'), true);
  assert.equal(earned([book('jacob', 4999)], 'goal'), false);
  assert.equal(earned([book('jacob', 5000)], 'goal'), true);
  assert.equal(earned([book('jacob', 7499)], 'bonus'), false);
  assert.equal(earned([book('jacob', 7500)], 'bonus'), true);
  assert.equal(earned([book('jacob', 299), book('jacob', 299)], 'big300'), false);
  assert.equal(earned([book('jacob', 300)], 'big300'), true);
  assert.equal(earned([book('jacob', 499)], 'big500'), false);
  assert.equal(earned([book('jacob', 500)], 'big500'), true);
  // Bogorm: tre i samme kalendermåned — også uden for udfordringsåret — men ikke spredt over to måneder.
  assert.equal(earned([book('jacob', 10, '2026-10-31'), book('jacob', 10, '2026-11-01'), book('jacob', 10, '2026-11-30')], 'bookworm'), false);
  assert.equal(earned([book('jacob', 10, '2026-11-01'), book('jacob', 10, '2026-11-15'), book('jacob', 10, '2026-11-30')], 'bookworm'), true);
  assert.equal(earned([book('jacob', 10, '2027-09-01'), book('jacob', 10, '2027-09-02'), book('jacob', 10, '2027-09-03')], 'bookworm'), true);
  // Andre læseres bøger tæller ikke med.
  assert.equal(earned([book('hugo', 5000)], 'goal'), false);
  // Store tal loftes i progress.
  const big = readerStats(stateWith({ books: [book('jacob', 9000)] }), 'jacob');
  assert.deepEqual(badgeById(big, 'big500').progress, { current: 500, target: 500 });
  assert.deepEqual(badgeById(big, 'bonus').progress, { current: 7500, target: 7500 });
});

test('tomt state og manglende felter', () => {
  for (const state of [emptyState(), sanitizeState({}), { books: [] }, null, undefined]) {
    assert.deepEqual(familyStats(state), { total: 0, bookCount: 0, average: 0, biggest: null, topReader: null, readingCount: 0, wishCount: 0, pagesInProgress: 0 });
    const stats = readerStats(state, 'marie');
    assert.equal(stats.rank.id, 'rumkadet');
    assert.deepEqual(stats.nextRank, { ...RANKS[1], remaining: 250 });
    assert.equal(stats.biggest, null);
    assert.equal(stats.profile, null);
    assert.equal(stats.goalShare, 0);
    assert.deepEqual(earnedIds(stats), []);
    assert.ok(stats.badges.every(badge => badge.progress.current === 0));
    assert.equal(monthlyPages(state).length, 12);
    assert.ok(monthlyPages(state).every(month => month.pages === 0 && month.books === 0));
    assert.deepEqual(achievementKeys(state), new Set(READERS.map(reader => `rank:${reader.id}:1`)));
  }
});

test('ukendte læsere og prototype-nøgler giver null', () => {
  const state = sanitizeState({ ...familyState, profiles: { hugo: { avatar: '🦖', updatedAt: T0 } } });
  for (const id of ['', 'mor', '__proto__', 'constructor', 'toString', undefined, null]) assert.equal(readerStats(state, id), null);
  assert.deepEqual(readerStats(state, 'hugo').profile, { avatar: '🦖', updatedAt: T0 });
  assert.equal(readerStats(state, 'marie').profile, null);
  // Et "profiles"-objekt med arvede nøgler må ikke lække.
  const sneaky = { books: [], shelf: [], profiles: Object.create({ hugo: { avatar: '👽', updatedAt: T0 } }) };
  assert.equal(readerStats(sneaky, 'hugo').profile, null);
});

test('slettede bøger (tombstones) tæller ingen steder', () => {
  const ghost = book('alfred', 4000, '2026-12-01', { deletedAt: T1, updatedAt: T1 });
  const state = withBooks(family(), ghost);
  assert.equal(familyStats(state).total, 9673);
  assert.equal(familyStats(state).bookCount, 28);
  assert.equal(readerStats(state, 'alfred').pages, 329);
  assert.equal(monthlyPages(state).find(month => month.key === '2026-12').pages, 596);
  assert.deepEqual(achievementKeys(state), achievementKeys(family()));
  // Fixturens egen tombstone (999 sider d. 10/10) indgår heller ikke i oktober.
  assert.equal(monthlyPages(family()).find(month => month.key === '2026-10').pages, 870 + 265 + 301 + 276 + 298);
});

test('boghylden: læser nu, ønsker, sider i gang og hyldemedaljer', () => {
  const r1 = shelfItem('alfred', 'reading', { pages: 200, progress: 40 }, T0);
  const r2 = { ...shelfItem('alfred', 'reading', { pages: 0, progress: 15 }, T0), updatedAt: T2 };
  const w1 = shelfItem('alfred', 'wish', {}, T1);
  const w2 = shelfItem('alfred', 'wish', {}, T0);
  const deleted = { ...shelfItem('alfred', 'wish', {}, T0), deletedAt: T1, updatedAt: T1 };
  const other = shelfItem('hugo', 'reading', { pages: 300, progress: 100 }, T0);
  let state = stateWith({ books: family().books, shelf: [r1, w1, deleted, r2, w2, other] });

  const alfred = readerStats(state, 'alfred');
  assert.deepEqual(alfred.reading.map(item => item.id), [r2.id, r1.id]);
  assert.deepEqual(alfred.wish.map(item => item.id), [w2.id, w1.id]);
  assert.equal(alfred.pagesInProgress, 55);
  assert.equal(badgeById(alfred, 'shelf3').earned, true);
  assert.deepEqual(badgeById(alfred, 'shelf3').progress, { current: 3, target: 3 });
  assert.equal(badgeById(alfred, 'finisher').earned, false);
  assert.equal(alfred.pages, 329);

  const familyNow = familyStats(state);
  assert.equal(familyNow.readingCount, 3);
  assert.equal(familyNow.wishCount, 2);
  assert.equal(familyNow.pagesInProgress, 155);
  assert.equal(familyNow.total, 9673);

  // Slettede hyldebøger tæller ikke mod Stjernekigger.
  const twoPlusDeleted = stateWith({ shelf: [r1, w1, deleted] });
  assert.equal(badgeById(readerStats(twoPlusDeleted, 'alfred'), 'shelf3').earned, false);
  assert.deepEqual(badgeById(readerStats(twoPlusDeleted, 'alfred'), 'shelf3').progress, { current: 2, target: 3 });

  // Færdiglæs r1: den forlader den aktive hylde, giver en bog og Fuldtræffer — og tæller stadig mod Stjernekigger.
  const { book: finishedBook, item: finishedItem } = finishShelfItem(r1, { pages: 200, date: '2026-12-09', emoji: '🤩' }, T2);
  state = sanitizeState({ ...state, books: [...state.books, finishedBook], shelf: state.shelf.map(item => (item.id === r1.id ? finishedItem : item)) });
  const after = readerStats(state, 'alfred');
  assert.deepEqual(after.reading.map(item => item.id), [r2.id]);
  assert.equal(after.pagesInProgress, 15);
  assert.equal(after.pages, 529);
  assert.equal(badgeById(after, 'finisher').earned, true);
  assert.equal(badgeById(after, 'shelf3').earned, true);
  assert.equal(familyStats(state).readingCount, 2);

  // En slettet færdig hyldebog giver ikke Fuldtræffer.
  const deletedFinished = stateWith({ shelf: [{ ...finishedItem, deletedAt: T2 }] });
  assert.equal(badgeById(readerStats(deletedFinished, 'alfred'), 'finisher').earned, false);
});

test('pace: samme tal som den gamle formel, for mange datoer og totaler', () => {
  const dates = [];
  const start = new Date(`${CHALLENGE.start}T00:00:00`).getTime();
  for (let offset = -40; offset <= 410; offset++) {
    dates.push(new Date(start + offset * 864e5));
    dates.push(new Date(start + offset * 864e5 + 13 * 3600e3 + 17 * 60e3));
  }
  dates.push(new Date(`${CHALLENGE.end}T00:00:00`), new Date('2026-12-09T09:30:00'), new Date(`${CHALLENGE.start}T00:00:00`));
  for (const date of dates) {
    for (const total of [0, 1, 4999, 9673, 19999, 20000, 25000]) {
      const result = pace(total, date);
      // Dagens nummer tælles nu i kalenderdage (se numbers.test.js); resten er den gamle formel.
      const { share, day, ...rest } = result;
      const { day: oldDay, ...old } = oldPace(total, date);
      assert.deepEqual(rest, old, `${date.toISOString()} / ${total}`);
      assert.ok(Math.abs(day - oldDay) <= 1, `${date.toISOString()} / ${total}`);
      assert.ok(share >= 0 && share <= 1);
      assert.equal(rest.diff, Math.round(total - GOAL * share));
    }
  }
  assert.equal(pace(0, new Date('2020-01-01T00:00:00')).share, 0);
  assert.equal(pace(0, new Date('2030-01-01T00:00:00')).share, 1);
  // Standarddatoen er "nu".
  assert.deepEqual(Object.keys(pace(9673)), ['diff', 'day', 'days', 'daily', 'share']);
});

test('monthlyPages: samme spande som den gamle statistik, plus bøger og fordeling pr. læser', () => {
  const state = family();
  const months = monthlyPages(state);
  assert.deepEqual(months.map(month => month.label), ['Aug', 'Sep', 'Okt', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'Maj', 'Jun', 'Jul']);
  assert.deepEqual(months.map(month => month.key), ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07']);
  assert.deepEqual(months.map(month => [month.label, month.pages]), oldMonths(state.books.filter(entry => !entry.deletedAt)));
  assert.equal(months.reduce((sum, month) => sum + month.pages, 0), 9673);
  assert.equal(months.reduce((sum, month) => sum + month.books, 0), 28);
  const december = months[4];
  assert.equal(december.pages, 380 + 216);
  assert.equal(december.books, 2);
  assert.deepEqual(december.byReader, { marie: 0, jacob: 216, alfred: 0, hugo: 380 });
  for (const month of months) {
    assert.deepEqual(Object.keys(month.byReader), READERS.map(reader => reader.id));
    assert.equal(Object.values(month.byReader).reduce((sum, pages) => sum + pages, 0), month.pages);
  }
  // Bøger uden for udfordringsåret falder udenfor, som i dag.
  const outside = monthlyPages(stateWith({ books: [book('hugo', 100, '2026-07-31'), book('hugo', 100, '2027-08-01')] }));
  assert.ok(outside.every(month => month.pages === 0));
});

test('milestones: 25/50/75/100 % med grænserne præcis på', () => {
  assert.deepEqual(milestones(9673), [
    { mark: 25, pages: 5000, reached: true },
    { mark: 50, pages: 10000, reached: false },
    { mark: 75, pages: 15000, reached: false },
    { mark: 100, pages: 20000, reached: false }
  ]);
  assert.deepEqual(milestones(4999).map(entry => entry.reached), [false, false, false, false]);
  assert.deepEqual(milestones(10000).map(entry => entry.reached), [true, true, false, false]);
  assert.deepEqual(milestones(20000).map(entry => entry.reached), [true, true, true, true]);
  // Samme grænse som celebrate() i den gamle app.js bruger.
  for (let total = 0; total <= GOAL + 10; total += 1) {
    for (const entry of milestones(total)) assert.equal(entry.reached, total / GOAL * 100 >= entry.mark);
  }
});

test('achievementKeys: familiens nøgler i dag', () => {
  const keys = achievementKeys(family());
  const want = new Set([
    'milestone:25',
    ...[1, 2, 3, 4].map(level => `rank:marie:${level}`),
    ...[1, 2, 3, 4, 5, 6].map(level => `rank:jacob:${level}`),
    ...[1, 2].map(level => `rank:alfred:${level}`),
    ...[1, 2, 3, 4, 5, 6, 7].map(level => `rank:hugo:${level}`),
    ...['first', 'books5', 'pages1000', 'big300'].map(id => `badge:marie:${id}`),
    ...['first', 'books5', 'books10', 'pages1000', 'pages2500', 'big300', 'bookworm'].map(id => `badge:jacob:${id}`),
    'badge:alfred:first',
    ...['first', 'books5', 'books10', 'pages1000', 'pages2500', 'big300', 'big500', 'bookworm'].map(id => `badge:hugo:${id}`)
  ]);
  assert.deepEqual(keys, want);
  assert.deepEqual(achievementKeys(mergeOperations(familyOperations)), want);
});

test('newAchievements: en bog der krydser 50 % giver milepæl, rang og medalje', () => {
  const before = family();
  const after = withBooks(before, book('alfred', 327, '2026-12-09'));
  assert.equal(familyStats(after).total, 10000);
  assert.deepEqual(newAchievements(before, after), [
    { type: 'milestone', mark: 50, pages: 10000 },
    { type: 'rank', reader: readerOf('alfred'), rank: RANKS[2] },
    { type: 'badge', reader: readerOf('alfred'), badge: BADGES.find(badge => badge.id === 'big300') }
  ]);
  // Nøglesæt kan bruges i stedet for states.
  assert.deepEqual(newAchievements(achievementKeys(before), achievementKeys(after)), newAchievements(before, after));
  assert.deepEqual(newAchievements(achievementKeys(before), after), newAchievements(before, after));
});

test('newAchievements: Hugo krydser 5.000 sider — mål og rang, men ingen dobbelt mål-medalje', () => {
  const before = family();
  const after = withBooks(before, book('hugo', 149, '2026-12-09'));
  assert.equal(readerStats(after, 'hugo').pages, 5000);
  assert.deepEqual(newAchievements(before, after), [
    { type: 'goal', reader: readerOf('hugo') },
    { type: 'rank', reader: readerOf('hugo'), rank: RANKS.find(rank => rank.id === 'rumhelt') }
  ]);
});

test('newAchievements: kun den højeste nye rang pr. læser, milepæle højeste først, vigtigste først', () => {
  const before = family();
  const after = withBooks(before, book('alfred', 1500, '2026-12-09'), book('marie', 6000, '2026-12-08'));
  const events = newAchievements(before, after);
  assert.deepEqual(events.slice(0, 2), [
    { type: 'milestone', mark: 75, pages: 15000 },
    { type: 'milestone', mark: 50, pages: 10000 }
  ]);
  assert.deepEqual(events.filter(event => event.type === 'goal').map(event => event.reader.id), ['marie']);
  assert.deepEqual(events.filter(event => event.type === 'rank').map(event => [event.reader.id, event.rank.id]), [['marie', 'stjerneadmiral'], ['alfred', 'kometjaeger']]);
  const types = events.map(event => event.type);
  assert.deepEqual(types, [...types].sort((a, b) => ['milestone', 'goal', 'rank', 'badge'].indexOf(a) - ['milestone', 'goal', 'rank', 'badge'].indexOf(b)));
  assert.ok(!events.some(event => event.type === 'badge' && event.badge.id === 'goal'));
  assert.deepEqual(
    events.filter(event => event.type === 'badge').map(event => `${event.reader.id}:${event.badge.id}`),
    ['marie:pages2500', 'marie:big500', 'marie:bonus', 'alfred:pages1000', 'alfred:big300', 'alfred:big500']
  );
});

test('newAchievements: intet nyt, rettelser og sletninger giver ingen begivenheder', () => {
  const state = family();
  assert.deepEqual(newAchievements(state, state), []);
  assert.deepEqual(newAchievements(state, family()), []);
  const edited = sanitizeState({ ...state, books: state.books.map(entry => (entry.title === 'Dune' ? { ...entry, comment: 'Ny kommentar', updatedAt: T2 } : entry)) });
  assert.deepEqual(newAchievements(state, edited), []);
  // Slet Hugos tykkeste bog og alle Jacobs bøger: ingen begivenheder — heller ikke omvendt rækkefølge af "før" og "efter" på slettede data.
  const deleted = sanitizeState({ ...state, books: state.books.map(entry => (entry.reader === 'jacob' || entry.pages === 870 ? { ...entry, deletedAt: T2, updatedAt: T2 } : entry)) });
  assert.deepEqual(newAchievements(state, deleted), []);
  const shelfState = stateWith({ books: state.books, shelf: [shelfItem('hugo', 'wish'), shelfItem('hugo', 'wish'), shelfItem('hugo', 'reading')] });
  const shelfDeleted = sanitizeState({ ...shelfState, shelf: shelfState.shelf.map(item => ({ ...item, deletedAt: T2, updatedAt: T2 })) });
  assert.deepEqual(newAchievements(shelfState, shelfDeleted), []);
  // ... og at lægge tre bøger på hylden giver Stjernekigger.
  assert.deepEqual(newAchievements(state, shelfState), [{ type: 'badge', reader: readerOf('hugo'), badge: BADGES.find(badge => badge.id === 'shelf3') }]);
});

test('newAchievements: sletninger giver aldrig begivenheder (tilfældige sletninger)', () => {
  const random = mulberry32(7);
  const base = withBooks(family(), book('hugo', 200, '2026-12-01'), book('alfred', 600, '2026-12-02'));
  for (let run = 0; run < 100; run++) {
    const after = sanitizeState({ ...base, books: base.books.map(entry => (random() < 0.3 ? { ...entry, deletedAt: T2, updatedAt: T2 } : entry)) });
    assert.deepEqual(newAchievements(base, after), []);
  }
});

test('funktionerne ændrer ikke deres input', () => {
  const state = deepFreeze(stateWith({ books: family().books, shelf: [shelfItem('marie', 'reading', { pages: 100, progress: 10 }), shelfItem('marie', 'wish')], profiles: { marie: { avatar: '🦄', updatedAt: T0 } } }));
  const snapshot = structuredClone(state);
  familyStats(state);
  for (const reader of READERS) readerStats(state, reader.id);
  monthlyPages(state);
  achievementKeys(state);
  newAchievements(state, state);
  assert.deepEqual(state, snapshot);
});

test('coverFor: deterministisk, inden for grænserne og nogenlunde jævnt fordelt', () => {
  const PATTERNS = ['stars', 'stripes', 'dots', 'waves', 'zigzag', 'moons'];
  assert.deepEqual(coverFor('Dune'), coverFor('Dune'));
  assert.deepEqual(coverFor('  Dune '), coverFor('dune'));
  assert.notDeepEqual(coverFor('Dune'), coverFor('Dune 2'));
  for (const odd of ['', null, undefined, 42, '🦖📚', 'Æblegrød på ø']) {
    const cover = coverFor(odd);
    assert.ok(Number.isInteger(cover.hue) && cover.hue >= 0 && cover.hue <= 359);
  }
  // Fast forventning, så et utilsigtet skift i hashen (= alle omslag skifter farve) fanges.
  assert.deepEqual(coverFor('Harry Potter og De Vises Sten'), { hue: 339, pattern: 'stripes', tilt: 1, tall: 0.46 });
  assert.deepEqual(coverFor('Dune'), { hue: 321, pattern: 'waves', tilt: -1, tall: 0.44 });

  const titles = Array.from({ length: 600 }, (_, index) => `Bog nummer ${index} om ${['rummet', 'drager', 'heste', 'pirater'][index % 4]}`);
  titles.push(...familyState.books.map(entry => entry.title));
  const hueBuckets = new Array(12).fill(0);
  const patterns = Object.fromEntries(PATTERNS.map(pattern => [pattern, 0]));
  const tilts = { '-1': 0, 0: 0, 1: 0 };
  const tallBuckets = new Array(4).fill(0);
  for (const title of titles) {
    const cover = coverFor(title);
    assert.deepEqual(Object.keys(cover), ['hue', 'pattern', 'tilt', 'tall']);
    assert.ok(Number.isInteger(cover.hue) && cover.hue >= 0 && cover.hue <= 359);
    assert.ok(PATTERNS.includes(cover.pattern));
    assert.ok([-1, 0, 1].includes(cover.tilt));
    assert.ok(cover.tall >= 0 && cover.tall <= 1);
    assert.equal(Math.round(cover.tall * 100) / 100, cover.tall);
    hueBuckets[Math.floor(cover.hue / 30)]++;
    patterns[cover.pattern]++;
    tilts[cover.tilt]++;
    tallBuckets[Math.min(3, Math.floor(cover.tall * 4))]++;
  }
  const n = titles.length;
  const near = (count, expectedCount, label) => assert.ok(count > expectedCount * 0.6 && count < expectedCount * 1.4, `${label}: ${count} (forventet ca. ${expectedCount})`);
  hueBuckets.forEach((count, index) => near(count, n / 12, `farvespand ${index}`));
  for (const [pattern, count] of Object.entries(patterns)) near(count, n / 6, pattern);
  for (const [tilt, count] of Object.entries(tilts)) near(count, n / 3, `tilt ${tilt}`);
  tallBuckets.forEach((count, index) => near(count, n / 4, `højde ${index}`));
});
