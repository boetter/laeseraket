// Skitse af den nye forside og boghylde-visning med familiens fixture-data.
// Det er designerens forlæg til de rigtige visninger — kun til udvikling, ikke en del af appen.
//   /dev/mock-home.html            forsiden
//   /dev/mock-home.html?view=shelf boghylden (Hugo)
//   &scene=0                       uden 3D-scenen
import { familyBooks } from '/fixtures/family.js';
import { READERS } from '/src/config.js';
import { button, dateLabel, el, fmt, plural } from '/src/ui/dom.js';
import { avatar, book3d, chip, counter, cover, field, medalRow, rankBadge, reactionPick, readerPick, shelfRows, spine, tube } from '/src/ui/kit.js';

const params = new URLSearchParams(location.search);
const view = params.get('view') || 'home';
const live = familyBooks.filter(book => !book.deletedAt).sort((a, b) => b.date.localeCompare(a.date));
const total = live.reduce((sum, book) => sum + book.pages, 0);
const nameOf = id => READERS.find(reader => reader.id === id).name;

const MEDALS = [['🚀', 'Første bog'], ['📚', '5 bøger'], ['🦉', 'Læseugle'], ['🌙', '1.000 sider'], ['⭐', '2.500 sider'], ['🏆', 'Personligt mål'], ['🐘', 'Tyk bog'], ['🦕', 'Kæmpebog'], ['🐛', 'Bogorm'], ['🔭', 'Stjernekigger'], ['🎯', 'Fuldtræffer'], ['💫', 'Bonusrunde']];
const people = {
  marie: { avatar: '🦊', rank: { level: 4, title: 'Raketfører' }, next: ['Kometjæger', 6], earned: [0, 1, 3, 6], reading: [{ title: 'Tante Ulrikkes vej', author: 'Rolf Sparre Johansson', pages: 254, progress: 157 }], wish: [] },
  jacob: { avatar: '🤖', rank: { level: 6, title: 'Planetforsker' }, next: ['Galaksekaptajn', 751], earned: [0, 1, 2, 3, 4, 6], reading: [], wish: [] },
  alfred: { avatar: '', rank: { level: 2, title: 'Stjernespejder' }, next: ['Månepilot', 171], earned: [0], reading: [{ title: 'Gummi-Tarzan', author: 'Ole Lund Kirkegaard', pages: 96, progress: 34 }], wish: [] },
  hugo: {
    avatar: '🐲', rank: { level: 7, title: 'Galaksekaptajn' }, next: ['Rumhelt', 149], earned: [0, 1, 2, 3, 4, 6, 7, 8],
    reading: [{ title: 'Harry Potter og Dødsregalierne', author: 'J.K. Rowling', pages: 607, progress: 109 }, { title: 'Vildheks: Ildprøven', author: 'Lene Kaaberbøl', pages: 160, progress: 121, note: 'Læser den sammen med far' }],
    wish: [['Ringenes Herre', 'J.R.R. Tolkien'], ['Percy Jackson og lyntyven', 'Rick Riordan'], ['Hobbitten', 'J.R.R. Tolkien'], ['Den uendelige historie', 'Michael Ende'], ['Eragon', 'Christopher Paolini']].map(([title, author]) => ({ title, author }))
  }
};
const badgesOf = id => MEDALS.map(([emoji, title], index) => ({ emoji, title, earned: people[id].earned.includes(index) }));
const booksOf = id => live.filter(book => book.reader === id);
const pagesOf = id => booksOf(id).reduce((sum, book) => sum + book.pages, 0);

