import test from 'node:test';
import assert from 'node:assert/strict';
import { BADGES, RANKS, READERS } from '../src/config.js';
import { describeChange } from '../src/changes.js';
import { createBook, sanitizeState, stableUuid } from '../src/state.js';
import { actText, capQueue, planCelebrations } from '../src/ui/celebrate.js';
import { confettiRain, joinNames, MAX_QUEUE, MAX_SPOTLIGHTS, moreText, newsText, shortTitle, withSpotlights } from '../src/ui/celebrate-plan.js';
import { familyState } from '../fixtures/family.js';

const reader = id => READERS.find(entry => entry.id === id);
const rank = level => RANKS.find(entry => entry.level === level);
const badge = id => BADGES.find(entry => entry.id === id);
const state = { prize: 'Jubiii!', profiles: { hugo: { avatar: '🐲' }, marie: { avatar: '🦊' } } };

const milestone = mark => ({ type: 'milestone', mark, pages: 200 * mark });
const goal = id => ({ type: 'goal', reader: reader(id) });
const rankUp = (id, level) => ({ type: 'rank', reader: reader(id), rank: rank(level) });
const medal = (id, badgeId) => ({ type: 'badge', reader: reader(id), badge: badge(badgeId) });

let seq = 0;
const book = (readerId, pages, title = `Testbog ${++seq}`) => ({ id: `b${++seq}`, reader: readerId, pages, title });
const change = (extra = {}) => ({ local: true, news: true, totalBefore: 0, totalAfter: 0, added: [], removed: [], achievements: [], ...extra });
const kinds = acts => acts.map(act => act.kind);

/* ---------- intet at sige ---------- */

test('ingen ændring, ingen fejring', () => {
  assert.deepEqual(planCelebrations(change(), state), []);
  assert.deepEqual(planCelebrations(null, state), []);
  assert.deepEqual(planCelebrations(undefined, undefined), []);
});

test('en ny enhed, der henter familiens data første gang (news: false), fejrer intet', () => {
  const acts = planCelebrations(change({ local: false, news: false, added: [book('hugo', 300)], achievements: [milestone(50)] }), state);
  assert.deepEqual(acts, []);
});

test('slettede bøger giver aldrig en fejring', () => {
  assert.deepEqual(planCelebrations(change({ local: false, removed: [book('hugo', 300)], totalBefore: 9673, totalAfter: 9373 }), state), []);
  assert.deepEqual(planCelebrations(change({ local: true, removed: [book('hugo', 300)] }), state), []);
});

/* ---------- milepæle ---------- */

test('milepælene har de rigtige ord', () => {
  const words = {
    25: ['Første etape klaret!', '5.000 sider — I har nået Månen.'],
    50: ['HALVVEJS!', '10.000 sider — halvdelen af rejsen er fløjet.'],
    75: ['Sidste etape!', '15.000 sider — nu kan I se præmien.']
  };
  for (const [mark, [title, text]] of Object.entries(words)) {
    const [act] = planCelebrations(change({ achievements: [milestone(Number(mark))] }), state);
    assert.deepEqual(act, { kind: 'milestone', mark: Number(mark), pages: 200 * mark, title, text, keys: [`milestone:${mark}`] });
  }
});

test('flere milepæle på én gang: kun den højeste fejres', () => {
  const acts = planCelebrations(change({ achievements: [milestone(25), milestone(75), milestone(50)] }), state);
  assert.deepEqual(kinds(acts), ['milestone']);
  assert.equal(acts[0].mark, 75);
});

test('100 % er præmien — med præmieteksten, eller tom hvis den ikke er valgt', () => {
  assert.deepEqual(planCelebrations(change({ achievements: [milestone(100), milestone(75)] }), state), [{ kind: 'prize', prize: 'Jubiii!', keys: ['milestone:100'], lower: ['milestone:75'] }]);
  assert.deepEqual(planCelebrations(change({ achievements: [milestone(100)] }), {}), [{ kind: 'prize', prize: '', keys: ['milestone:100'] }]);
});

/* ---------- rækkefølge og former ---------- */

