// En fejret bedrift, der forsvinder og kommer igen kort efter, er ikke nyt (trackLost i changes.js):
// en bog slettet ved et uheld og hentet med "Fortryd", et sidetal rettet ned og op igen, en hyldebog
// fjernet og sat tilbage. Barnet har set festen; den må ikke komme igen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { achievementKeys } from '../src/derive.js';
import { describeChange, REGAIN_GRACE_MS, trackLost } from '../src/changes.js';
import { createBook, createShelfItem, sanitizeState, stableUuid } from '../src/state.js';
import { planCelebrations } from '../src/ui/celebrate-plan.js';
import { familyState } from '../fixtures/family.js';

const stamp = '2026-12-09T12:00:00.000Z';
const base = sanitizeState(structuredClone(familyState));
const bookFor = (reader, pages, title) => createBook({ title, author: '', pages, reader, emoji: '🤩', comment: '', date: '2026-12-09' }, stamp, stableUuid(`regain-${title}`));
const withBook = (state, book) => ({ ...state, books: [...state.books.filter(entry => entry.id !== book.id), book] });
const trashed = (state, id) => ({ ...state, books: state.books.map(book => (book.id === id ? { ...book, deletedAt: stamp } : book)) });
const restored = (state, id) => ({ ...state, books: state.books.map(book => (book.id === id ? { ...book, deletedAt: null } : book)) });
const withPages = (state, id, pages) => ({ ...state, books: state.books.map(book => (book.id === id ? { ...book, pages } : book)) });
const MINUTE = 60_000;
const T0 = Date.parse('2026-12-10T08:00:00.000Z');

// Enheden, som main.js ser den: tilstand, bedrifter, lost (gemt som JSON, som i indstillingerne)
// og det, fejringerne skylder. step() giver de bedrifter, ændringen melder.
function device(state) {
  let keys = achievementKeys(state);
  let stored = '{}';
  let previous = state;
  return {
    step(next, { at, owed = new Set() }) {
      const current = achievementKeys(next);
      const { lost, quiet } = trackLost(JSON.parse(stored), keys, current, owed, at);
      stored = JSON.stringify(lost);
      const known = new Set([...keys, ...quiet]);
      const change = { ...describeChange(previous, next, known, current), local: true, news: true };
      keys = current;
      previous = next;
      return planCelebrations(change, next).flatMap(act => act.keys || []);
    },
    lost: () => JSON.parse(stored),
    // Siden lukkes og åbnes igen: kun det gemte følger med.
    reload() {
      const saved = stored;
      const fresh = device(previous);
      fresh.restore(saved);
      return fresh;
    },
    restore(saved) { stored = saved; },
    edit(change) { stored = JSON.stringify(change(JSON.parse(stored))); }
  };
}

const crossing = bookFor('alfred', 350, 'Den store krokodille');
const crossed = withBook(base, crossing);
const PARTY = ['milestone:50', 'rank:alfred:3', 'badge:alfred:big300'];

test('fejret, slettet ved et uheld og hentet med Fortryd: ingen fest igen', () => {
  const here = device(base);
  assert.deepEqual(here.step(crossed, { at: T0 }), PARTY, 'den rigtige krydsning fejres');
  // Festen er vist til ende: intet skyldes, så bedrifterne huskes, idet de forsvinder.
  assert.deepEqual(here.step(trashed(crossed, crossing.id), { at: T0 + MINUTE }), []);
  assert.deepEqual(Object.keys(here.lost()).sort(), [...PARTY].sort());
  assert.ok(Object.values(here.lost()).every(at => at === T0 + MINUTE));
  assert.deepEqual(here.step(crossed, { at: T0 + 2 * MINUTE }), [], 'Fortryd er ikke en ny bedrift');
  assert.deepEqual(here.lost(), {}, 'posterne er brugt');
  // Og igen: hvert "slet og fortryd" er lige så stille.
  here.step(trashed(crossed, crossing.id), { at: T0 + 3 * MINUTE });
  assert.deepEqual(here.step(crossed, { at: T0 + 4 * MINUTE }), []);
});