/* ---------- skal ---------- */
const stars = document.getElementById('stars');
for (let i = 0; i < 90; i++) {
  stars.append(el('i', { class: 'star', vars: { left: `${Math.random() * 100}%`, top: `${Math.random() * 100}%`, width: `${Math.random() * 2.2 + 1}px`, height: `${Math.random() * 2.2 + 1}px`, '--duration': `${Math.random() * 3 + 2}s`, '--delay': `${-Math.random() * 5}s` } }));
}
const tabs = [['home', '🚀', 'Forside'], ['shelf', '📚', 'Boghylder'], ['stats', '📊', 'Statistik'], ['admin', '💾', 'Data']];
const app = document.getElementById('app');
app.append(
  el('header', { class: 'topbar' }, [
    el('div', { class: 'brand' }, [el('h1', {}, 'Familiens Læseraket'), el('p', {}, '1. august 2026 → 1. august 2027')]),
    el('div', { class: 'topbar__right' }, [
      el('nav', { class: 'tabs', role: 'tablist', 'aria-label': 'Hovedmenu' }, tabs.map(([id, icon, label]) => el('a', { class: 'tab', role: 'tab', href: `?view=${id}`, 'aria-selected': String(id === view) }, [el('span', { class: 'tab__icon', 'aria-hidden': 'true' }, icon), label]))),
      el('button', { class: 'btn btn--icon btn--ghost', 'aria-label': 'Slå lyd fra' }, '🔊')
    ])
  ]),
  el('div', { class: 'statusline' }, el('div', { class: 'sync ok', role: 'status' }, 'Familiens fælles logbog er synkroniseret kl. 17.29'))
);
const main = el('main', {});
app.append(main, el('footer', { class: 'footer' }, 'Data gemmes lokalt og i familiens fælles lager · Fælles mål: 20.000 sider · Personligt mål: 5.000 sider'));

/* ---------- forside ---------- */
function personCard(id) {
  const person = people[id];
  const pages = pagesOf(id);
  const now = person.reading[0];
  return el('button', { type: 'button', class: `card card--tint card--action person reader-${id}`, data: { reader: id }, 'aria-label': `${nameOf(id)}s boghylde` }, [
    el('div', { class: 'person__top' }, [avatar(id, person.avatar), el('div', {}, [el('div', { class: 'person__name' }, nameOf(id)), rankBadge(person.rank)])]),
    el('div', { class: 'person__pages' }, [fmt(pages), el('small', {}, '/ 5.000 sider'), el('span', { class: 'person__count' }, plural(booksOf(id).length, 'bog', 'bøger'))]),
    tube(Math.min(1, pages / 5000), { from: 0 }),
    el('div', { class: 'person__next' }, [el('b', {}, `${fmt(person.next[1])} sider`), ` til ${person.next[0]}`]),
    el('div', { class: 'person__now' }, now ? [
      cover(now, { size: 'tiny' }),
      el('div', { class: 'person__now-text' }, ['Læser nu', el('b', {}, now.title), tube(now.progress / now.pages, { slim: true })])
    ] : [el('div', { class: 'person__now-text' }, ['Ingen bog i gang', el('b', {}, 'Vælg en fra hylden →')])]),
    medalRow(badgesOf(id))
  ]);
}

function addCard() {
  const suggestions = el('div', { class: 'add__shelf reader-hugo' }, [
    el('span', { class: 'add__shelf-label' }, 'Er det en af dem fra din hylde?'),
    ...people.hugo.reading.map((book, index) => el('button', { type: 'button', class: 'shelf-chip', 'aria-pressed': String(index === 0) }, [cover(book, { size: 'tiny' }), el('span', {}, book.title)]))
  ]);
  return el('article', { class: 'card add' }, [
    el('h2', { class: 'card__title' }, 'Ny bog læst?'),
    el('p', { class: 'card__hint' }, 'Siderne skubber raketten mod præmien.'),
    el('div', { class: 'eyebrow add__who' }, 'Hvem har læst den?'),
    readerPick({ value: 'hugo', avatars: Object.fromEntries(Object.entries(people).map(([id, person]) => [id, person.avatar])) }).node,
    suggestions,
    el('form', { id: 'add-form', novalidate: true }, [
      el('div', { class: 'form-grid' }, [
        field('Titel', el('input', { name: 'title', maxlength: '160', required: true, value: 'Harry Potter og Dødsregalierne' }), { full: true }),
        field('Forfatter', el('input', { name: 'author', maxlength: '120', value: 'J.K. Rowling' }), { hint: '(valgfri)' }),
        field('Sidetal', el('input', { name: 'pages', type: 'number', min: '1', max: '10000', required: true, value: '607' })),
        field('Færdig den', el('input', { name: 'date', type: 'date', required: true, value: '2026-12-09' })),
        el('div', { class: 'full' }, [el('div', { class: 'eyebrow' }, 'Hvad synes du?'), reactionPick({ value: '🤩' }).node]),
        field('Kommentar', el('input', { name: 'comment', maxlength: '500', placeholder: 'Den bedste bog i år!' }), { hint: '(valgfri)', full: true })
      ]),
      el('button', { class: 'btn btn--primary btn--big btn--block add__submit' }, 'Send siderne afsted 🚀'),
      el('p', { class: 'add__later' }, ['Ikke færdig endnu? ', el('button', { type: 'button', class: 'linklike' }, 'Læg bogen på din boghylde')])
    ])
  ]);
}

