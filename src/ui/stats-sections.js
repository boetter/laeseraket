// Byggeklodserne til statistik-siden: nøgletal, kapløbet, rangstigen, medaljetavlen og rejsen.
// Hver funktion bygger én sektion ud fra færdigregnede tal; stats.js afgør, hvornår de bygges om.
import { PERSON_GOAL, RANKS } from '../config.js';
import { el, fmt, plural } from './dom.js';
import { avatar, cover, medal, openSheet, rankBadge, tube } from './kit.js';
import { badgeProgressText, ladderSteps, milestoneSteps, nextRankText, paceSentence, raceOrder, raceShare } from './stats-text.js';

const avatarOf = stats => stats.profile?.avatar || '';

/* ---------- nøgletal ---------- */

function tile(key, caption, value, extra = []) {
  return el('div', { class: 'stats-tile', data: { key } }, [el('span', { class: 'eyebrow' }, caption), ...[].concat(value), ...extra]);
}

const big = text => el('b', { class: 'stats-tile__value' }, text);

export function tiles(family, avatars) {
  const { biggest, topReader } = family;
  return el('div', { class: 'stats-tiles' }, [
    tile('books', 'Bøger i alt', big(fmt(family.bookCount))),
    tile('pages', 'Sider i alt', big(fmt(family.total))),
    tile('average', 'Snit pr. bog', family.bookCount ? [big(fmt(family.average)), el('span', { class: 'stats-tile__unit' }, family.average === 1 ? 'side' : 'sider')] : big('—')),
    tile('biggest', 'Tykkeste bog', biggest
      ? el('span', { class: 'stats-tile__book' }, [cover(biggest, { size: 'tiny' }), el('span', { class: 'stats-tile__text' }, [el('span', { class: 'stats-tile__title' }, biggest.title), el('span', { class: 'stats-tile__unit' }, plural(biggest.pages, 'side', 'sider'))])])
      : big('—')),
    tile('top', 'Flittigste læser', topReader
      ? el('span', { class: `stats-tile__book reader-${topReader.reader.id}` }, [avatar(topReader.reader.id, avatars[topReader.reader.id] || '', { size: 'small' }), el('span', { class: 'stats-tile__text' }, [el('span', { class: 'stats-tile__title' }, topReader.reader.name), el('span', { class: 'stats-tile__unit' }, plural(topReader.pages, 'side', 'sider'))])])
      : big('—'))
  ]);
}

/* ---------- kapløbet mod 5.000 ---------- */

// previous: { [readerId]: andel } fra sidste visning, så rørene stiger fra hvor de var.
export function race(readers, previous, ctx) {
  const ordered = raceOrder(readers);
  const leader = ordered[0]?.pages > 0 ? ordered[0].reader.id : '';
  const rows = ordered.map(stats => {
    const id = stats.reader.id;
    const share = raceShare(stats.pages);
    const from = ctx.reducedMotion() ? share : previous[id] ?? 0;
    previous[id] = share;
    return el('button', {
      type: 'button',
      class: `stats-race__row reader-${id}`,
      data: { reader: id },
      'aria-label': `${stats.reader.name}: ${fmt(stats.pages)} af ${fmt(PERSON_GOAL)} sider, ${plural(stats.bookCount, 'bog', 'bøger')}. Åbn boghylden.`,
      onClick: () => ctx.navigate('shelf', id)
    }, [
      avatar(id, avatarOf(stats)),
      el('span', { class: 'stats-race__who' }, [
        el('span', { class: 'stats-race__name' }, [id === leader ? el('span', { class: 'stats-race__crown', 'aria-hidden': 'true' }, '👑') : null, stats.reader.name]),
        rankBadge(stats.rank)
      ]),
      el('span', { class: 'stats-race__tube' }, tube(share, { from })),
      el('span', { class: 'stats-race__numbers' }, [
        el('b', {}, [fmt(stats.pages), el('small', {}, ` / ${fmt(PERSON_GOAL)} sider`)]),
        el('span', {}, plural(stats.bookCount, 'bog', 'bøger'))
      ])
    ]);
  });
  return el('div', { class: 'stats-race' }, rows);
}

/* ---------- rangstigen ---------- */

