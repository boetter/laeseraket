// Designtavle: viser designsystemets byggeklodser (src/ui/kit.js + css/kit.css) med
// familiens fixture-data. Kun til udvikling — bliver ikke kopieret med i dist.
import { familyBooks } from '/fixtures/family.js';
import { READERS } from '/src/config.js';
import { button, el, fmt } from '/src/ui/dom.js';
import { avatar, book3d, chip, choicePick, counter, cover, field, medal, medalRow, openSheet, rankBadge, reactionPick, readerPick, shelfRows, spine, tube } from '/src/ui/kit.js';

const section = (title, ...children) => el('section', {}, [el('h2', {}, title), ...children]);
const row = (...children) => el('div', { class: 'row' }, children);

const people = [
  { id: 'marie', avatar: '🦊', rank: { level: 4, title: 'Raketfører' }, next: ['Kometjæger', 6], reading: { title: 'Tante Ulrikkes vej', share: .62 } },
  { id: 'jacob', avatar: '🤖', rank: { level: 6, title: 'Planetforsker' }, next: ['Galaksekaptajn', 751], reading: null },
  { id: 'alfred', avatar: '', rank: { level: 2, title: 'Stjernespejder' }, next: ['Månepilot', 171], reading: { title: 'Gummi-Tarzan', share: .35 } },
  { id: 'hugo', avatar: '🐲', rank: { level: 7, title: 'Galaksekaptajn' }, next: ['Rumhelt', 149], reading: { title: 'Harry Potter og Dødsregalierne', share: .18 } }
];
const MEDALS = [['🚀', 'Første bog'], ['📚', '5 bøger'], ['🦉', 'Læseugle'], ['🌙', '1.000 sider'], ['⭐', '2.500 sider'], ['🏆', 'Personligt mål'], ['🐘', 'Tyk bog'], ['🦕', 'Kæmpebog'], ['🐛', 'Bogorm'], ['🔭', 'Stjernekigger'], ['🎯', 'Fuldtræffer'], ['💫', 'Bonusrunde']];
const earned = { marie: [0, 1, 3, 6], jacob: [0, 1, 2, 3, 4, 6], alfred: [0], hugo: [0, 1, 2, 3, 4, 6, 7, 8] };
const badgesOf = id => MEDALS.map(([emoji, title], index) => ({ emoji, title, earned: earned[id].includes(index) }));
const live = familyBooks.filter(book => !book.deletedAt);
const nameOf = id => READERS.find(reader => reader.id === id).name;
const board = document.getElementById('board');

/* ---- tæller ---- */
const total = counter(9673);
let pages = 9673;
board.append(section('Tæller og mærkater',
  el('div', { class: 'center' }, [total.node, el('p', { class: 'muted' }, '9.673 af 20.000 sider · 48,4 % af målet')]),
  el('div', { class: 'row center-row' }, [
    chip('2.507 sider foran planen', 'good'),
    chip('Dag 131 af 365'),
    chip('≈ 45 sider om dagen herfra'),
    chip('📖 412 sider på vej', 'warn'),
    button('+ 327 sider', () => { pages += 327; total.set(pages); }, 'btn btn--small'),
  ])
));

/* ---- knapper ---- */
board.append(section('Knapper',
  row(
    el('button', { class: 'btn btn--primary btn--big' }, 'Send siderne afsted 🚀'),
    el('button', { class: 'btn btn--primary' }, 'Færdig!'),
    el('button', { class: 'btn btn--gold' }, 'Flyt bogmærket'),
    el('button', { class: 'btn' }, 'Start med at læse'),
    el('button', { class: 'btn btn--ghost' }, 'Fortryd'),
    el('button', { class: 'btn btn--danger btn--small' }, 'Slet'),
    el('button', { class: 'btn btn--small' }, 'Redigér'),
    el('button', { class: 'btn btn--primary', disabled: true }, 'Ikke klar'),
    el('button', { class: 'btn btn--icon', 'aria-label': 'Lyd' }, '🔊'),
  ),
  el('div', { class: 'row gap-top' }, readerPick({ value: 'hugo', avatars: { marie: '🦊', hugo: '🐲' } }).node),
  el('div', { class: 'row gap-top' }, choicePick([{ value: 'reading', label: '📖 Jeg er i gang' }, { value: 'wish', label: '⭐ Den vil jeg læse' }], { value: 'reading' }).node),
  el('div', { class: 'gap-top' }, reactionPick({ value: '🤩' }).node),
  el('div', { class: 'row gap-top' }, button('Åbn et ark', () => openSheet({
    title: 'Flyt bogmærket',
    lead: 'Harry Potter og Dødsregalierne · 607 sider',
    content: [field('Hvilken side er du nået til?', el('input', { type: 'number', name: 'progress', value: '109', min: '0', max: '607' })), tube(.18)],
    actions: ({ close }) => [button('Fortryd', close, 'btn btn--ghost'), el('button', { type: 'submit', class: 'btn btn--gold' }, '🔖 Gem bogmærket')],
    onSubmit: (form, { close }) => close(),
    className: 'reader-hugo'
  }), 'btn'))
));