test('sidetallet rettet ned og op igen: ingen fest igen', () => {
  const here = device(base);
  here.step(crossed, { at: T0 });
  assert.deepEqual(here.step(withPages(crossed, crossing.id, 35), { at: T0 + MINUTE }), []);
  assert.deepEqual(here.step(crossed, { at: T0 + 2 * MINUTE }), []);
});

test('en hyldebog, der gav "Stjernekigger", fjernes og sættes tilbage: ingen medalje igen', () => {
  const items = ['A', 'B', 'C'].map(title => createShelfItem({ reader: 'marie', status: 'wish', title: `Ønske ${title}`, author: '', pages: 100 }, stamp));
  const two = { ...base, shelf: items.slice(0, 2) };
  const three = { ...base, shelf: items };
  const here = device(two);
  assert.deepEqual(here.step(three, { at: T0 }), ['badge:marie:shelf3']);
  const removed = { ...three, shelf: items.map((item, index) => (index === 2 ? { ...item, deletedAt: stamp } : item)) };
  assert.deepEqual(here.step(removed, { at: T0 + MINUTE }), []);
  assert.deepEqual(here.step(three, { at: T0 + 2 * MINUTE }), []);
});

test('Fortryd, mens festen stadig venter eller står på skærmen: intet huskes, den rigtige bog fejres', () => {
  const here = device(base);
  here.step(crossed, { at: T0 });
  // Banneret står fremme, rang og medalje står i kø: alt skyldes stadig.
  assert.deepEqual(here.step(trashed(crossed, crossing.id), { at: T0 + 1000, owed: new Set(PARTY) }), []);
  assert.deepEqual(here.lost(), {}, 'trukket tilbage, ikke fejret');
  assert.deepEqual(here.step(crossed, { at: T0 + 2000 }), PARTY, 'samme bog igen: festen kommer én gang');
});

test('kom bedriften tilbage efter mere end ti minutter, har familien nået den igen for alvor', () => {
  const here = device(base);
  here.step(crossed, { at: T0 });
  here.step(trashed(crossed, crossing.id), { at: T0 });
  assert.deepEqual(here.step(crossed, { at: T0 + REGAIN_GRACE_MS }), PARTY);
  assert.deepEqual(here.lost(), {});
  // Lige inden for fristen er det stadig ikke nyt.
  here.step(trashed(crossed, crossing.id), { at: T0 + REGAIN_GRACE_MS });
  assert.deepEqual(here.step(crossed, { at: T0 + 2 * REGAIN_GRACE_MS - 1 }), []);
});

test('et ur, der er gået baglæns, tæller som inden for fristen', () => {
  const here = device(base);
  here.step(crossed, { at: T0 });
  here.step(trashed(crossed, crossing.id), { at: T0 });
  assert.deepEqual(here.step(crossed, { at: T0 - 9 * MINUTE }), []);
});

test('et tidspunkt mere end én frist ude i fremtiden er skrald: det ryger og holder intet tavst', () => {
  // Uret gik et døgn for stærkt, da bogen blev slettet; to timer efter er det rettet.
  const here = device(base);
  here.step(crossed, { at: T0 });
  here.step(trashed(crossed, crossing.id), { at: T0 + 24 * 60 * MINUTE });
  assert.deepEqual(here.step(crossed, { at: T0 + 2 * 60 * MINUTE }), PARTY, 'den rigtige krydsning fejres');
  // Grænsen: lige til én frist frem tæller som for nylig — ét millisekund mere gør ikke.
  const back = new Set(['milestone:50']);
  assert.deepEqual([...trackLost({ 'milestone:50': T0 + REGAIN_GRACE_MS }, new Set(), back, new Set(), T0).quiet], ['milestone:50']);
  assert.deepEqual([...trackLost({ 'milestone:50': T0 + REGAIN_GRACE_MS + 1 }, new Set(), back, new Set(), T0).quiet], []);
  // Og den ryger, næste gang indstillingen skrives — også en ødelagt værdi som 1e308.
  const stored = { 'milestone:50': 1e308, 'badge:alfred:big300': T0 + 3 * REGAIN_GRACE_MS, 'rank:alfred:3': T0 + MINUTE };
  assert.deepEqual(trackLost(stored, new Set(), new Set(), new Set(), T0).lost, { 'rank:alfred:3': T0 + MINUTE });
});