test('rækkefølgen er milepæl, mål, rang, medalje — og familiens rækkefølge inden for hver type', () => {
  const acts = planCelebrations(change({
    achievements: [medal('hugo', 'big300'), rankUp('hugo', 3), rankUp('marie', 2), goal('jacob')]
  }), state);
  assert.deepEqual(acts.map(act => `${act.kind}:${act.reader.id}`), ['goal:jacob', 'rank:marie', 'rank:hugo', 'badge:hugo']);
});

test('akterne har præcis de aftalte former, med figuren fra profilen', () => {
  const acts = planCelebrations(change({ achievements: [goal('hugo'), rankUp('marie', 2), medal('alfred', 'books5')] }), state);
  assert.deepEqual(acts, [
    { kind: 'goal', reader: reader('hugo'), avatar: '🐲', keys: ['badge:hugo:goal'] },
    { kind: 'rank', reader: reader('marie'), avatar: '🦊', rank: rank(2), keys: ['rank:marie:2'] },
    { kind: 'badge', reader: reader('alfred'), avatar: '', badge: badge('books5'), keys: ['badge:alfred:books5'] }
  ]);
});

test('samme bedrift to gange (sammenlagte ændringer) fejres én gang, og kun den højeste rang', () => {
  const acts = planCelebrations(change({ achievements: [rankUp('hugo', 3), medal('hugo', 'first'), rankUp('hugo', 4), medal('hugo', 'first')] }), state);
  assert.deepEqual(acts.map(act => act.kind), ['rank', 'badge']);
  assert.equal(acts[0].rank.level, 4);
});

/* ---------- for mange på én gang ---------- */

test('højst fire store akter; resten samles i én "… og N bedrifter mere"', () => {
  const acts = planCelebrations(change({
    achievements: [milestone(50), rankUp('marie', 2), rankUp('jacob', 7), medal('alfred', 'books5'), medal('hugo', 'big300'), medal('hugo', 'big500')]
  }), state);
  assert.deepEqual(kinds(acts), ['milestone', 'rank', 'rank', 'badge', 'more']);
  assert.deepEqual(acts.at(-1), { kind: 'more', count: 2, text: '… og 2 bedrifter mere. Se dem under Statistik.', keys: ['badge:hugo:big300', 'badge:hugo:big500'] });
});

test('én enkelt rest hedder "bedrift" i ental', () => {
  assert.equal(moreText(1), '… og 1 bedrift mere. Se dem under Statistik.');
  const acts = planCelebrations(change({ achievements: [medal('marie', 'first'), medal('jacob', 'first'), medal('alfred', 'first'), medal('hugo', 'first'), medal('hugo', 'books5')] }), state);
  assert.equal(acts.at(-1).text, moreText(1));
});

test('mål og rang for samme læser: målet vinder, når der ikke er plads til begge', () => {
  const acts = planCelebrations(change({
    achievements: [milestone(50), goal('hugo'), rankUp('marie', 3), rankUp('hugo', 8), medal('jacob', 'books10')]
  }), state);
  assert.deepEqual(acts.map(act => `${act.kind}:${act.reader?.id ?? act.mark ?? act.count}`), ['milestone:50', 'goal:hugo', 'rank:marie', 'badge:jacob', 'more:1']);
});

test('er der plads, får læseren både mål og rang', () => {
  const acts = planCelebrations(change({ achievements: [goal('hugo'), rankUp('hugo', 8)] }), state);
  assert.deepEqual(kinds(acts), ['goal', 'rank']);
});

test('præmien tæller som et af de fire store akter', () => {
  const acts = planCelebrations(change({ achievements: [milestone(100), goal('marie'), goal('jacob'), goal('alfred'), goal('hugo')] }), state);
  assert.deepEqual(kinds(acts), ['prize', 'goal', 'goal', 'goal', 'more']);
  assert.equal(acts.at(-1).count, 1);
});

/* ---------- nyt fra de andre enheder ---------- */

test('én bog fra en anden enhed: nyheden kommer først og nævner læser, titel og sider', () => {
  const acts = planCelebrations(change({ local: false, added: [book('hugo', 607, 'Harry Potter og Dødsregalierne')], achievements: [medal('hugo', 'big500')] }), state);
  assert.deepEqual(kinds(acts), ['news', 'badge']);
  assert.equal(acts[0].text, '🚀 Hugo har læst “Harry Potter og Dødsregalierne” · +607 sider');
});

