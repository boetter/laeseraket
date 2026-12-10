// En tastefejl, der løfter en læser flere rangtrin på én gang: fejringen af det højeste trin står
// også for de trin, der blev sprunget over (lower). Så huskes de ikke som fejret, når fejringen
// trækkes tilbage, og den kan blive til det højeste trin, der stadig holder. Og når noget er trukket
// tilbage, planlægges resten af køen, som var det planlagt alene (replanQueue).
import test from 'node:test';
import assert from 'node:assert/strict';
import { achievementKeys } from '../src/derive.js';
import { describeChange, mergeChanges, trackLost } from '../src/changes.js';
import { createBook, sanitizeState, stableUuid } from '../src/state.js';
import {
  actKeys, owedAchievements, owedKeys, planCelebrations, replanQueue, reviseAct, withSpotlights
} from '../src/ui/celebrate-plan.js';
import { familyState } from '../fixtures/family.js';

const base = sanitizeState(structuredClone(familyState));
const stamp = '2026-12-09T12:00:00.000Z';
const bookFor = (reader, pages, title) => createBook({ title, author: '', pages, reader, emoji: '🤩', comment: '', date: '2026-12-09' }, stamp, stableUuid(`ranks-${title}`));
const withBook = (state, book) => ({ ...state, books: [...state.books.filter(entry => entry.id !== book.id), book] });
const withPages = (state, id, pages) => ({ ...state, books: state.books.map(book => (book.id === id ? { ...book, pages } : book)) });
const trashed = (state, id) => ({ ...state, books: state.books.map(book => (book.id === id ? { ...book, deletedAt: stamp } : book)) });
const change = (before, after, local = true, known = achievementKeys(before)) => ({ ...describeChange(before, after, known, achievementKeys(after)), local, news: true });
const plan = (before, after, local = true) => withSpotlights(planCelebrations(change(before, after, local), after));
const summary = acts => acts.map(act => [act.kind, act.keys, act.lower, act.spotlight]);
const T0 = Date.parse('2026-12-10T08:00:00.000Z');

// Alfred har 329 sider (Stjernespejder). En tastefejl på 3.500 sider giver 3.829: Galaksekaptajn.
const typo = bookFor('alfred', 3500, 'Tastefejl');
const typoState = withBook(base, typo);
const SKIPPED = ['rank:alfred:6', 'rank:alfred:5', 'rank:alfred:4', 'rank:alfred:3'];
const rankOf = acts => acts.find(act => act.kind === 'rank');

test('tastefejlen: rangen for det højeste trin står også for de trin, der blev sprunget over', () => {
  const act = rankOf(plan(base, typoState));
  assert.deepEqual([act.keys, act.lower, act.rank.title], [['rank:alfred:7'], SKIPPED, 'Galaksekaptajn']);
  assert.deepEqual(actKeys(act), ['rank:alfred:7', ...SKIPPED]);
  // De skyldes, mens akten venter: owedKeys gemmer dem alle.
  assert.deepEqual(Object.keys(owedKeys([{ act, local: true }])), ['rank:alfred:7', ...SKIPPED]);
  // Et trin, der allerede var kendt (fx kommet tilbage inden for fristen), er ikke nyt.
  const known = new Set([...achievementKeys(base), 'rank:alfred:3']);
  assert.deepEqual(rankOf(planCelebrations(change(base, typoState, true, known), typoState)).lower, SKIPPED.slice(0, 3));
  // Ét trin ad gangen: ingen lower, akten er som før.
  const one = rankOf(plan(base, withBook(base, bookFor('alfred', 350, 'Den rigtige bog'))));
  assert.deepEqual([one.keys, 'lower' in one], [['rank:alfred:3'], false]);
});

test('to ændringer lagt sammen: den højeste rang står for alle trin fra dem begge', () => {
  const first = bookFor('alfred', 350, 'Først');
  const middle = withBook(base, first);
  const last = withBook(middle, bookFor('alfred', 3500, 'Så'));
  const merged = mergeChanges(change(base, middle), change(middle, last));
  assert.deepEqual(rankOf(planCelebrations(merged, last)).lower, SKIPPED);
});

