// Prøvebænk for fejringerne (src/ui/celebrate.js) med en lille falsk ctx. Kun til udvikling.
//   ?still=1          frys bevægelse (skærmbilleder)
//   ?act=badge|rank|goal|m25|m50|m75|prize|more|news|medals|all   vis et akt med det samme
//   ?notice=1         læg en besked med "Fortryd" nederst, som efter "Tilføj bog"
//   window.__party    fejringsobjektet, så test og konsol kan kalde show() direkte
import { BADGES, RANKS, READERS } from '/src/config.js';
import { $, button, el, reducedMotion } from '/src/ui/dom.js';
import { createCelebrations, planCelebrations } from '/src/ui/celebrate.js';
import { createFx, scatterStars } from '/src/ui/fx.js';
import { createNotice } from '/src/ui/notice.js';

const params = new URLSearchParams(location.search);
const still = params.get('still') === '1';
if (still) document.documentElement.classList.add('still');

const reader = id => READERS.find(entry => entry.id === id);
const badge = id => BADGES.find(entry => entry.id === id);
const rank = level => RANKS.find(entry => entry.level === level);
const state = {
  prize: 'En tur i Legoland med overnatning',
  profiles: { marie: { avatar: '🦊' }, jacob: { avatar: '🤖' }, hugo: { avatar: '🐲' } }
};

const ctx = {
  still,
  state: () => state,
  reducedMotion: () => still || reducedMotion(),
  announce: createNotice($('#notice')),
  fx: createFx({ canvas: $('#confetti'), reducedMotion: () => still || reducedMotion() }),
  stage: { celebrate: (...args) => console.info('stage.celebrate', ...args) },
  navigate: view => console.info('navigate', view)
};
const party = createCelebrations(ctx);
window.__party = party;

const SAMPLES = {
  news: { kind: 'news', text: '🚀 Hugo har læst “Harry Potter og Dødsregalierne” · +607 sider' },
  badge: { kind: 'badge', reader: reader('alfred'), avatar: '', badge: badge('books5') },
  rank: { kind: 'rank', reader: reader('hugo'), avatar: '🐲', rank: rank(8) },
  goal: { kind: 'goal', reader: reader('hugo'), avatar: '🐲' },
  m25: { kind: 'milestone', mark: 25, pages: 5000, title: 'Første etape klaret!', text: '5.000 sider — I har nået Månen.' },
  m50: { kind: 'milestone', mark: 50, pages: 10000, title: 'HALVVEJS!', text: '10.000 sider — halvdelen af rejsen er fløjet.' },
  m75: { kind: 'milestone', mark: 75, pages: 15000, title: 'Sidste etape!', text: '15.000 sider — nu kan I se præmien.' },
  prize: { kind: 'prize', prize: state.prize },
  more: { kind: 'more', count: 3, text: '… og 3 bedrifter mere. Se dem under Statistik.' },
  long: { kind: 'badge', reader: reader('marie'), avatar: '🦊', badge: { ...badge('big500'), title: 'Superlangtitelmedaljeudenmellemrumoverhovedet', description: 'En meget lang beskrivelse, der skal folde pænt om på en lille telefon uden at skubbe noget ud over kanten' } }
};

// Det store øjeblik planlagt fra en rigtig ændring: en bog fra en anden enhed, der giver HALVVEJS.
const remoteHalfway = {
  local: false, news: true, totalBefore: 9673, totalAfter: 10073, removed: [],
  added: [{ id: 'x', reader: 'hugo', title: 'Ringenes Herre', pages: 400 }],
  achievements: [
    { type: 'milestone', mark: 50, pages: 10000 },
    { type: 'rank', reader: reader('hugo'), rank: rank(8) },
    { type: 'badge', reader: reader('hugo'), badge: badge('big300') }
  ]
};

const show = (...keys) => party.show(keys.map(key => SAMPLES[key]));
// Fire medaljer på én gang (som ved en import): de to første får rampelyset, resten bliver toasts.
const medals = () => party.show(['books5', 'big300', 'pages1000', 'bookworm'].map((id, index) => ({ ...SAMPLES.badge, reader: READERS[index], badge: badge(id) })));
// Beskeden nederst, som forsiden viser efter "Tilføj bog": toasts skal lægge sig over den.
const notice = () => ctx.announce('“Ringenes Herre” er tilføjet.', { action: { label: 'Fortryd', run: () => {} } });
const all = () => show('news', 'badge', 'rank', 'goal', 'm50', 'more', 'prize');

$('#bench').append(el('section', {}, [
  el('h2', {}, 'Vis ét akt'),
  el('div', { class: 'row' }, [
    button('Nyhed', () => show('news')),
    button('Medalje (rampelys)', () => show('badge')),
    button('Lang medalje', () => show('long')),
    button('Rang (rampelys)', () => show('rank')),
    button('Rang fra en anden enhed', () => party.show([SAMPLES.rank], { local: false })),
    button('Fire medaljer (2 rampelys + 2 toasts)', medals),
    button('Mål', () => show('goal')),
    button('25 %', () => show('m25')),
    button('Halvvejs', () => show('m50'), 'btn btn--gold'),
    button('75 %', () => show('m75')),
    button('Præmien', () => show('prize'), 'btn btn--primary'),
    button('… og flere', () => show('more'))
  ]),
  el('h2', { class: 'gap-top' }, 'Køen'),
  el('div', { class: 'row' }, [
    button('Alt på én gang', all, 'btn btn--primary'),
    button('Planlæg: HALVVEJS fra en anden enhed', () => party.handle(remoteHalfway, state)),
    button('Ti medaljer (køen holder max 8)', () => party.show(Array.from({ length: 10 }, (_, index) => ({ ...SAMPLES.badge, badge: BADGES[index] })))),
    button('Besked med Fortryd nederst', notice)
  ]),
  el('p', { class: 'muted gap-top' }, `planCelebrations(remoteHalfway) → ${planCelebrations(remoteHalfway, state).map(act => act.kind).join(', ')}`)
]));

scatterStars($('#stars'));
if (params.get('notice') === '1') notice();
const first = params.get('act');
if (first === 'all') all();
else if (first === 'medals') medals();
else if (first && SAMPLES[first]) show(first);
