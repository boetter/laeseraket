import test from 'node:test';
import assert from 'node:assert/strict';
import { BADGES, RANKS, READERS } from '../src/config.js';
import { readerStats } from '../src/derive.js';
import { createBook, createShelfItem, sanitizeState, stableUuid } from '../src/state.js';
import { addFields, badgeProgressText, badgeShare, bookmarkMessage, isDuplicate, percentOf, pickReader, possessive, progressWords, rankLine, signatures, stepProgress, wholeNumber } from '../src/ui/shelf-words.js';

const T0 = '2026-12-09T10:00:00.000Z';
const badge = (id, current, target, earned = current >= target) => ({ id, earned, progress: { current, target } });

test('pickReader: adressen vinder, så det gemte valg, så den første læser', () => {
  assert.equal(pickReader('hugo', 'marie'), 'hugo');
  assert.equal(pickReader('', 'marie'), 'marie');
  assert.equal(pickReader('nogen', 'ukendt'), READERS[0].id);
  assert.equal(pickReader(undefined, undefined), READERS[0].id);
  assert.equal(pickReader('__proto__', ''), READERS[0].id);
});

test('possessive: Hugos, men Jens\'', () => {
  assert.equal(possessive('Hugo'), 'Hugos');
  assert.equal(possessive('Jens'), 'Jens\'');
});

test('rankLine: sider til næste rang og rørets andel inden for trinnet', () => {
  const rumhelt = RANKS.find(rank => rank.id === 'rumhelt');
  const kaptajn = RANKS.find(rank => rank.id === 'galaksekaptajn');
  const line = rankLine({ pages: 4851, rank: kaptajn, nextRank: { ...rumhelt, remaining: 149 } });
  assert.equal(line.strong, '149 sider');
  assert.equal(line.rest, ' til Rumhelt · 4.851 sider læst');
  assert.equal(line.label, '149 sider til Rumhelt · 4.851 sider læst');
  assert.ok(Math.abs(line.share - (4851 - 3500) / 1500) < 1e-9);
});

test('rankLine: øverste rang', () => {
  const top = RANKS.at(-1);
  const line = rankLine({ pages: 12000, rank: top, nextRank: null });
  assert.equal(line.label, 'Højeste rang nået · 12.000 sider læst');
  assert.equal(line.share, 1);
});

test('badgeProgressText: opnået siger det samme for alle medaljer', () => {
  for (const { id } of BADGES) assert.equal(badgeProgressText(badge(id, 1, 1, true)), 'Opnået! 🎉', id);
});

test('badgeProgressText: ord for hver medalje, der ikke er opnået endnu', () => {
  const expected = {
    first: [badge('first', 0, 1), '0 af 1 bog'],
    books5: [badge('books5', 3, 5), '3 af 5 bøger'],
    books10: [badge('books10', 7, 10), '7 af 10 bøger'],
    pages1000: [badge('pages1000', 329, 1000), '329 af 1.000 sider'],
    pages2500: [badge('pages2500', 1744, 2500), '1.744 af 2.500 sider'],
    goal: [badge('goal', 4851, 5000), '4.851 af 5.000 sider'],
    big300: [badge('big300', 212, 300), 'Tykkeste bog: 212 af 300 sider'],
    big500: [badge('big500', 412, 500), 'Tykkeste bog: 412 af 500 sider'],
    bookworm: [badge('bookworm', 2, 3), '2 af 3 bøger på én måned'],
    shelf3: [badge('shelf3', 1, 3), '1 af 3 bøger på hylden'],
    finisher: [badge('finisher', 0, 1), 'Ingen bog læst færdig fra hylden endnu'],
    bonus: [badge('bonus', 4851, 7500), '4.851 af 7.500 sider']
  };
  assert.deepEqual(Object.keys(expected).sort(), BADGES.map(entry => entry.id).sort());
  for (const [id, [input, text]] of Object.entries(expected)) assert.equal(badgeProgressText(input), text, id);
});

test('badgeProgressText: ingen tyk bog endnu', () => {
  assert.equal(badgeProgressText(badge('big300', 0, 300)), 'Ingen bog læst færdig endnu');
});

test('badgeProgressText passer til readerStats for en ny læser', () => {
  const stats = readerStats(sanitizeState({ books: [], shelf: [], profiles: {} }), 'alfred');
  for (const entry of stats.badges) assert.notEqual(badgeProgressText(entry), 'Opnået! 🎉', entry.id);
  assert.equal(badgeShare(stats.badges[0]), 0);
  assert.equal(badgeShare({ ...stats.badges[0], earned: true }), 1);
});

test('percentOf: runder, men siger aldrig 100 % før sidste side', () => {
  assert.equal(percentOf(109, 607), 18);
  assert.equal(percentOf(606, 607), 99);
  assert.equal(percentOf(607, 607), 100);
  assert.equal(percentOf(0, 607), 0);
  assert.equal(percentOf(50, 0), null);
});

test('progressWords: kendt sidetal, ukendt sidetal og ikke begyndt', () => {
  assert.deepEqual(progressWords({ progress: 109, pages: 607 }), { known: true, strong: 'Side 109', rest: ' af 607', percent: '18 %', share: 109 / 607 });
  assert.deepEqual(progressWords({ progress: 109, pages: 0 }), { known: false, strong: 'Side 109', rest: '', percent: '', share: 0 });
  assert.deepEqual(progressWords({ progress: 0, pages: 300 }), { known: true, strong: 'Ikke begyndt endnu', rest: '', percent: '0 %', share: 0 });
  assert.deepEqual(progressWords({ progress: 0, pages: 0 }), { known: false, strong: 'Ikke begyndt endnu', rest: '', percent: '', share: 0 });
  assert.equal(progressWords({ progress: 1200, pages: 1500 }).strong, 'Side 1.200');
});