test('rettet med "Redigér" til 350 sider: akten bliver til Månepilot — og beholder sit rampelys', () => {
  const act = rankOf(plan(base, typoState));
  assert.equal(act.spotlight, true);
  const fixed = withPages(typoState, typo.id, 350);
  const revised = reviseAct(act, achievementKeys(fixed), fixed);
  assert.deepEqual([revised.kind, revised.keys, 'lower' in revised, revised.rank.title, revised.reader.id, revised.spotlight], ['rank', ['rank:alfred:3'], false, 'Månepilot', 'alfred', true]);
  // Rettet til 1.100 sider: Raketfører, der stadig står for Månepilot under sig.
  const partly = withPages(typoState, typo.id, 1100);
  const raket = reviseAct(act, achievementKeys(partly), partly);
  assert.deepEqual([raket.keys, raket.lower, raket.rank.title], [['rank:alfred:4'], ['rank:alfred:3'], 'Raketfører']);
  // Fortryd: intet holder, og akten trækkes tilbage.
  const undone = trashed(typoState, typo.id);
  assert.equal(reviseAct(act, achievementKeys(undone), undone), null);
});

test('Fortryd, mens rangen venter: de sprungne trin huskes ikke som fejret, og den rigtige bog giver Månepilot', () => {
  const act = rankOf(plan(base, typoState));
  const undone = trashed(typoState, typo.id);
  const { lost } = trackLost({}, achievementKeys(typoState), achievementKeys(undone), new Set(actKeys(act)), T0);
  assert.deepEqual(Object.keys(lost).filter(key => key.startsWith('rank:')), []);
  const real = withBook(undone, bookFor('alfred', 350, 'Den rigtige bog'));
  const { quiet } = trackLost(lost, achievementKeys(undone), achievementKeys(real), new Set(), T0 + 60_000);
  const known = new Set([...achievementKeys(undone), ...quiet]);
  const again = rankOf(planCelebrations(change(undone, real, true, known), real));
  assert.equal(again.rank.title, 'Månepilot');
});

test('vist til ende: alle aktens trin er fejret og huskes, når de forsvinder', () => {
  const undone = trashed(typoState, typo.id);
  const { lost } = trackLost({}, achievementKeys(typoState), achievementKeys(undone), new Set(), T0);
  assert.ok(SKIPPED.every(key => lost[key] === T0));
  assert.equal(lost['rank:alfred:7'], T0);
});

test('genindlæst: det gemte skyldige planlægger den samme rangakt igen', () => {
  const act = rankOf(planCelebrations(change(base, typoState), typoState));
  assert.deepEqual(act.lower, SKIPPED);
  const owed = owedKeys([{ act, local: true }]);
  const [group] = owedAchievements(JSON.parse(JSON.stringify(owed)), achievementKeys(typoState));
  assert.equal(group.local, true);
  assert.deepEqual(rankOf(planCelebrations({ local: true, news: true, added: [], achievements: group.achievements }, typoState)), act);
});

test('"… og N mere" med en rang, der ikke længere holder, tæller det højeste lavere trin, der gør', () => {
  const more = { kind: 'more', count: 2, text: 'x', keys: ['badge:hugo:books5', 'rank:alfred:7'], lower: SKIPPED };
  const revised = reviseAct(more, new Set(['badge:hugo:books5', 'rank:alfred:3']), base);
  assert.deepEqual([revised.count, revised.keys, 'lower' in revised], [2, ['badge:hugo:books5', 'rank:alfred:3'], false]);
  const partly = reviseAct(more, new Set(['rank:alfred:3', 'rank:alfred:4']), base);
  assert.deepEqual([partly.count, partly.keys, partly.lower], [1, ['rank:alfred:4'], ['rank:alfred:3']]);
  assert.equal(reviseAct(more, new Set(), base), null);
});

/* ---------- replanQueue ---------- */

