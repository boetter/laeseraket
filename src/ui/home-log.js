// Logbogen: alle læste bøger med søgning, filtre og "Vis flere".
// Filterfelterne bygges én gang; kun listen tegnes om — og kun når det, den viser, har ændret sig.
import { EMOJIS, READERS } from '../config.js';
import { familyStats } from '../derive.js';
import { dateLabel, el, fmt } from './dom.js';
import { cover, field } from './kit.js';
import { openBookDetail } from './sheets.js';
import { DEFAULT_FILTERS, PAGE_SIZE, entryLabel, filterBooks, logCount, logRows, readerName } from './home-logic.js';

const NEW_HIGHLIGHT = 2600;

// open(id): rækken husker kun bogens id — bogen selv slås op, når der trykkes.
function entry(book, open) {
  return el('button', { type: 'button', class: `entry reader-${book.reader}`, data: { id: book.id }, 'aria-label': entryLabel(book), onClick: () => open(book.id) }, [
    el('span', { class: 'entry__cover' }, [cover(book, { size: 'tiny' }), el('span', { class: 'entry__emoji', 'aria-hidden': 'true' }, book.emoji)]),
    el('span', { class: 'home-entry__text' }, [
      el('span', { class: 'entry__title' }, [book.title, book.author ? el('span', {}, ` · ${book.author}`) : null]),
      el('span', { class: 'entry__meta' }, [el('span', { class: 'tag' }, readerName(book.reader)), dateLabel(book.date)]),
      book.comment ? el('span', { class: 'entry__comment' }, `“${book.comment}”`) : null
    ]),
    el('span', { class: 'entry__pages' }, `+${fmt(book.pages)}`)
  ]);
}

const select = (label, name, options) => field(label, el('select', { name }, options.map(([value, text]) => el('option', { value }, text))));

export function createLog(ctx) {
  const filters = { ...DEFAULT_FILTERS };
  let limit = PAGE_SIZE;
  let signature = '';
  let state = ctx.state();
  // Bøgerne genbruges efter id og version, så en uændret række ikke bygges om.
  const cache = new Map();
  const fresh = new Set();

  const count = el('span', { id: 'log-count', class: 'logbook__count' });
  const list = el('div', { id: 'book-log', class: 'log' });
  const search = el('input', { type: 'search', name: 'search', placeholder: 'Titel eller forfatter', autocomplete: 'off' });
  const filterBox = el('div', { class: 'filters' }, [
    el('label', { class: 'field search' }, [el('span', {}, 'Søg'), search]),
    select('Læser', 'reader', [['', 'Alle'], ...READERS.map(reader => [reader.id, reader.name])]),
    field('Måned', el('input', { type: 'month', name: 'month' })),
    select('Reaktion', 'emoji', [['', 'Alle'], ...EMOJIS.map(emoji => [emoji, emoji])]),
    select('Sortér', 'sort', [['date', 'Dato'], ['pages', 'Sidetal'], ['title', 'Titel']])
  ]);
  const heading = el('h2', { class: 'card__title', tabindex: '-1' }, 'Logbog');
  const node = el('article', { class: 'card logbook' }, [
    el('div', { class: 'logbook__head' }, [heading, count]),
    filterBox,
    list
  ]);

  // Nye filtre: start forfra med de første 20.
  filterBox.addEventListener('input', event => {
    const name = event.target.name;
    if (!(name in filters)) return;
    filters[name] = event.target.value;
    limit = PAGE_SIZE;
    render();
  });

  // Lukker arket, og er rækken, der åbnede det, bygget om (rettet) eller væk (slettet), får den nye
  // række med samme bog fokus — ellers logbogens overskrift.
  const open = id => openBookDetail(ctx, id, {
    fallback: () => list.querySelector(`.entry[data-id="${CSS.escape(id)}"]`) || heading
  });

  function rowFor(book) {
    const key = `${book.id}|${book.updatedAt}`;
    if (!cache.has(key)) cache.set(key, entry(book, open));
    const row = cache.get(key);
    row.classList.toggle('home-entry--new', fresh.has(book.id));
    return row;
  }

  function render() {
    const all = state.books.filter(book => !book.deletedAt);
    const found = filterBooks(all, filters);
    const rows = logRows(found, { sort: filters.sort, limit });
    const next = JSON.stringify([filters, limit, rows.map(row => (row.type === 'book' ? `${row.book.id}|${row.book.updatedAt}` : row.key)), [...fresh]]);
    if (next === signature) return;
    signature = next;
    // Den række, der har fokus, sættes ind igen — så fokus flyttes tilbage til den.
    const focused = list.contains(document.activeElement) ? document.activeElement : null;
    const parts = rows.map(row => (row.type === 'month' ? el('h3', { class: 'month-heading' }, row.label) : rowFor(row.book)));
    if (!found.length) parts.push(el('p', { class: 'log__empty' }, all.length ? 'Ingen bøger matcher filtrene.' : 'Her lander bøgerne, når I taster dem ind. Den første venter på jer.'));
    const hidden = found.length - limit;
    if (hidden > 0) {
      parts.push(el('button', { type: 'button', class: 'btn btn--ghost btn--block home-log__more', onClick: showMore }, `Vis flere (${fmt(hidden)})`));
    }
    list.replaceChildren(...parts);
    if (focused && !focused.isConnected) {
      const again = focused.dataset.id ? list.querySelector(`[data-id="${CSS.escape(focused.dataset.id)}"]`) : list.querySelector('.home-log__more');
      again?.focus({ preventScroll: true });
    } else if (focused?.isConnected) {
      focused.focus({ preventScroll: true });
    }
    // Gamle versioner af rettede bøger skal ikke hobe sig op.
    if (cache.size > found.length + 60) {
      const keep = new Set(all.map(book => `${book.id}|${book.updatedAt}`));
      for (const key of cache.keys()) if (!keep.has(key)) cache.delete(key);
    }
  }

  function showMore() {
    limit += PAGE_SIZE;
    render();
  }

  return {
    node,
    update(nextState, change) {
      state = nextState;
      const family = familyStats(state);
      count.textContent = logCount(family.bookCount, family.total);
      // En bog, der lige er landet, lyser kort op.
      for (const book of change?.added || []) {
        fresh.add(book.id);
        setTimeout(() => {
          fresh.delete(book.id);
          for (const row of list.querySelectorAll(`.home-entry--new[data-id="${CSS.escape(book.id)}"]`)) row.classList.remove('home-entry--new');
        }, NEW_HIGHLIGHT);
      }
      render();
    }
  };
}
