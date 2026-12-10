// Tallene i ord: "1 side", aldrig "1 sider"; procenten rundes ned, så "50 %" og "100 % af målet"
// først står der, når familien er nået dertil; og "Dag N af 365" skifter ved midnat hele året.
// Testene kører i dansk tid, så sommer- og vintertid er med.
process.env.TZ = 'Europe/Copenhagen';

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { GOAL, RANKS } from '../src/config.js';
import { pace } from '../src/derive.js';
import { badgeProgressText } from '../src/ui/badge-text.js';
import { heroChips, heroSub, logCount, percentText, remainingPages } from '../src/ui/home-logic.js';
import { rankLine } from '../src/ui/shelf-words.js';
import { milestoneSteps, nextRankText, paceSentence } from '../src/ui/stats-text.js';

const root = path.resolve(import.meta.dirname, '..');

test('procenten rundes ned til én decimal', () => {
  assert.equal(percentText(9999), '49,9');
  assert.equal(percentText(10000), '50');
  assert.equal(percentText(19990), '99,9');
  assert.equal(percentText(19999), '99,9');
  assert.equal(percentText(GOAL), '100');
  assert.equal(percentText(9673), '48,3');
  assert.equal(percentText(0), '0');
  assert.equal(heroSub(19999), '19.999 af 20.000 sider · 99,9 % af målet');
  assert.equal(heroSub(9990), '9.990 af 20.000 sider · 49,9 % af målet');
  // Kommatal i JavaScript må ikke snyde: 0,1 % af 20.000 er præcis 20 sider.
  for (let total = 0; total <= GOAL; total += 1) {
    const shown = Number(percentText(total).replace(',', '.'));
    assert.ok(shown * GOAL / 100 <= total + 1e-9, `${total} viser ${shown} %`);
  }
});

test('én side hedder "1 side" i alle tallene', () => {
  const date = new Date('2026-12-09T12:00:00');
  const plan = pace(0, date);
  const ahead = heroChips(Math.ceil(GOAL * plan.share) + 1, { readingCount: 1, pagesInProgress: 1 }, date);
  assert.equal(ahead[0].text, '1 side foran planen');
  assert.equal(ahead[3].text, '📖 1 side på vej i 1 bog');
  const behind = heroChips(Math.ceil(GOAL * plan.share) - 1, { readingCount: 0, pagesInProgress: 0 }, date);
  assert.equal(behind[0].text, '1 side efter planen');
  const lastDay = new Date('2027-07-31T12:00:00');
  assert.equal(heroChips(GOAL - 1, { readingCount: 0, pagesInProgress: 0 }, lastDay)[2].text, '≈ 1 side om dagen herfra');
  assert.equal(remainingPages(GOAL - 1), '1 side');
  assert.equal(logCount(1, 1), '1 bog · 1 side');
  assert.equal(logCount(2, 300), '2 bøger · 300 sider');

  const rumhelt = RANKS.find(rank => rank.id === 'rumhelt');
  const kaptajn = RANKS.find(rank => rank.id === 'galaksekaptajn');
  const line = rankLine({ pages: 1, rank: kaptajn, nextRank: { ...rumhelt, remaining: 1 } });
  assert.equal(line.label, '1 side til Rumhelt · 1 side læst');

  assert.equal(nextRankText('Hugo', { nextRank: { remaining: 1, title: 'Stjernespejder' } }), 'Hugo: 1 side til Stjernespejder');
  assert.equal(nextRankText('Hugo', { nextRank: { remaining: 2, title: 'Stjernespejder' } }), 'Hugo: 2 sider til Stjernespejder');
  assert.equal(paceSentence(GOAL - 1, { diff: -3, daily: 1 }), 'I er 3 sider efter planen — ≈ 1 side om dagen bringer jer i mål');
  assert.equal(paceSentence(GOAL - 1, { diff: 0, daily: 1 }), 'I følger planen helt præcist — ≈ 1 side om dagen bringer jer i mål');

  const progress = (id, current, target) => ({ id, earned: false, progress: { current, target } });
  assert.equal(badgeProgressText(progress('pages1000', 999, 1000)), '999 af 1.000 sider — 1 side tilbage');
  assert.equal(badgeProgressText(progress('big300', 1, 300)), 'Din tykkeste bog har 1 side. Find en på 300 sider eller mere');

  const [step] = milestoneSteps([{ pages: 5000, reached: false }], 4999);
  assert.equal(step.remaining, 1);
});

// Et groft net under resten: ingen tekst i brugerfladen sætter et variabelt tal foran "sider"
// uden plural(). Faste tal (målet, en rangs grænse) er altid mange og må gerne stå direkte.
test('ingen "${fmt(n)} sider" med et tal, der kan være 1', () => {
  const offenders = [];
  for (const name of readdirSync(path.join(root, 'src/ui'))) {
    const lines = readFileSync(path.join(root, 'src/ui', name), 'utf8').split('\n');
    lines.forEach((line, index) => {
      for (const match of line.matchAll(/\$\{fmt\(([^)]*)\)\} sider/g)) {
        if (!/^(GOAL|PERSON_GOAL|PLAN|plan\.plan|step\.min|step\.pages|target)$/.test(match[1])) offenders.push(`src/ui/${name}:${index + 1} ${match[0]}`);
      }
    });
  }
  assert.deepEqual(offenders, []);
});

test('"Dag N af 365" skifter ved midnat — også i vintertid', () => {
  const day = stamp => pace(0, new Date(stamp)).day;
  assert.equal(day('2026-08-01T00:00:00'), 1);
  assert.equal(day('2026-08-01T23:59:59'), 1);
  assert.equal(day('2026-08-02T00:00:00'), 2);
  // Vintertid (UTC+1): før skiftede dagen kl. 23.
  assert.equal(day('2026-12-09T22:59:00'), 131);
  assert.equal(day('2026-12-09T23:00:00'), 131);
  assert.equal(day('2026-12-09T23:59:59'), 131);
  assert.equal(day('2026-12-10T00:00:00'), 132);
  // Om natten, hvor uret stilles: dagen skifter stadig kun ved midnat.
  assert.equal(day('2026-10-25T23:30:00'), 86);
  assert.equal(day('2026-10-26T00:00:00'), 87);
  assert.equal(day('2027-03-28T23:30:00'), 240);
  assert.equal(day('2027-03-29T00:00:00'), 241);
  // Før start og efter slut holder tallet sig inden for 1 … 365.
  assert.equal(day('2026-07-15T12:00:00'), 1);
  assert.equal(day('2027-07-31T23:59:00'), 365);
  assert.equal(day('2027-09-01T12:00:00'), 365);
  // Hver dag hele året: fra midnat til midnat ét og samme nummer, og næste dag ét mere.
  for (let n = 1; n <= 365; n++) {
    const date = new Date(2026, 7, n);
    assert.equal(pace(0, date).day, n, date.toString());
    assert.equal(pace(0, new Date(2026, 7, n, 23, 59, 59)).day, n, date.toString());
  }
});

test('dagens nummer flytter ikke andel, forspring eller tempo', () => {
  const stamp = new Date('2026-12-09T23:30:00');
  const start = new Date('2026-08-01T00:00:00');
  const end = new Date('2027-08-01T00:00:00');
  const share = (stamp - start) / (end - start);
  const result = pace(9673, stamp);
  assert.equal(result.share, share);
  assert.equal(result.diff, Math.round(9673 - GOAL * share));
  assert.equal(result.daily, Math.ceil((GOAL - 9673) / Math.round((end - stamp) / 864e5)));
  assert.equal(result.days, 365);
});