test('ændringer fra en anden enhed: sletningen i én synk og Fortryd i den næste — eller begge i samme', () => {
  const here = device(base);
  here.step(crossed, { at: T0 });
  // To synk: hver for sig.
  assert.deepEqual(here.step(trashed(crossed, crossing.id), { at: T0 + MINUTE }), []);
  assert.deepEqual(here.step(restored(trashed(crossed, crossing.id), crossing.id), { at: T0 + 2 * MINUTE }), []);
  // Én synk: tilstanden før og efter har begge bogen, så intet forsvinder og intet kommer til.
  assert.deepEqual(here.step(restored(crossed, crossing.id), { at: T0 + 3 * MINUTE }), []);
  assert.deepEqual(here.lost(), {});
});

test('en genindlæsning mellem tab og genkomst ændrer ikke noget', () => {
  let here = device(base);
  here.step(crossed, { at: T0 });
  here.step(trashed(crossed, crossing.id), { at: T0 + MINUTE });
  here = here.reload();
  assert.deepEqual(here.step(crossed, { at: T0 + 2 * MINUTE }), []);
  // Og når den gemte post er ældre end fristen, fejres det.
  here.step(trashed(crossed, crossing.id), { at: T0 + 3 * MINUTE });
  here = here.reload();
  here.edit(lost => Object.fromEntries(Object.keys(lost).map(key => [key, T0 - REGAIN_GRACE_MS])));
  assert.deepEqual(here.step(crossed, { at: T0 + 4 * MINUTE }), PARTY);
});

test('en rang, der falder to trin og kommer igen: kun det, der ikke var fejret, er nyt', () => {
  const before = new Set(['rank:alfred:1', 'rank:alfred:2', 'rank:alfred:3']);
  const fell = new Set(['rank:alfred:1']);
  // Rang 3 stod i kø (skyldes); rang 2 var gammelt nyt.
  const { lost } = trackLost({}, before, fell, new Set(['rank:alfred:3']), T0);
  assert.deepEqual(lost, { 'rank:alfred:2': T0 });
  const { quiet } = trackLost(lost, fell, before, new Set(), T0 + MINUTE);
  assert.deepEqual([...quiet], ['rank:alfred:2']);
});

test('gamle, ukendte og ulæselige poster ryger, når indstillingen gemmes igen', () => {
  // Som det kan stå i lageret: også en nøgle som "__proto__".
  const stored = Object.assign(JSON.parse(`{"__proto__": ${T0}}`), { 'milestone:50': T0 - REGAIN_GRACE_MS, 'badge:hugo:books5': T0 - MINUTE, 'rank:hugo:2': 'i går', 'x:y': T0, 'badge:marie:goal': T0 + 5 * MINUTE });
  const { lost, quiet } = trackLost(stored, new Set(), new Set(), new Set(), T0);
  assert.deepEqual(lost, { 'badge:hugo:books5': T0 - MINUTE, 'badge:marie:goal': T0 + 5 * MINUTE });
  assert.deepEqual([...quiet], []);
  for (const junk of [null, undefined, [], 'tekst', 7]) {
    assert.deepEqual(trackLost(junk, new Set(['milestone:25']), new Set(), new Set(), T0).lost, { 'milestone:25': T0 });
  }
});

test('trackLost ændrer ikke det, den får', () => {
  const stored = Object.freeze({ 'milestone:50': T0 });
  const before = new Set(['milestone:25']);
  const after = new Set(['milestone:25', 'milestone:50']);
  const { lost, quiet } = trackLost(stored, before, after, new Set(), T0 + 1);
  assert.deepEqual([lost, [...quiet]], [{}, ['milestone:50']]);
  assert.deepEqual([...before], ['milestone:25']);
  assert.deepEqual(stored, { 'milestone:50': T0 });
});