test('bookmarkMessage: procent, uden procent og sidste side', () => {
  assert.deepEqual(bookmarkMessage(140, 607), { text: 'Bogmærket står nu på side 140 — 23 % af bogen!', last: false });
  assert.deepEqual(bookmarkMessage(140, 0), { text: 'Bogmærket står nu på side 140.', last: false });
  assert.deepEqual(bookmarkMessage(160, 160), { text: 'Du har læst den sidste side! 🎉', last: true });
});

test('stepProgress: hurtig-knapperne stopper ved sidste side', () => {
  assert.equal(stepProgress(109, 10, 607), 119);
  assert.equal(stepProgress(150, 25, 160), 160);
  assert.equal(stepProgress('', 50, 0), 50);
  assert.equal(stepProgress(9990, 50, 0), 10000);
});

test('wholeNumber: tomt og skrald bliver 0', () => {
  assert.equal(wholeNumber(''), 0);
  assert.equal(wholeNumber('  42 '), 42);
  assert.equal(wholeNumber('abc'), 0);
  assert.equal(wholeNumber('-3'), 0);
  assert.equal(wholeNumber(undefined), 0);
});

test('isDuplicate: titlen sammenlignes uden store bogstaver og mellemrum', () => {
  const items = [{ id: 'a', title: 'Hobbitten' }, { id: 'b', title: 'Eragon' }];
  assert.equal(isDuplicate(items, '  hobbitten '), true);
  assert.equal(isDuplicate(items, 'HOBBITTEN'), true);
  assert.equal(isDuplicate(items, 'Hobbitten', 'a'), false);
  assert.equal(isDuplicate(items, 'Ringenes Herre'), false);
  assert.equal(isDuplicate(items, '   '), false);
});

test('addFields: bygger felterne til addShelfItem', () => {
  const plan = addFields({ title: ' Momo ', author: ' Michael Ende ', pages: '240', progress: '12', note: ' Lånt af mormor ' }, { reader: 'hugo', status: 'reading' });
  assert.deepEqual(plan, { fields: { reader: 'hugo', status: 'reading', title: 'Momo', author: 'Michael Ende', pages: 240, progress: 12, note: 'Lånt af mormor' } });
  const wish = addFields({ title: 'Momo', progress: '12' }, { reader: 'hugo', status: 'wish' });
  assert.equal(wish.fields.progress, 0, 'en ønskebog har intet bogmærke');
  assert.equal(wish.fields.pages, 0, 'ukendt sidetal er 0');
});

test('addFields: fejl ved dublet, manglende titel og bogmærke efter sidste side', () => {
  assert.equal(addFields({ title: 'momo' }, { reader: 'hugo', status: 'wish', existing: [{ id: 'x', title: 'Momo' }] }).error, 'Den bog står allerede på din hylde.');
  assert.equal(addFields({ title: '  ' }, { reader: 'hugo', status: 'wish' }).error, 'Bogen skal have en titel.');
  assert.equal(addFields({ title: 'Momo', pages: '100', progress: '101' }, { reader: 'hugo', status: 'reading' }).error, 'Du kan ikke være nået længere end bogens sidste side.');
});

test('signatures: kun den del, der ændrer sig, får ny signatur', () => {
  const item = createShelfItem({ reader: 'hugo', status: 'reading', title: 'Momo', pages: 240, progress: 10 }, T0, stableUuid('sv-1'));
  const wish = createShelfItem({ reader: 'hugo', status: 'wish', title: 'Eragon' }, T0, stableUuid('sv-2'));
  const read = createBook({ title: 'Hobbitten', author: '', pages: 310, reader: 'hugo', emoji: '🤩', comment: '', date: '2026-11-01' }, T0, stableUuid('sv-3'));
  const base = sanitizeState({ books: [read], shelf: [item, wish], profiles: {} });
  const before = signatures(readerStats(base, 'hugo'), {});
  const moved = sanitizeState({ ...base, shelf: [{ ...item, progress: 50, updatedAt: '2026-12-09T11:00:00.000Z' }, wish] });
  const after = signatures(readerStats(moved, 'hugo'), {});
  assert.notEqual(after.reading, before.reading);
  assert.equal(after.wish, before.wish);
  assert.equal(after.read, before.read);
  assert.equal(after.profile, before.profile);
  assert.equal(after.head, before.head);
  // En ny figur ændrer hovedet (vælgeren) og profilen, ikke bøgerne.
  const avatars = signatures(readerStats({ ...base, profiles: { hugo: { avatar: '🐲', updatedAt: T0 } } }, 'hugo'), { hugo: '🐲' });
  assert.notEqual(avatars.head, before.head);
  assert.notEqual(avatars.profile, before.profile);
  assert.equal(avatars.reading, before.reading);
  // En anden læser giver nye signaturer overalt.
  const other = signatures(readerStats(base, 'marie'), {});
  for (const part of Object.keys(before)) assert.notEqual(other[part], before[part], part);
});