function logCard() {
  const rows = [];
  let month = '';
  for (const book of live.slice(0, 9)) {
    if (book.date.slice(0, 7) !== month) {
      month = book.date.slice(0, 7);
      rows.push(el('h3', { class: 'month-heading' }, dateLabel(`${month}-01`, { month: 'long', year: 'numeric' })));
    }
    rows.push(el('button', { type: 'button', class: `entry reader-${book.reader}` }, [
      el('span', { class: 'entry__cover' }, [cover(book, { size: 'tiny' }), el('span', { class: 'entry__emoji', 'aria-hidden': 'true' }, book.emoji)]),
      el('span', {}, [
        el('span', { class: 'entry__title' }, [book.title, book.author ? el('span', {}, ` · ${book.author}`) : null]),
        el('span', { class: 'entry__meta' }, [el('span', { class: 'tag' }, nameOf(book.reader)), dateLabel(book.date)]),
        book.comment ? el('span', { class: 'entry__comment' }, `“${book.comment}”`) : null
      ]),
      el('span', { class: 'entry__pages' }, `+${fmt(book.pages)}`)
    ]));
  }
  const select = (label, options) => field(label, el('select', {}, options.map(option => el('option', {}, option))));
  return el('article', { class: 'card logbook' }, [
    el('div', { class: 'logbook__head' }, [el('h2', { class: 'card__title' }, 'Logbog'), el('span', { class: 'logbook__count' }, `${plural(live.length, 'bog', 'bøger')} · ${fmt(total)} sider`)]),
    el('div', { class: 'filters' }, [
      el('label', { class: 'field search' }, [el('span', {}, 'Søg'), el('input', { type: 'search', placeholder: 'Titel eller forfatter' })]),
      select('Læser', ['Alle', ...READERS.map(reader => reader.name)]),
      field('Måned', el('input', { type: 'month' })),
      select('Reaktion', ['Alle', '🤩', '😍', '😂', '😭', '😱', '🥱']),
      select('Sortér', ['Dato', 'Sidetal', 'Titel'])
    ]),
    el('div', { class: 'log' }, rows)
  ]);
}

async function home() {
  const big = counter(0);
  big.node.id = 'hero-total';
  const stage = el('div', { id: 'journey', class: 'journey__stage' });
  main.append(el('section', { id: 'home', class: 'view' }, [
    el('section', { class: 'hero' }, [
      big.node,
      el('p', { id: 'hero-sub', class: 'hero__sub' }, `${fmt(total)} af 20.000 sider · 48,4 % af målet`),
      el('div', { class: 'hero__chips' }, [chip('2.507 sider foran planen', 'good'), chip('Dag 131 af 365'), chip('≈ 45 sider om dagen herfra'), el('button', { type: 'button', class: 'chip chip--warn' }, '📖 421 sider på vej i 4 bøger')])
    ]),
    el('section', { class: 'journey', 'aria-label': 'Rumrejsen' }, [
      stage,
      el('div', { class: 'journey__bar' }, [
        el('p', { class: 'journey__remaining' }, [el('b', {}, `${fmt(20000 - total)} sider`), ' tilbage til præmien']),
        el('div', { class: 'journey__actions' }, [
          el('button', { class: 'btn btn--primary' }, '＋ Ny bog læst'),
          el('button', { class: 'btn prize' }, ['🎁 ', el('span', {}, 'Jubiii!')]),
          el('button', { class: 'btn btn--ghost' }, 'Flyv med 🚀')
        ])
      ])
    ]),
    el('section', { class: 'people', 'aria-label': 'Familien' }, READERS.map(reader => personCard(reader.id))),
    el('section', { class: 'deck' }, [addCard(), logCard()])
  ]));
  requestAnimationFrame(() => big.set(total));
  if (params.get('scene') === '0') return;
  const { createJourney } = await import('/src/ui/journey.js');
  const share = total / 20000;
  window.__journey = createJourney(stage, {
    share,
    marks: [[.25, '5.000', '25 %'], [.5, '10.000', '50 %'], [.75, '15.000', '75 %']].map(([at, label, sub]) => ({ share: at, label, sub, reached: share >= at })),
    startLabel: 'Start', goalLabel: 'Præmien', mode: params.get('journey') || 'auto', reducedMotion: false, still: params.get('still') === '1'
  });
  window.__journeyReady = await window.__journey.ready;
}

