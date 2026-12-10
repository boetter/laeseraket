// En bedrift fejres kun, så længe den holder: et "Fortryd" lige efter en bog trækker de fejringer
// tilbage, bogen gav — og når familien når milepælen igen for alvor, kommer festen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { achievementKeys } from '../src/derive.js';
import { describeChange } from '../src/changes.js';
import { createBook, sanitizeState, stableUuid } from '../src/state.js';
import {
  achievementKey, actKeys, actMarks, owedAchievements, owedKeys, planCelebrations, reviseAct
} from '../src/ui/celebrate-plan.js';
import { expected, familyState } from '../fixtures/family.js';

const base = sanitizeState(structuredClone(familyState));
const stamp = '2026-12-09T12:00:00.000Z';
const bookFor = (reader, pages, title) => createBook({ title, author: '', pages, reader, emoji: '🤩', comment: '', date: '2026-12-09' }, stamp, stableUuid(`hold-${title}`));
const withBook = (state, book) => ({ ...state, books: [...state.books, book] });
const trashed = (state, id) => ({ ...state, books: state.books.map(book => (book.id === id ? { ...book, deletedAt: stamp, updatedAt: stamp } : book)) });
const plan = (before, after, local = true) => planCelebrations({ ...describeChange(before, after), local, news: true }, after);

// Alfred taster en bog på 350 sider: 10.023 sider, HALVVEJS, ny rang og medaljen "Tyk bog".
const crossing = bookFor('alfred', 350, 'Den store krokodille');
const crossed = withBook(base, crossing);

test('hver akt bærer nøglen til sin bedrift, skrevet som achievementKeys() skriver den', () => {
  const acts = plan(base, crossed);
  assert.deepEqual(acts.map(act => act.kind), ['milestone', 'rank', 'badge']);
  const holding = achievementKeys(crossed);
  for (const act of acts) {
    assert.ok(act.keys.length > 0, act.kind);
    for (const key of act.keys) assert.ok(holding.has(key), `${key} holder efter bogen`);
    for (const key of act.keys) assert.ok(!achievementKeys(base).has(key), `${key} holdt ikke før`);
  }
  assert.deepEqual(acts[0].keys, ['milestone:50']);
  assert.match(acts[1].keys[0], /^rank:alfred:\d+$/);
  assert.deepEqual(acts[2].keys, ['badge:alfred:big300']);
});

test('nøglerne: personligt mål er medaljen goal, præmien er milepælen 100', () => {
  const marie = { id: 'marie' };
  assert.equal(achievementKey({ type: 'milestone', mark: 100 }), 'milestone:100');
  assert.equal(achievementKey({ type: 'goal', reader: marie }), 'badge:marie:goal');
  assert.equal(achievementKey({ type: 'rank', reader: marie, rank: { level: 4 } }), 'rank:marie:4');
  assert.equal(achievementKey({ type: 'badge', reader: marie, badge: { id: 'books5' } }), 'badge:marie:books5');
});

test('Fortryd lige efter: HALVVEJS, rang og medalje holder ikke længere og trækkes tilbage', () => {
  const acts = plan(base, crossed);
  const undone = trashed(crossed, crossing.id);
  const holding = achievementKeys(undone);
  assert.deepEqual(acts.map(act => reviseAct(act, holding, undone)), [null, null, null]);
});

test('holder bedriften stadig, er akten præcis den samme', () => {
  const acts = plan(base, crossed);
  const holding = achievementKeys(crossed);
  for (const act of acts) assert.equal(reviseAct(act, holding, crossed), act);
});

test('nøgleløse akter (fx fra prøvebænken) står, som de er', () => {
  const act = { kind: 'milestone', mark: 50, title: 'HALVVEJS!' };
  assert.equal(reviseAct(act, new Set(), base), act);
  const news = { kind: 'news', text: 'x' };
  assert.equal(reviseAct(news, new Set(), base), news);
  assert.equal(reviseAct(null, new Set(), base), null);
});

test('en nyhed, hvis bøger alle er væk, droppes; har den nogle tilbage, får den nye ord', () => {
  const one = bookFor('hugo', 40, 'Bog fra iPad');
  const two = bookFor('marie', 60, 'Bog fra telefonen');
  const after = withBook(withBook(base, one), two);
  const [news] = plan(base, after, false);
  assert.equal(news.kind, 'news');
  assert.equal(news.text, '🚀 2 nye bøger fra Marie og Hugo · +100 sider');
  const lessState = trashed(after, two.id);
  const less = reviseAct(news, achievementKeys(lessState), lessState);
  assert.deepEqual(less.books, [one.id]);
  assert.equal(less.text, '🚀 Hugo har læst “Bog fra iPad” · +40 sider');
  const noneState = trashed(lessState, one.id);
  assert.equal(reviseAct(news, achievementKeys(noneState), noneState), null);
  assert.equal(reviseAct(news, achievementKeys(after), after), news, 'alle bøger er der stadig');
});

