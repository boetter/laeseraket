// "Boghylder": hver læsers egen hylde — figur, rang, medaljer, bøgerne man er i gang med,
// ønskehylden med hologram-bøger og reolen med ryggen af alt, man har læst.
//
// Siden er delt i fem dele (hoved, profil, læser nu, ønskehylde, har læst). Hver del har en
// signatur og bygges kun om, når den ændrer sig: synk hvert 10. minut må ikke få bøgerne til
// at blinke, rørene til at fylde op forfra eller fokus til at forsvinde.
import { readerStats } from '../derive.js';
import { el, fmt, plural } from './dom.js';
import { avatar, book3d, cover, medal, rankBadge, readerPick, shelfRows, spine, tube } from './kit.js';
import { openBookDetail } from './sheets.js';
import { openAddSheet, openAvatarSheet, openBookmarkSheet, openEditSheet, openFinishSheet, openMedalSheet, openMoreSheet, openWishSheet } from './shelf-sheets.js';
import { countStep, percentOf, pickReader, progressWords, rankLine, readingOrder, signatures } from './shelf-words.js';

const avatarsOf = state => Object.fromEntries(Object.entries(state.profiles || {}).map(([id, profile]) => [id, profile.avatar]));
const books = count => plural(count, 'bog', 'bøger');
const COUNT_MS = 1200;   // lige så længe som væsken i røret er om at stige (css/kit.css .tube)

// Hyldens messingskilt: et ikon og en kort tekst.
const plate = (icon, text) => [el('span', { class: 'shelf__icon', 'aria-hidden': 'true' }, icon), text];

// Knapper får en fast nøgle, så fokus kan sættes tilbage på "den samme" knap, når en del bygges om.
const keyed = (node, key) => {
  node.dataset.key = key;
  return node;
};

