// Familiens fire kort på forsiden. Hvert kort er en knap til læserens boghylde.
// Knappen selv bygges kun én gang: ved en ændring skiftes indholdet, så fokus bliver siddende.
import { PERSON_GOAL, READERS } from '../config.js';
import { readerStats } from '../derive.js';
import { el, fmt, plural } from './dom.js';
import { avatar, cover, medalRow, rankBadge, tube } from './kit.js';
import { nextRankText, personLabel, personSignature } from './home-logic.js';

function nowReading(item) {
  if (!item) return [el('div', { class: 'person__now-text' }, ['Ingen bog i gang', el('b', {}, 'Vælg en fra hylden →')])];
  const share = item.pages > 0 ? Math.min(1, item.progress / item.pages) : null;
  return [
    cover(item, { size: 'tiny' }),
    el('div', { class: 'person__now-text' }, [
      'Læser nu',
      el('b', {}, item.title),
      share == null ? null : tube(share, { slim: true, label: `Side ${fmt(item.progress)} af ${fmt(item.pages)}` })
    ])
  ];
}

function cardContent(stats, from) {
  const next = nextRankText(stats);
  const share = Math.min(1, stats.goalShare);
  return [
    el('div', { class: 'person__top' }, [
      avatar(stats.reader.id, stats.profile?.avatar),
      el('div', { class: 'home-person__who' }, [el('div', { class: 'person__name' }, stats.reader.name), rankBadge(stats.rank)])
    ]),
    el('div', { class: 'person__pages' }, [
      fmt(stats.pages),
      el('small', {}, `/ ${fmt(PERSON_GOAL)} sider`),
      el('span', { class: 'person__count' }, plural(stats.bookCount, 'bog', 'bøger'))
    ]),
    tube(share, { from, label: `${Math.floor(share * 100 + 1e-9)} % af ${fmt(PERSON_GOAL)} sider` }),
    el('div', { class: 'person__next' }, next.bold ? [el('b', {}, next.bold), next.rest] : next.rest),
    el('div', { class: 'person__now' }, nowReading(stats.reading[0])),
    medalRow(stats.badges)
  ];
}

// animate(): må glasrørene fylde op? (nej i ?still=1 og ved reduceret bevægelse)
export function createPeople(ctx, { animate }) {
  const node = el('section', { class: 'people', 'aria-label': 'Familien' });
  const cards = new Map();

  for (const reader of READERS) {
    const card = el('button', { type: 'button', class: `card card--tint card--action person reader-${reader.id}`, data: { reader: reader.id } });
    card.addEventListener('click', () => ctx.navigate('shelf', reader.id));
    cards.set(reader.id, { node: card, signature: '', share: null });
    node.append(card);
  }

  function update(state) {
    for (const reader of READERS) {
      const stats = readerStats(state, reader.id);
      const entry = cards.get(reader.id);
      const signature = personSignature(stats);
      if (signature === entry.signature) continue;
      const share = Math.min(1, stats.goalShare);
      // Væsken stiger fra det, røret viste før (første gang: fra bunden).
      const from = animate() ? (entry.share ?? 0) : null;
      entry.node.setAttribute('aria-label', personLabel(stats));
      entry.node.replaceChildren(...cardContent(stats, from));
      entry.signature = signature;
      entry.share = share;
    }
  }

  return { node, update };
}