/* ---- personkort ---- */
board.append(section('Personkort', el('div', { class: 'people' }, people.map(person => {
  const own = live.filter(book => book.reader === person.id);
  const sum = own.reduce((count, book) => count + book.pages, 0);
  return el('button', { class: `card card--tint card--action person reader-${person.id}` }, [
    el('div', { class: 'person__top' }, [avatar(person.id, person.avatar), el('div', {}, [el('div', { class: 'person__name' }, nameOf(person.id)), rankBadge(person.rank)])]),
    el('div', { class: 'person__pages' }, [fmt(sum), el('small', {}, '/ 5.000 sider'), el('span', { class: 'person__count' }, `${own.length} ${own.length === 1 ? 'bog' : 'bøger'}`)]),
    tube(Math.min(1, sum / 5000), { from: 0 }),
    el('div', { class: 'person__next' }, [el('b', {}, `${fmt(person.next[1])} sider`), ` til ${person.next[0]}`]),
    el('div', { class: 'person__now' }, person.reading ? [
      cover(person.reading, { size: 'tiny' }),
      el('div', { class: 'person__now-text' }, ['Læser nu', el('b', {}, person.reading.title), tube(person.reading.share, { slim: true })]),
    ] : [el('div', { class: 'person__now-text' }, ['Ingen bog i gang', el('b', {}, 'Vælg en fra hylden →')])]),
    medalRow(badgesOf(person.id)),
  ]);
}))));

/* ---- medaljer ---- */
board.append(section('Medaljer', row(
  medal({ emoji: '🏆', title: 'Personligt mål', earned: true }, { size: 'big' }),
  medal({ emoji: '💫', title: 'Bonusrunde', earned: false }, { size: 'big' }),
  medal({ emoji: '🦉', title: 'Læseugle', earned: true }, { size: 'big', fresh: true }),
  avatar('hugo', '🐲', { size: 'big' }), avatar('marie', '🦊'), avatar('alfred', '', { size: 'small' }),
)));

/* ---- reol ---- */
const hugo = live.filter(book => book.reader === 'hugo');
const wishes = [['Ringenes Herre', 'J.R.R. Tolkien'], ['Percy Jackson og lyntyven', 'Rick Riordan'], ['Hobbitten', 'J.R.R. Tolkien'], ['Den uendelige historie', 'Michael Ende'], ['Eragon', 'Christopher Paolini']].map(([title, author]) => ({ title, author }));
board.append(section('Reolen (Hugo)', el('div', { class: 'card reader-hugo' }, [
  shelfRows(wishes.map(book => cover(book, { wish: true, onClick: () => {} })), { covers: true, label: 'Vil læse · 5 bøger' }),
  shelfRows(hugo.map(book => spine(book, { onClick: () => {} })), { label: 'Har læst · 10 bøger · 4.851 sider' }),
  shelfRows(live.filter(book => book.reader !== 'hugo').map(book => spine(book, { onClick: () => {} })), { label: 'Resten af familien (test af mange bøger)' }),
  shelfRows([], { label: 'Tom hylde', empty: 'Her er god plads. Hvad drømmer du om at læse?' }),
])));