test('flere bøger: antal, op til to navne og summen af sider', () => {
  assert.equal(newsText([book('hugo', 400), book('marie', 300), book('hugo', 112)]), '🚀 3 nye bøger fra Marie og Hugo · +812 sider');
  assert.equal(newsText([book('jacob', 1000), book('jacob', 234)]), '🚀 2 nye bøger fra Jacob · +1.234 sider');
  assert.equal(newsText([book('hugo', 1), book('marie', 1), book('alfred', 1)]), '🚀 3 nye bøger fra familien · +3 sider');
});

test('en meget lang titel kortes af i nyheden', () => {
  const long = 'En meget lang titel '.repeat(5).trim();
  const text = newsText([book('alfred', 50, long)]);
  assert.ok(text.includes('…”'), text);
  assert.ok(text.length < 100, text);
  assert.equal(shortTitle('Kort'), 'Kort');
  assert.equal(shortTitle('x'.repeat(60)).length, 48);
});

test('ingen nyhed for denne enheds egne bøger (forsiden fortæller selv)', () => {
  const acts = planCelebrations(change({ local: true, added: [book('hugo', 200)] }), state);
  assert.deepEqual(acts, []);
});

test('nyheden følger ikke med, når der kun er slettet bøger', () => {
  assert.deepEqual(planCelebrations(change({ local: false, added: [], removed: [book('hugo', 200)] }), state), []);
});

test('navne sættes sammen på dansk', () => {
  assert.equal(joinNames([]), '');
  assert.equal(joinNames(['Hugo']), 'Hugo');
  assert.equal(joinNames(['Marie', 'Hugo']), 'Marie og Hugo');
  assert.equal(joinNames(['Marie', 'Jacob', 'Alfred', 'Hugo']), 'Marie, Jacob, Alfred og Hugo');
});

/* ---------- køen ---------- */

test('køen holdes på højst otte; de ældste små fejringer ryger, milepæle bliver', () => {
  const acts = [{ kind: 'milestone', mark: 50 }, ...Array.from({ length: 9 }, (_, index) => ({ kind: 'badge', n: index })), { kind: 'prize' }];
  const kept = capQueue(acts);
  assert.equal(kept.length, MAX_QUEUE);
  assert.equal(kept[0].kind, 'milestone');
  assert.equal(kept.at(-1).kind, 'prize');
  assert.deepEqual(kept.filter(act => act.kind === 'badge').map(act => act.n), [3, 4, 5, 6, 7, 8]);
});

test('køen kan også tælle køens egne poster ({ act, local })', () => {
  const entries = Array.from({ length: 10 }, (_, index) => ({ act: { kind: index === 0 ? 'milestone' : 'news' }, local: true }));
  const kept = capQueue(entries, 8, entry => entry.act.kind);
  assert.equal(kept.length, 8);
  assert.equal(kept[0].act.kind, 'milestone');
});

test('en kort kø røres ikke', () => {
  const acts = [{ kind: 'badge' }, { kind: 'rank' }];
  assert.deepEqual(capQueue(acts), acts);
});

/* ---------- tekster til skærmlæsere ---------- */

test('hvert akt har en fuld tekst til live-området', () => {
  assert.equal(actText({ kind: 'badge', reader: reader('hugo'), badge: badge('big500') }), 'Ny medalje til Hugo: Kæmpebog');
  assert.equal(actText({ kind: 'rank', reader: reader('marie'), rank: rank(4) }), 'Marie er steget i rang: Raketfører, niveau 4');
  assert.equal(actText({ kind: 'goal', reader: reader('jacob') }), 'Jacob har nået sit mål: 5.000 sider læst. Vildt godt gået!');
  assert.equal(actText({ kind: 'milestone', title: 'HALVVEJS!', text: '10.000 sider — halvdelen af rejsen er fløjet.' }), 'HALVVEJS! 10.000 sider — halvdelen af rejsen er fløjet.');
  assert.match(actText({ kind: 'prize', prize: '' }), /Vælg præmien$/);
  assert.match(actText({ kind: 'prize', prize: 'Legoland' }), /Marie, Jacob, Alfred og Hugo\. Præmien: Legoland$/);
  assert.equal(actText({ kind: 'more', text: moreText(2) }), moreText(2));
});