test('"… og N mere" tæller forfra og droppes ved nul', () => {
  const more = { kind: 'more', count: 3, text: 'x', keys: ['badge:hugo:a', 'badge:hugo:b', 'badge:hugo:c'] };
  const two = reviseAct(more, new Set(['badge:hugo:a', 'badge:hugo:c']), base);
  assert.deepEqual([two.count, two.keys, two.text], [2, ['badge:hugo:a', 'badge:hugo:c'], '… og 2 bedrifter mere. Se dem under Statistik.']);
  assert.equal(reviseAct(more, new Set(['badge:hugo:a', 'badge:hugo:b', 'badge:hugo:c']), base), more);
  assert.equal(reviseAct(more, new Set(), base), null);
});

test('et 75 %-banner, der ikke længere holder, bliver til HALVVEJS, hvis det stadig holder', () => {
  // En tastefejl på 6.000 sider krydser både 50 % og 75 %; rettet til 600 holder kun 50 %.
  const typo = bookFor('jacob', 6000, 'Tastefejl');
  const after = withBook(base, typo);
  const [act] = plan(base, after);
  assert.deepEqual([act.kind, act.mark, act.keys, act.lower], ['milestone', 75, ['milestone:75'], ['milestone:50']]);
  const fixed = { ...after, books: after.books.map(book => (book.id === typo.id ? { ...book, pages: 600 } : book)) };
  const revised = reviseAct(act, achievementKeys(fixed), fixed);
  assert.deepEqual(revised, { kind: 'milestone', mark: 50, pages: 10000, title: 'HALVVEJS!', text: '10.000 sider — halvdelen af rejsen er fløjet.', keys: ['milestone:50'] });
  const gone = trashed(after, typo.id);
  assert.equal(reviseAct(act, achievementKeys(gone), gone), null);
});

test('præmien, der ikke længere holder, kan blive til 75 % — eller forsvinde', () => {
  const prize = { kind: 'prize', prize: 'Jubiii!', keys: ['milestone:100'], lower: ['milestone:75', 'milestone:50'] };
  const seventyFive = reviseAct(prize, new Set(['milestone:25', 'milestone:50', 'milestone:75']), base);
  assert.deepEqual([seventyFive.kind, seventyFive.mark, seventyFive.lower], ['milestone', 75, ['milestone:50']]);
  assert.equal(reviseAct(prize, new Set(['milestone:25']), base), null);
  // En medalje har ingen reserve (rangens står i testene om rangtrin nedenfor).
  assert.equal(reviseAct({ kind: 'badge', keys: ['badge:hugo:books10'], lower: ['badge:hugo:books5'] }, new Set(['badge:hugo:books5']), base), null);
});

test('state.celebrated får de milepæle, akten fejrer, og som holder', () => {
  const act = { kind: 'milestone', mark: 75, keys: ['milestone:75'], lower: ['milestone:50'] };
  assert.deepEqual(actMarks(act, new Set(['milestone:50', 'milestone:75'])), [75, 50]);
  assert.deepEqual(actMarks({ kind: 'prize', keys: ['milestone:100'] }, new Set(['milestone:100'])), [100]);
  assert.deepEqual(actMarks({ kind: 'rank', keys: ['rank:hugo:3'] }, new Set(['rank:hugo:3'])), []);
  assert.deepEqual(actKeys({ kind: 'news', books: ['x'] }), []);
});

test('det skyldige: nøgle → var det enhedens egen bedrift; og det, der allerede ventede', () => {
  const acts = plan(base, crossed);
  const owed = owedKeys([{ act: acts[0], local: true }, { act: acts[2], local: false }, { act: { kind: 'news', books: ['x'] }, local: false }], { 'badge:hugo:books10': false });
  assert.deepEqual(owed, { 'badge:hugo:books10': false, 'milestone:50': true, 'badge:alfred:big300': false });
});

test('efter en genstart: det skyldige, der stadig holder, planlægges igen — resten er glemt', () => {
  const holding = achievementKeys(crossed);
  const groups = owedAchievements({ 'milestone:50': true, 'badge:alfred:big300': false, 'badge:marie:books10': true }, holding);
  assert.deepEqual(groups.map(group => group.local), [true, false], 'enhedens egne først');
  const [mine, theirs] = groups.map(group => planCelebrations({ local: group.local, news: true, added: [], achievements: group.achievements }, crossed));
  assert.deepEqual(mine.map(act => act.keys), [['milestone:50']], 'Maries medalje holder ikke og er glemt');
  assert.deepEqual(theirs.map(act => act.keys), [['badge:alfred:big300']]);
  assert.deepEqual(owedAchievements({ 'milestone:50': true }, achievementKeys(base)), [], 'efter et Fortryd er der intet at skylde');
  for (const junk of [null, undefined, [], 'x']) assert.deepEqual(owedAchievements(junk, holding), []);
});

test('ved familiens 9.673 sider: kun en bog over 10.000 giver HALVVEJS', () => {
  assert.equal(expected.total, 9673);
  assert.ok(!achievementKeys(base).has('milestone:50'));
  assert.ok(achievementKeys(crossed).has('milestone:50'));
});