/* ---------- boghylder ---------- */
function readingCard(book, id) {
  const share = book.progress / book.pages;
  return el('article', { class: `card card--tint reading reader-${id}` }, [
    el('div', { class: 'reading__stage' }, book3d(book)),
    el('div', { class: 'reading__body' }, [
      el('div', { class: 'eyebrow' }, 'Læser nu'),
      el('h3', { class: 'reading__title' }, book.title),
      el('p', { class: 'reading__author' }, book.author),
      book.note ? el('p', { class: 'reading__note' }, `“${book.note}”`) : null,
      el('div', { class: 'reading__progress' }, [el('span', {}, [el('b', {}, `Side ${fmt(book.progress)}`), ` af ${fmt(book.pages)}`]), el('span', {}, `${Math.round(share * 100)} %`)]),
      tube(share, { from: 0 }),
      el('div', { class: 'reading__actions' }, [el('button', { class: 'btn btn--gold' }, '🔖 Flyt bogmærket'), el('button', { class: 'btn btn--primary' }, 'Færdig! 🚀')])
    ]),
    el('button', { class: 'btn btn--ghost btn--icon btn--small reading__more', 'aria-label': 'Mere' }, '⋯')
  ]);
}

function shelf(id = 'hugo') {
  const person = people[id];
  const pages = pagesOf(id);
  const own = booksOf(id);
  const addTile = el('button', { type: 'button', class: 'cover cover--add' }, el('span', {}, [el('b', {}, '+'), 'Tilføj']));
  main.append(el('section', { id: 'shelf', class: `view reader-${id}` }, [
    el('div', { class: 'shelf-head' }, [
      readerPick({ value: id, avatars: Object.fromEntries(Object.entries(people).map(([key, entry]) => [key, entry.avatar])) }).node,
      el('button', { class: 'btn btn--primary' }, '＋ Ny bog på hylden')
    ]),
    el('article', { class: 'card card--tint profile' }, [
      el('button', { type: 'button', class: 'profile__avatar', 'aria-label': 'Skift figur' }, avatar(id, person.avatar, { size: 'big' })),
      el('div', { class: 'profile__body' }, [
        el('h2', { class: 'profile__name' }, nameOf(id)),
        el('div', { class: 'profile__rank' }, rankBadge(person.rank)),
        el('p', { class: 'profile__next' }, [el('b', {}, `${fmt(person.next[1])} sider`), ` til ${person.next[0]} · ${fmt(pages)} sider læst`]),
        tube(.9, { from: 0 })
      ]),
      el('div', { class: 'profile__medals' }, [el('div', { class: 'eyebrow profile__medals-title' }, `Medaljer · ${person.earned.length} af 12`), medalRow(badgesOf(id))])
    ]),
    el('h2', { class: 'section-title' }, ['Læser nu', el('small', {}, plural(person.reading.length, 'bog', 'bøger'))]),
    person.reading.length
      ? el('div', { class: 'reading-list' }, person.reading.map(book => readingCard(book, id)))
      : el('div', { class: 'empty-state' }, [el('span', { class: 'empty-state__icon' }, '📖'), el('b', {}, 'Ingen bog i gang lige nu'), 'Hvad skal du læse? Find en på ønskehylden eller tilføj en ny.', el('button', { class: 'btn btn--reader' }, '＋ Jeg er gået i gang med en bog')]),
    el('article', { class: 'card bookcase' }, [
      shelfRows([...person.wish.map(book => cover(book, { wish: true, onClick: () => {} })), addTile], { covers: true, label: `Vil læse · ${plural(person.wish.length, 'bog', 'bøger')}` }),
      shelfRows(own.map(book => spine(book, { onClick: () => {} })), { label: `Har læst · ${plural(own.length, 'bog', 'bøger')} · ${fmt(pages)} sider`, empty: 'Her lander dine bøger, når du har læst dem færdig.' })
    ])
  ]));
}

if (view === 'shelf') shelf(params.get('reader') || 'hugo');
else home();
window.__ready = true;