export function mountShelf(root, ctx) {
  let reader = pickReader('', ctx.prefs.get('reader'));
  let stats = null;
  let seen = {};
  const shares = new Map();   // hvad hvert rør viste sidst — så væsken stiger derfra
  const marks = new Map();    // hvor hvert bogmærke stod sidst — så tallene tæller derfra
  let shown = null;           // id'erne på "Læser nu", sidst delen blev bygget (null: endnu ikke vist)
  let arrived = new Set();    // bøger, der lige er kommet i gang på denne enhed — de hopper ind
  const slots = {
    head: el('div', { class: 'shelf-head' }),
    profile: el('div', { class: 'shelf-slot' }),
    reading: el('div', { class: 'shelf-slot' }),
    wish: el('div', { class: 'shelf-slot' }),
    read: el('div', { class: 'shelf-slot' })
  };
  root.replaceChildren(slots.head, slots.profile, slots.reading, el('article', { class: 'card bookcase', 'aria-label': 'Reolen' }, [slots.wish, slots.read]));

  // Et rør, der husker sin sidste værdi. I still-tilstand og med reduceret bevægelse står det bare.
  function liquid(key, share, options = {}) {
    const before = shares.has(key) ? shares.get(key) : 0;
    shares.set(key, share);
    return tube(share, { ...options, from: calm() ? null : before });
  }

  const calm = () => ctx.still || ctx.reducedMotion();

  // Tallene ved røret tæller med, mens væsken stiger: "Side 121" og "76 %".
  function countUp(node, from, to, format) {
    node.textContent = format(to);
    if (calm() || from === to) return;
    const start = performance.now();
    node.textContent = format(from);
    const tick = now => {
      const t = (now - start) / COUNT_MS;
      node.textContent = format(countStep(from, to, t));
      if (t < 1 && node.isConnected) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  // Hvor fokus skal hen, når et ark lukker, og knappen, der åbnede det, er væk (bogen er fjernet,
  // flyttet eller lige sat på hylden): den første af nøglerne, der findes, ellers "＋ Ny bog på hylden".
  const landing = (...keys) => () => {
    for (const key of keys.filter(Boolean)) {
      const found = root.querySelector(`[data-key="${CSS.escape(key)}"]`);
      if (found) return found;
    }
    return root.querySelector('[data-key="add"]');
  };

  function replace(slot, nodes) {
    const focused = slot.contains(document.activeElement) ? document.activeElement.dataset.key : '';
    slot.replaceChildren(...[].concat(nodes).filter(Boolean));
    if (!focused) return;
    const again = slot.querySelector(`[data-key="${CSS.escape(focused)}"]`);
    if (again) again.focus({ preventScroll: true });
  }

  /* ---------- dele ---------- */

  function renderHead({ state }) {
    const pick = readerPick({
      value: reader,
      avatars: avatarsOf(state),
      label: 'Hvis hylde?',
      onChange(id) {
        ctx.prefs.set('reader', id);
        ctx.navigate('shelf', id);
      }
    });
    for (const node of pick.node.children) keyed(node, `pick:${node.dataset.value}`).dataset.reader = node.dataset.value;
    pick.node.classList.add('shelf-pick');
    const add = keyed(el('button', { type: 'button', class: 'btn btn--primary', onClick: () => openAddSheet(ctx, reader, 'reading', { fallback: id => landing(`mark:${id}`, `wish:${id}`)() }) }, '＋ Ny bog på hylden'), 'add');
    replace(slots.head, [pick.node, add]);
  }

  function renderProfile() {
    const line = rankLine(stats);
    const earned = stats.badges.filter(badge => badge.earned).length;
    replace(slots.profile, el('article', { class: 'card card--tint profile' }, [
      keyed(el('button', { type: 'button', class: 'profile__avatar', 'aria-label': 'Skift figur', onClick: () => openAvatarSheet(ctx, reader) }, avatar(reader, stats.profile?.avatar || '', { size: 'big' })), 'avatar'),
      el('div', { class: 'profile__body' }, [
        el('h2', { class: 'profile__name' }, stats.reader.name),
        el('div', { class: 'profile__rank' }, rankBadge(stats.rank)),
        el('p', { class: 'profile__next' }, [el('b', {}, line.strong), line.rest]),
        liquid(`rank:${reader}`, line.share, { label: line.label })
      ]),
      el('div', { class: 'profile__medals' }, [
        el('div', { class: 'eyebrow profile__medals-title' }, `Medaljer · ${earned} af ${stats.badges.length}`),
        el('div', { class: 'medals' }, stats.badges.map(badge => keyed(medal(badge, { onClick: () => openMedalSheet(ctx, reader, badge) }), `medal:${badge.id}`)))
      ])
    ]));
  }

  // Fremdriften: "Side 121 af 160" og "76 %", der tæller op fra der, hvor bogmærket stod før.
  function progressLine(item, words) {
    if (!words.known || item.progress <= 0) {
      return el('div', { class: 'reading__progress' }, [
        el('span', {}, [el('b', {}, words.strong), words.rest]),
        words.known
          ? el('span', {}, words.percent)
          : keyed(el('button', { type: 'button', class: 'linklike shelf-unknown', 'aria-label': `Sidetal ukendt — skriv sidetallet for ${item.title}`, onClick: () => openEditSheet(ctx, item.id, { fallback: landing(`unknown:${item.id}`, `mark:${item.id}`) }) }, 'Sidetal ukendt'), `unknown:${item.id}`)
      ]);
    }
    const before = marks.has(item.id) ? marks.get(item.id) : 0;
    const page = el('b');
    const percent = el('span');
    countUp(page, before, item.progress, n => `Side ${fmt(n)}`);
    countUp(percent, percentOf(before, item.pages), percentOf(item.progress, item.pages), n => `${n} %`);
    return el('div', { class: 'reading__progress' }, [el('span', {}, [page, words.rest]), percent]);
  }

  function readingCard(item, index) {
    const words = progressWords(item);
    const label = words.known ? `${words.strong}${words.rest} · ${words.percent}` : words.strong;
    const card = el('article', { class: 'card card--tint reading', 'aria-label': item.title }, [
      el('div', { class: 'reading__stage' }, book3d(item, { sway: index === 0 && !ctx.reducedMotion() })),
      el('div', { class: 'reading__body' }, [
        el('div', { class: 'eyebrow' }, 'Læser nu'),
        el('h3', { class: 'reading__title' }, item.title),
        item.author ? el('p', { class: 'reading__author' }, item.author) : null,
        item.note ? el('p', { class: 'reading__note' }, `“${item.note}”`) : null,
        progressLine(item, words),
        words.known ? liquid(`item:${item.id}`, words.share, { label }) : null
      ]),
      el('div', { class: 'reading__actions' }, [
        keyed(el('button', { type: 'button', class: 'btn btn--gold', onClick: () => openBookmarkSheet(ctx, item.id, { fallback: landing(`mark:${item.id}`, 'start') }) }, '🔖 Flyt bogmærket'), `mark:${item.id}`),
        keyed(el('button', { type: 'button', class: 'btn btn--primary', onClick: () => openFinishSheet(ctx, item.id, { fallback: landing('start') }) }, 'Færdig! 🚀'), `finish:${item.id}`)
      ]),
      keyed(el('button', { type: 'button', class: 'btn btn--ghost btn--icon btn--small reading__more shelf-more', 'aria-label': `Mere om ${item.title}`, onClick: () => openMoreSheet(ctx, item.id, { fallback: landing(`more:${item.id}`, `wish:${item.id}`, 'start') }) }, '⋯'), `more:${item.id}`)
    ]);
    card.dataset.id = item.id;
    marks.set(item.id, item.progress);
    if (arrived.has(item.id) && !calm()) card.classList.add('reading--new');
    return card;
  }

  // local: ændringen blev lavet på denne enhed lige nu (ikke hentet ved synk).
  function renderReading({ local }) {
    const list = stats.reading;
    // En bog, man lige er gået i gang med (fx flyttet fra ønskehylden), hopper ind på sin plads —
    // og siden ruller hen til den, for barnet står typisk nede ved ønskehylden. Kommer bogen fra en
    // anden enhed ved synk, står den bare der: siden må aldrig hoppe af sig selv.
    arrived = new Set(local && shown ? list.filter(item => !shown.has(item.id)).map(item => item.id) : []);
    const title = el('h2', { class: 'section-title' }, ['Læser nu', list.length ? el('small', {}, books(list.length)) : null]);
    if (!list.length) {
      replace(slots.reading, [title, el('div', { class: 'empty-state' }, [
        el('span', { class: 'empty-state__icon', 'aria-hidden': 'true' }, '📖'),
        el('b', {}, 'Ingen bog i gang lige nu'),
        'Hvad skal du læse? Find en på ønskehylden eller tilføj en ny.',
        keyed(el('button', { type: 'button', class: 'btn btn--reader', onClick: () => openAddSheet(ctx, reader, 'reading', { fallback: id => landing(`mark:${id}`, `wish:${id}`)() }) }, '＋ Jeg er gået i gang med en bog'), 'start')
      ])]);
      shown = new Set();
      return;
    }
    replace(slots.reading, [title, el('div', { class: 'reading-list' }, list.map(readingCard))]);
    shown = new Set(list.map(item => item.id));
    const first = list.find(item => arrived.has(item.id));
    if (!first) return;
    const card = slots.reading.querySelector(`[data-id="${CSS.escape(first.id)}"]`);
    card.scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' });
    // Kom man hertil fra en anden side (fx "Se hylden", eller efter "Fortryd" på forsiden), står fokus
    // ingen steder. Så følger det med hen til bogen — ellers landede det på sidens overskrift, som
    // siden netop er rullet væk fra, og tastaturet begyndte uden for skærmen.
    const focused = document.activeElement;
    if (!focused || focused === document.body || focused.closest('[hidden]')) {
      card.tabIndex = -1;
      card.focus({ preventScroll: true });
    }
  }

  function renderWish() {
    const covers = stats.wish.map(item => {
      const node = cover(item, { wish: true, label: `Vil læse: ${item.title}`, onClick: () => openWishSheet(ctx, item.id, { fallback: landing(`mark:${item.id}`, 'add-wish') }) });
      node.dataset.id = item.id;
      return keyed(node, `wish:${item.id}`);
    });
    const addTile = keyed(el('button', { type: 'button', class: 'cover cover--add', 'aria-label': 'Tilføj en bog, du vil læse', onClick: () => openAddSheet(ctx, reader, 'wish', { fallback: id => landing(`wish:${id}`, `mark:${id}`, 'add-wish')() }) }, el('span', { 'aria-hidden': 'true' }, [el('b', {}, '+'), 'Tilføj'])), 'add-wish');
    // En tom ønskehylde inviterer i stedet for at stå og gabe.
    const invite = covers.length ? null : el('p', { class: 'shelf__invite', data: { width: '150' } }, [el('b', {}, 'Hvad vil du læse bagefter?'), ' Sæt dine ønsker her.']);
    const label = stats.wish.length ? `Vil læse · ${books(stats.wish.length)}` : 'Vil læse';
    replace(slots.wish, keyed(shelfRows([...covers, addTile, invite].filter(Boolean), { covers: true, label: plate('⭐', label), name: label }), 'wish'));
  }

  function renderRead() {
    // En rigtig reol fyldes op fra venstre: den ældste bog står først.
    // Ryggen husker kun bogens id: bogen slås op, når der trykkes, så en rettelse aldrig bygger på
    // en gammel kopi. Er bogen slettet imens, får den læste hylde fokus bagefter.
    const spines = [...stats.books].reverse().map(book => {
      const key = `spine:${book.id}`;
      const node = spine(book, { label: `Har læst: ${book.title}, ${plural(book.pages, 'side', 'sider')}`, onClick: () => openBookDetail(ctx, book.id, { fallback: landing(key, 'read') }) });
      node.dataset.id = book.id;
      return keyed(node, key);
    });
    const label = stats.books.length ? `Har læst · ${books(stats.books.length)} · ${plural(stats.pages, 'side', 'sider')}` : 'Har læst';
    replace(slots.read, keyed(shelfRows(spines, { label: plate('✅', label), name: label, empty: 'Her kommer dine læste bøger til at stå.' }), 'read'));
  }

  const RENDER = { head: renderHead, profile: renderProfile, reading: renderReading, wish: renderWish, read: renderRead };

  function render(state, local = false) {
    const fresh = readerStats(state, reader);
    if (!fresh) return;
    stats = { ...fresh, reading: readingOrder(fresh.reading) };
    root.className = `view reader-${reader}`;
    const next = signatures(stats, avatarsOf(state));
    for (const [part, draw] of Object.entries(RENDER)) {
      if (seen[part] === next[part]) continue;
      draw({ state, local });
    }
    seen = next;
  }

  render(ctx.state());

  return {
    update(state, change) {
      render(state, change?.local === true);
    },
    show(param) {
      const next = pickReader(param, ctx.prefs.get('reader'));
      if (next !== reader) {
        reader = next;
        shown = null;   // en anden læsers bøger er ikke "nye" — de skal ikke hoppe ind
        render(ctx.state());
      }
      if (param === next && ctx.prefs.get('reader') !== next) ctx.prefs.set('reader', next);
    },
    hide() {}
  };
}