const entries = (acts, local = true) => acts.map(act => ({ act, local, fixed: false }));
const revisedQueue = (queue, state) => {
  const holding = achievementKeys(state);
  return queue.map(entry => ({ ...entry, act: reviseAct(entry.act, holding, state) })).filter(entry => entry.act);
};

test('tastefejlen rettet til 350, mens HALVVEJS står: Månepilot og "Tyk bog" bliver hele akter, ikke "… og 1 mere"', () => {
  const [banner, ...waiting] = plan(base, typoState);
  assert.equal(banner.kind, 'milestone');
  assert.deepEqual(waiting.map(act => act.kind), ['rank', 'badge', 'badge', 'more']);
  const fixed = withPages(typoState, typo.id, 350);
  const kept = revisedQueue(entries(waiting), fixed);
  assert.deepEqual(kept.map(entry => entry.act.kind), ['rank', 'more'], 'uden ny plan stod "Tyk bog" kun i "… og 1 mere"');
  const queue = replanQueue(kept, achievementKeys(fixed), fixed);
  assert.deepEqual(queue.map(entry => [entry.act.kind, entry.act.keys, entry.act.spotlight, entry.local]), [
    ['rank', ['rank:alfred:3'], true, true],
    ['badge', ['badge:alfred:big300'], true, true]
  ]);
  // Som drejebogen ville have planlagt netop de to bedrifter.
  const alone = withSpotlights(planCelebrations({ local: true, news: true, added: [], achievements: owedAchievements({ 'rank:alfred:3': true, 'badge:alfred:big300': true }, achievementKeys(fixed))[0].achievements }, fixed));
  assert.deepEqual(queue.map(entry => entry.act), alone);
});

test('nyheder og prøvebænkens akter bliver på deres pladser; enhedens egne bedrifter først', () => {
  const news = { act: { kind: 'news', text: 'n', books: ['x'] }, local: false, fixed: false };
  const bench = { act: { kind: 'milestone', mark: 50, title: 'HALVVEJS!' }, local: true, fixed: true };
  const theirs = { act: { kind: 'more', count: 2, text: 'x', keys: ['badge:hugo:books5', 'badge:marie:books10'] }, local: false, fixed: false };
  const mine = { act: { kind: 'badge', keys: ['badge:jacob:books5'], reader: { id: 'jacob' } }, local: true, fixed: false };
  const holding = new Set(['badge:hugo:books5', 'badge:marie:books10', 'badge:jacob:books5']);
  const queue = replanQueue([news, theirs, bench, mine], holding, base);
  assert.equal(queue[0], news);
  assert.equal(queue[2], bench);
  assert.deepEqual(queue.filter(entry => !entry.fixed && entry.act.kind !== 'news').map(entry => [entry.act.keys[0], entry.local]), [
    ['badge:jacob:books5', true], ['badge:marie:books10', false], ['badge:hugo:books5', false]
  ]);
  assert.equal(queue.length, 5, 'den ekstra akt kommer efter den sidste gamle plads');
  assert.equal(queue[4].act.keys[0], 'badge:hugo:books5');
});

test('loftet gælder også en ny plan: højst fire hele akter, resten i "… og N mere"', () => {
  const keys = ['badge:hugo:books5', 'badge:marie:books5', 'badge:jacob:books5', 'badge:alfred:books5', 'badge:hugo:books10'];
  const queue = replanQueue([{ act: { kind: 'more', count: 5, text: 'x', keys }, local: true, fixed: false }], new Set(keys), base);
  assert.deepEqual(queue.map(entry => entry.act.kind), ['badge', 'badge', 'badge', 'badge', 'more']);
  assert.deepEqual(queue.map(entry => entry.act.spotlight), [true, true, false, false, undefined]);
});

test('holder intet længere, forsvinder de ventende akter; resten står, og intet ændres i det givne', () => {
  const news = { act: { kind: 'news', text: 'n', books: ['x'] }, local: false, fixed: false };
  const waiting = entries(plan(base, typoState));
  const before = JSON.stringify(waiting);
  assert.deepEqual(replanQueue([...waiting, news], achievementKeys(base), base), [news]);
  assert.equal(JSON.stringify(waiting), before);
});