/* ---- læser nu ---- */
const reading = (book, reader) => {
  const share = book.progress / book.pages;
  return el('div', { class: `card card--tint reading reader-${reader}` }, [
    el('div', { class: 'reading__stage' }, book3d(book)),
    el('div', { class: 'reading__body' }, [
      el('div', { class: 'eyebrow' }, 'Læser nu'),
      el('h3', { class: 'reading__title' }, book.title),
      el('p', { class: 'reading__author' }, book.author),
      el('div', { class: 'reading__progress' }, [el('span', {}, [el('b', {}, `Side ${fmt(book.progress)}`), ` af ${fmt(book.pages)}`]), el('span', {}, `${Math.round(share * 100)} %`)]),
      tube(share),
      el('div', { class: 'reading__actions' }, [el('button', { class: 'btn btn--gold' }, '🔖 Flyt bogmærket'), el('button', { class: 'btn btn--primary' }, 'Færdig! 🚀'), el('button', { class: 'btn btn--ghost btn--icon', 'aria-label': 'Mere' }, '⋯')]),
    ]),
  ]);
};
board.append(section('Læser nu', el('div', { class: 'two' }, [
  reading({ title: 'Harry Potter og Dødsregalierne', author: 'J.K. Rowling', pages: 607, progress: 109 }, 'hugo'),
  reading({ title: 'Gummi-Tarzan', author: 'Ole Lund Kirkegaard', pages: 96, progress: 34 }, 'alfred'),
])));

/* ---- formular ---- */
board.append(section('Felter', el('div', { class: 'card' }, el('div', { class: 'form' }, [
  field('Titel', el('input', { placeholder: 'Fx Mumitroldene og den store oversvømmelse' }), { full: true }),
  field('Forfatter', el('input', { value: 'Tove Jansson' }), { hint: '(valgfri)' }),
  field('Sidetal', el('input', { type: 'number', placeholder: '180' })),
]))));

/* ---- navigation, status, besked, logbog ---- */
board.append(section('Navigation og status',
  el('div', { class: 'topbar' }, [
    el('div', { class: 'brand' }, [el('h1', {}, 'Familiens Læseraket'), el('p', {}, '1. august 2026 → 1. august 2027')]),
    row(
      el('nav', { class: 'tabs' }, [['🚀', 'Forside', true], ['📚', 'Boghylder', false], ['📊', 'Statistik', false], ['💾', 'Data', false]].map(([icon, label, on]) => el('button', { class: 'tab', role: 'tab', 'aria-selected': on }, [el('span', { class: 'tab__icon' }, icon), label]))),
      el('button', { class: 'btn btn--icon', 'aria-label': 'Lyd' }, '🔊'),
    ),
  ]),
  el('div', { class: 'row gap-top' }, [
    el('span', { class: 'sync ok' }, 'Synkroniseret kl. 17.29'),
    el('span', { class: 'sync syncing' }, 'Synkroniserer … 1 ændring afventer'),
    el('span', { class: 'sync offline' }, 'Offline · 2 ændringer er gemt på denne enhed'),
  ]),
  el('div', { class: 'row gap-top' }, [
    el('div', { class: 'toast reader-alfred' }, [medal({ emoji: '📚', title: '5 bøger', earned: true }), el('div', {}, [el('div', { class: 'toast__title' }, 'Ny medalje til Alfred!'), el('div', { class: 'toast__text' }, '5 bøger — fem bøger læst')])]),
    el('div', { class: 'toast toast--gold reader-hugo' }, [avatar('hugo', '🐲'), el('div', {}, [el('div', { class: 'toast__title' }, 'Hugo er nu Rumhelt!'), el('div', { class: 'toast__text' }, 'Niveau 8 · 5.000 sider læst')])]),
  ])
));
const entry = book => el('div', { class: `entry reader-${book.reader}` }, [
  cover(book, { size: 'tiny' }),
  el('div', {}, [el('div', { class: 'entry__title' }, [book.title, el('span', {}, ` · ${book.author}`)]), el('div', { class: 'entry__meta' }, [el('span', { class: 'tag' }, nameOf(book.reader)), `${book.emoji} · ${book.date}`]), book.comment ? el('div', { class: 'entry__comment' }, `“${book.comment}”`) : null]),
  el('div', { class: 'entry__pages' }, `+${fmt(book.pages)}`),
]);
board.append(section('Logbog', el('div', { class: 'card narrow' }, live.slice(7, 12).map(entry))));
