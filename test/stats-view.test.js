import test from 'node:test';
import assert from 'node:assert/strict';
import { BADGES, GOAL, RANKS, READERS } from '../src/config.js';
import { familyStats, milestones, monthlyPages, pace, readerStats } from '../src/derive.js';
import { sanitizeState } from '../src/state.js';
import { badgeProgressText, chartSummary, compactNumber, ladderSteps, milestoneSteps, nextRankText, paceSentence, planMonths, raceOrder, raceShare } from '../src/ui/stats-text.js';
import { familyState } from '../fixtures/family.js';

const family = () => sanitizeState(structuredClone(familyState));
const badge = (id, current, earned = false) => {
  const base = BADGES.find(entry => entry.id === id);
  const targets = { first: 1, books5: 5, books10: 10, pages1000: 1000, pages2500: 2500, goal: 5000, big300: 300, big500: 500, bookworm: 3, shelf3: 3, finisher: 1, bonus: 7500 };
  return { ...base, earned, progress: { current, target: targets[id] } };
};

test('compactNumber forkorter kun tal med fire cifre eller flere', () => {
  assert.equal(compactNumber(0), '0');
  assert.equal(compactNumber(596), '596');
  assert.equal(compactNumber(999), '999');
  assert.equal(compactNumber(1000), '1k');
  assert.equal(compactNumber(1212), '1,2k');
  assert.equal(compactNumber(1791), '1,8k');
  assert.equal(compactNumber(2001), '2k');
  assert.equal(compactNumber(9950), '10k');
  assert.equal(compactNumber(12345), '12,3k');
  assert.equal(compactNumber(-5), '0');
  assert.equal(compactNumber(Number.NaN), '0');
});

test('badgeProgressText: opnåede medaljer siger det samme for alle tolv', () => {
  for (const { id } of BADGES) assert.equal(badgeProgressText(badge(id, 1, true)), 'Opnået! 🎉', id);
});

test('badgeProgressText: ikke-opnåede medaljer siger, hvor langt man er', () => {
  const cases = {
    first: [0, '0 af 1 bog'],
    books5: [3, '3 af 5 bøger'],
    books10: [7, '7 af 10 bøger'],
    pages1000: [740, '740 af 1.000 sider — 260 sider tilbage'],
    pages2500: [1744, '1.744 af 2.500 sider — 756 sider tilbage'],
    goal: [4851, '4.851 af 5.000 sider — 149 sider tilbage'],
    bonus: [2749, '2.749 af 7.500 sider — 4.751 sider tilbage'],
    big300: [280, 'Din tykkeste bog har 280 sider. Find en på 300 sider eller mere'],
    big500: [0, 'Ingen bøger endnu. Find en på 500 sider eller mere'],
    bookworm: [2, '2 af 3 bøger på én måned'],
    shelf3: [1, '1 af 3 bøger på din boghylde'],
    finisher: [0, 'Læs en bog færdig, som står på din boghylde']
  };
  assert.deepEqual(Object.keys(cases).sort(), BADGES.map(entry => entry.id).sort(), 'alle tolv medaljer er dækket');
  for (const [id, [current, text]] of Object.entries(cases)) assert.equal(badgeProgressText(badge(id, current)), text, id);
});

test('badgeProgressText passer til de rigtige medaljer fra readerStats', () => {
  const stats = readerStats(family(), 'alfred');
  for (const entry of stats.badges) assert.ok(badgeProgressText(entry).length > 3, entry.id);
  assert.equal(badgeProgressText(stats.badges.find(entry => entry.id === 'first')), 'Opnået! 🎉');
});

test('planMonths: skalaen er den største måned eller planen, og fremtiden er tom', () => {
  const months = monthlyPages(family());
  const plan = planMonths(months, '2026-12');
  const top = Math.max(GOAL / 12, ...months.map(month => month.pages));
  assert.equal(plan.columns.length, 12);
  assert.equal(Math.max(...plan.columns.map(column => column.share)), months.some(month => month.pages >= GOAL / 12) ? 1 : Math.max(...months.map(month => month.pages)) / top);
  assert.equal(plan.planShare, (GOAL / 12) / top);
  assert.deepEqual(plan.columns.map(column => column.when), ['past', 'past', 'past', 'past', 'now', 'future', 'future', 'future', 'future', 'future', 'future', 'future']);
  for (const column of plan.columns) {
    assert.deepEqual(column.blocks.map(block => block.reader), READERS.map(reader => reader.id).filter(id => months.find(month => month.key === column.key).byReader[id] > 0));
    if (column.blocks.length) assert.ok(Math.abs(column.blocks.reduce((sum, block) => sum + block.share, 0) - 1) < 1e-9);
  }
});