/* ---------- hele vejen fra en rigtig ændring ---------- */

test('familien ved 9.673 sider: en bog på 400 sider fra en anden enhed giver nyhed + HALVVEJS', () => {
  const before = sanitizeState(structuredClone(familyState));
  const extra = createBook({ title: 'Ringenes Herre', author: '', pages: 400, reader: 'jacob', emoji: '🤩', comment: '', date: '2026-12-09' }, '2026-12-09T12:00:00.000Z', stableUuid('celebrate-test'));
  const after = { ...before, books: [...before.books, extra] };
  const acts = planCelebrations({ ...describeChange(before, after), local: false, news: true }, after);
  assert.equal(acts[0].kind, 'news');
  assert.equal(acts[0].text, '🚀 Jacob har læst “Ringenes Herre” · +400 sider');
  assert.deepEqual(acts[0].books, [extra.id]);
  assert.deepEqual(acts[1], { kind: 'milestone', mark: 50, pages: 10000, title: 'HALVVEJS!', text: '10.000 sider — halvdelen af rejsen er fløjet.', keys: ['milestone:50'] });
  assert.ok(acts.length <= 6);
});

/* ---------- rampelyset ---------- */

test('en ny medalje eller rang får rampelyset', () => {
  const acts = withSpotlights([{ kind: 'rank', reader: reader('hugo') }]);
  assert.equal(acts[0].spotlight, true);
  assert.equal(withSpotlights([{ kind: 'badge', reader: reader('marie') }])[0].spotlight, true);
});

test('mange medaljer på én gang: kun de to første får rampelyset, resten bliver toasts', () => {
  assert.equal(MAX_SPOTLIGHTS, 2);
  const acts = withSpotlights(['books5', 'big300', 'pages1000', 'bookworm'].map(id => ({ kind: 'badge', badge: badge(id) })));
  assert.deepEqual(acts.map(act => act.spotlight), [true, true, false, false]);
});

test('milepæle, mål, nyheder og præmien røres ikke, og tæller ikke med', () => {
  const plain = [{ kind: 'news', text: 'x' }, { kind: 'milestone', mark: 50 }, { kind: 'goal' }, { kind: 'prize' }, { kind: 'more', count: 2 }];
  const acts = withSpotlights([...plain, { kind: 'rank' }, { kind: 'badge' }, { kind: 'badge' }]);
  assert.deepEqual(acts.slice(0, plain.length), plain);
  assert.deepEqual(acts.slice(plain.length).map(act => act.spotlight), [true, true, false]);
});

test('rampelyset ændrer ikke de akter, drejebogen gav', () => {
  const original = [{ kind: 'badge', badge: badge('first') }];
  withSpotlights(original);
  assert.equal('spotlight' in original[0], false);
});

test('ét helt planlagt forløb: rang og medalje for samme bog får begge rampelyset', () => {
  const acts = withSpotlights(planCelebrations(change({ achievements: [milestone(50), rankUp('hugo', 8), medal('hugo', 'big300')] }), state));
  assert.deepEqual(acts.map(act => `${act.kind}:${act.spotlight ?? '-'}`), ['milestone:-', 'rank:true', 'badge:true']);
});

/* ---------- konfetti-regn ---------- */

test('konfetti-regnen dækker hele bredden og hele tiden', () => {
  const bursts = confettiRain({ duration: 3000, waves: 6, columns: 3, count: 40 });
  assert.equal(bursts.length, 18);
  assert.equal(bursts[0].at, 0);
  assert.ok(bursts.at(-1).at >= 2000 && bursts.at(-1).at < 3000, 'sidste bølge kommer hen mod slutningen');
  const xs = bursts.map(burst => burst.x);
  assert.ok(Math.min(...xs) < .15 && Math.max(...xs) > .85, 'fra kant til kant');
  assert.ok(new Set(xs).size >= 6, 'bølgerne skifter mellem forskellige kolonner');
  assert.ok(bursts.every(burst => burst.x > 0 && burst.x < 1 && burst.y > 0 && burst.y < 1 && burst.count === 40));
});