export function ladder(readers) {
  const holders = readers.map(stats => ({ id: stats.reader.id, level: stats.rank.level, avatar: avatarOf(stats), name: stats.reader.name }));
  const steps = ladderSteps(holders).map((step, index) => {
    const standing = holders.filter(holder => step.holders.includes(holder.id));
    const names = standing.map(holder => holder.name).join(' og ');
    return el('li', { class: `stats-step${step.reached ? '' : ' stats-step--locked'}${standing.length ? ' stats-step--held' : ''}`, data: { level: String(step.level) }, vars: { '--i': index } }, [
      el('span', { class: 'stats-step__crowd' }, standing.map(holder => avatar(holder.id, holder.avatar, { size: 'small' }))),
      el('span', { class: 'stats-step__block' }, [
        el('span', { class: 'stats-step__level', 'aria-hidden': 'true' }, String(step.level)),
        el('span', { class: 'stats-step__text' }, [
          el('span', { class: 'stats-step__title' }, step.title),
          el('span', { class: 'stats-step__min' }, step.min ? `fra ${fmt(step.min)} sider` : 'start her')
        ]),
        step.reached ? null : el('span', { class: 'stats-step__lock', 'aria-hidden': 'true' }, '🔒'),
        names ? el('span', { class: 'sr-only' }, ` — her står ${names}`) : null
      ])
    ]);
  });
  const hints = readers.map(stats => el('li', { class: `chip chip--reader reader-${stats.reader.id}` }, nextRankText(stats.reader.name, stats)));
  return el('article', { class: 'card stats-ladder' }, [
    el('ol', { class: 'stats-ladder__steps', 'aria-label': `Rangstigen med ${RANKS.length} trin` }, steps),
    el('ul', { class: 'stats-ladder__next' }, hints)
  ]);
}

/* ---------- medaljetavlen ---------- */

function openMedal(stats, badge) {
  return openSheet({
    title: badge.title,
    lead: stats.reader.name,
    className: `stats-medal-sheet reader-${stats.reader.id}`,
    content: [el('div', { class: 'stats-medal-sheet__body' }, [
      medal(badge, { size: 'big' }),
      el('p', { class: 'stats-medal-sheet__description' }, badge.description),
      el('p', { class: `stats-medal-sheet__progress${badge.earned ? ' stats-medal-sheet__progress--earned' : ''}` }, badgeProgressText(badge))
    ])],
    actions: ({ close }) => [el('button', { type: 'button', class: 'btn btn--primary', onClick: close }, 'Luk')]
  });
}

export function medalBoard(readers) {
  return el('div', { class: 'stats-medals' }, readers.map(stats => {
    const earned = stats.badges.filter(badge => badge.earned).length;
    return el('article', { class: `card card--tint stats-medals__card reader-${stats.reader.id}`, data: { reader: stats.reader.id } }, [
      el('div', { class: 'stats-medals__head' }, [
        avatar(stats.reader.id, avatarOf(stats)),
        el('div', {}, [el('h3', { class: 'stats-medals__name' }, stats.reader.name), el('p', { class: 'stats-medals__count' }, `${earned} af ${stats.badges.length} medaljer`)])
      ]),
      el('div', { class: 'medals stats-medals__row' }, stats.badges.map(badge => {
        const node = medal(badge, { onClick: () => openMedal(stats, badge) });
        node.dataset.badge = badge.id;
        return node;
      }))
    ]);
  }));
}

/* ---------- hele rejsen ---------- */

export function journey(list, total, p) {
  const coins = milestoneSteps(list, total).map(step => el('li', { class: `stats-goal${step.reached ? ' stats-goal--reached' : ''}${step.next ? ' stats-goal--next' : ''}` }, [
    el('span', { class: 'stats-goal__coin', 'aria-hidden': 'true' }, [el('span', {}, `${step.mark} %`), step.reached ? el('i', { class: 'stats-goal__check' }, '✓') : null]),
    el('b', { class: 'stats-goal__pages' }, `${fmt(step.pages)} sider`),
    el('span', { class: 'stats-goal__state' }, step.reached ? 'Nået!' : step.next ? `${plural(step.remaining, 'side', 'sider')} tilbage` : 'Senere')
  ]));
  return el('article', { class: 'card stats-journey' }, [
    el('ol', { class: 'stats-journey__goals' }, coins),
    el('p', { class: `stats-journey__pace${p.diff >= 0 ? ' stats-journey__pace--ahead' : ''}` }, paceSentence(total, p))
  ]);
}