test('planMonths: uden bøger fylder planen hele højden', () => {
  const plan = planMonths(monthlyPages(sanitizeState({})), '2026-09');
  assert.equal(plan.planShare, 1);
  assert.ok(plan.columns.every(column => column.share === 0 && column.blocks.length === 0));
});

test('chartSummary nævner måneder til og med i dag og planen', () => {
  const months = monthlyPages(family());
  const text = chartSummary(months, '2026-12');
  assert.match(text, /^Sider pr\. måned\. August: [\d.]+ sider\./);
  assert.match(text, /December: [\d.]+ sider\./);
  assert.doesNotMatch(text, /Januar/);
  assert.match(text, /Planen er 1\.667 sider om måneden\.$/);
});

test('raceOrder: flest sider først, lige mange i familiens rækkefølge', () => {
  const state = family();
  const ordered = raceOrder(READERS.map(reader => readerStats(state, reader.id)));
  assert.deepEqual(ordered.map(stats => stats.reader.id), ['hugo', 'jacob', 'marie', 'alfred']);
  const empty = raceOrder(READERS.map(reader => readerStats(sanitizeState({}), reader.id)));
  assert.deepEqual(empty.map(stats => stats.reader.id), READERS.map(reader => reader.id));
  assert.equal(raceShare(1744), 1744 / 5000);
  assert.equal(raceShare(7000), 1);
  assert.equal(raceShare(-3), 0);
});

test('ladderSteps sætter læserne på deres trin og dæmper de trin, ingen har nået', () => {
  const steps = ladderSteps([{ id: 'hugo', level: 7 }, { id: 'jacob', level: 6 }, { id: 'alfred', level: 2 }, { id: 'marie', level: 4 }]);
  assert.equal(steps.length, RANKS.length);
  assert.deepEqual(steps.find(step => step.level === 7).holders, ['hugo']);
  assert.deepEqual(steps.filter(step => step.reached).map(step => step.level), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(steps.find(step => step.level === 3).holders, []);
});

test('nextRankText fortæller, hvor langt der er til næste trin', () => {
  const state = family();
  assert.equal(nextRankText('Hugo', readerStats(state, 'hugo')), 'Hugo: 149 sider til Rumhelt');
  assert.equal(nextRankText('Hugo', { nextRank: null }), 'Hugo er Univers-legende! 🌌');
});

test('paceSentence: foran, bagud, præcis og i mål', () => {
  assert.equal(paceSentence(9673, { diff: 2507, daily: 45 }), 'I er 2.507 sider foran planen');
  assert.equal(paceSentence(5000, { diff: -1200, daily: 63 }), 'I er 1.200 sider efter planen — ≈ 63 sider om dagen bringer jer i mål');
  assert.equal(paceSentence(5000, { diff: -1, daily: 63 }), 'I er 1 side efter planen — ≈ 63 sider om dagen bringer jer i mål');
  assert.match(paceSentence(5000, { diff: 0, daily: 50 }), /følger planen/);
  assert.equal(paceSentence(20000, { diff: 100, daily: 0 }), 'I har nået målet på 20.000 sider! 🎉');
  const real = pace(familyStats(family()).total, new Date('2026-12-09T12:00:00'));
  assert.match(paceSentence(9673, real), /foran planen$/);
});

test('milestoneSteps markerer den næste milepæl med sider tilbage', () => {
  const steps = milestoneSteps(milestones(9673), 9673);
  assert.deepEqual(steps.map(step => [step.reached, step.next]), [[true, false], [false, true], [false, false], [false, false]]);
  assert.equal(steps[1].remaining, 327);
  assert.ok(milestoneSteps(milestones(20000), 20000).every(step => step.reached && !step.next));
});
