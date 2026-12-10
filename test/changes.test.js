import test from 'node:test';
import assert from 'node:assert/strict';
import { achievementKeys } from '../src/derive.js';
import { describeChange, mergeChanges } from '../src/changes.js';
import { applyOperation, createBook, sanitizeState } from '../src/state.js';
import { expected, familyState } from '../fixtures/family.js';

const stamp = '2026-12-09T10:00:00.000Z';
const book = (fields, id) => createBook({ title: 'Bog', author: '', pages: 100, reader: 'alfred', emoji: '🤩', comment: '', date: '2026-12-09', ...fields }, stamp, id);
const withBook = (state, entry) => applyOperation(state, { operationId: crypto.randomUUID(), type: 'upsert', createdAt: stamp, book: entry });
const ids = books => books.map(entry => entry.id);

test('describeChange: en ny bog flytter tallet og står som tilføjet', () => {
  const added = book({ title: 'Gummi-Tarzan', pages: 96 });
  const after = withBook(familyState, added);
  const change = describeChange(familyState, after);
  assert.equal(change.totalBefore, expected.total);
  assert.equal(change.totalAfter, expected.total + 96);
  assert.deepEqual(ids(change.added), [added.id]);
  assert.deepEqual(change.removed, []);
});

test('describeChange: en slettet bog står som fjernet, og en rettelse er hverken ny eller fjernet', () => {
  const victim = familyState.books.find(entry => !entry.deletedAt);
  const trashed = withBook(familyState, { ...victim, deletedAt: stamp, updatedAt: stamp });
  const gone = describeChange(familyState, trashed);
  assert.deepEqual(ids(gone.removed), [victim.id]);
  assert.deepEqual(gone.added, []);
  assert.equal(gone.totalAfter, expected.total - victim.pages);

  const edited = withBook(familyState, { ...victim, pages: victim.pages + 5, updatedAt: stamp });
  const change = describeChange(familyState, edited);
  assert.deepEqual([change.added, change.removed], [[], []]);
  assert.equal(change.totalAfter, expected.total + 5);
});

test('describeChange: ingen ændring giver ingen nyheder', () => {
  const change = describeChange(familyState, familyState);
  assert.equal(change.totalBefore, change.totalAfter);
  assert.deepEqual([change.added, change.removed, change.achievements], [[], [], []]);
});

test('describeChange: halvvejs-milepælen udløses af bogen, der krydser 10.000 sider', () => {
  const after = withBook(familyState, book({ title: 'Den uendelige historie', pages: 10_000 - expected.total, reader: 'alfred' }));
  const change = describeChange(familyState, after);
  assert.deepEqual(change.achievements.filter(event => event.type === 'milestone').map(event => event.mark), [50]);
});

test('describeChange: bedrifter, enheden allerede kender, fejres ikke igen', () => {
  const after = withBook(familyState, book({ title: 'Den uendelige historie', pages: 10_000 - expected.total }));
  const known = achievementKeys(after);
  assert.deepEqual(describeChange(familyState, after, known).achievements, []);
  // En helt ny enhed, der henter alt på én gang, kender intet — men appen beder så om ingen fejring.
  const everything = describeChange(sanitizeState({}), familyState, achievementKeys(sanitizeState({})));
  assert.ok(everything.achievements.length > 10);
  assert.equal(everything.added.length, expected.bookCount);
});

test('describeChange: færdigregnede nøgler før og efter giver det samme som tilstandene', () => {
  const after = withBook(familyState, book({ title: 'Den uendelige historie', pages: 10_000 - expected.total }));
  const fromKeys = describeChange(familyState, after, achievementKeys(familyState), achievementKeys(after));
  assert.deepEqual(fromKeys, describeChange(familyState, after));
  // Et "Fortryd" bagefter: intet nyt, og bedriften holder ikke længere.
  const undone = describeChange(after, familyState, achievementKeys(after), achievementKeys(familyState));
  assert.deepEqual(undone.achievements, []);
});

test('mergeChanges lægger flere ændringer sammen til én', () => {
  const first = book({ title: 'A', pages: 10 });
  const second = book({ title: 'B', pages: 20 });
  const one = withBook(familyState, first);
  const two = withBook(one, second);
  const merged = mergeChanges({ ...describeChange(familyState, one), local: true, news: true }, { ...describeChange(one, two), local: false, news: true });
  assert.equal(merged.totalBefore, expected.total);
  assert.equal(merged.totalAfter, expected.total + 30);
  assert.deepEqual(ids(merged.added), [first.id, second.id]);
  assert.equal(merged.local, true);
  assert.equal(merged.news, true);
});

test('mergeChanges: en bog, der kom og forsvandt igen undervejs, tæller ikke med', () => {
  const extra = book({ title: 'Fortrudt', pages: 50 });
  const one = withBook(familyState, extra);
  const two = withBook(one, { ...extra, deletedAt: '2026-12-09T10:00:01.000Z', updatedAt: '2026-12-09T10:00:01.000Z' });
  const merged = mergeChanges(describeChange(familyState, one), describeChange(one, two));
  assert.deepEqual([merged.added, merged.removed], [[], []]);
  assert.equal(merged.totalBefore, merged.totalAfter);

  // Slettet og gendannet: heller ikke en nyhed.
  const victim = familyState.books.find(entry => !entry.deletedAt);
  const gone = withBook(familyState, { ...victim, deletedAt: stamp, updatedAt: stamp });
  const back = withBook(gone, { ...victim, deletedAt: null, updatedAt: '2026-12-09T10:00:01.000Z' });
  const undone = mergeChanges(describeChange(familyState, gone), describeChange(gone, back));
  assert.deepEqual([undone.added, undone.removed], [[], []]);
});

test('mergeChanges tåler, at den ene side mangler', () => {
  const change = describeChange(familyState, familyState);
  assert.equal(mergeChanges(undefined, change), change);
  assert.equal(mergeChanges(change, null), change);
});

test('describeChange: en læser, der springer flere rangtrin, har de sprungne trin med som lower', () => {
  // Alfred har 329 sider; 3.500 mere giver Galaksekaptajn (7) — trin 3 til 6 er også nye.
  const after = withBook(familyState, book({ title: 'Tastefejl', pages: 3500 }));
  const rank = describeChange(familyState, after).achievements.find(item => item.type === 'rank');
  assert.deepEqual([rank.reader.id, rank.rank.level, rank.lower], ['alfred', 7, ['rank:alfred:6', 'rank:alfred:5', 'rank:alfred:4', 'rank:alfred:3']]);
  // Et trin, der regnes for kendt, er ikke nyt; ét trin ad gangen giver ingen lower.
  const known = new Set([...achievementKeys(familyState), 'rank:alfred:3']);
  assert.deepEqual(describeChange(familyState, after, known, achievementKeys(after)).achievements.find(item => item.type === 'rank').lower, ['rank:alfred:6', 'rank:alfred:5', 'rank:alfred:4']);
  const one = describeChange(familyState, withBook(familyState, book({ title: 'Rigtig', pages: 350 }))).achievements.find(item => item.type === 'rank');
  assert.deepEqual([one.rank.level, 'lower' in one], [3, false]);
});
