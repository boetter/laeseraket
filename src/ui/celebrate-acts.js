// Fejringernes udseende: ét element pr. akt. Ingen af dem kender køen eller tiden —
// celebrate.js bestemmer, hvornår de kommer og går. Teksterne er pynt (aria-hidden):
// skærmlæsere får den samme besked gennem lagets live-område.
import { PERSON_GOAL, READERS } from '../config.js';
import { button, el, fmt } from './dom.js';
import { avatar, medal, openSheet, rankBadge } from './kit.js';
import { prizeLine } from './celebrate-plan.js';

const hidden = (tag, attrs, children) => el(tag, { ...attrs, 'aria-hidden': 'true' }, children);
const span = (className, children) => el('span', { class: className }, children);

// Toasten er selv en knap: ét tryk fjerner den (eller åbner Statistik for "… og flere").
function toast({ kind, reader = null, gold = false, label, onPress, children }) {
  const classes = ['toast', 'party-toast', gold ? 'toast--gold' : '', reader ? `reader-${reader.id}` : ''].filter(Boolean).join(' ');
  return el('button', { type: 'button', class: classes, data: { kind }, 'aria-label': label, onClick: onPress }, hidden('span', { class: 'party-toast__body' }, children));
}

export function badgeToast(act, { onPress }) {
  return toast({
    kind: 'badge',
    reader: act.reader,
    label: 'Luk beskeden om den nye medalje',
    onPress,
    children: [
      span('party-toast__medal', medal({ ...act.badge, earned: true }, { size: 'big', fresh: true })),
      span('party-toast__words', [
        span('toast__title', `Ny medalje til ${act.reader.name}!`),
        span('toast__text', `${act.badge.title} — ${act.badge.description}`)
      ])
    ]
  });
}

export function rankToast(act, { onPress }) {
  return toast({
    kind: 'rank',
    reader: act.reader,
    gold: true,
    label: 'Luk beskeden om den nye rang',
    onPress,
    children: [
      avatar(act.reader.id, act.avatar),
      span('party-toast__words', [
        span('toast__title', `${act.reader.name} er steget i rang!`),
        span('party-toast__rank', rankBadge(act.rank))
      ])
    ]
  });
}

export function moreToast(act, { onPress }) {
  return toast({
    kind: 'more',
    label: 'Se alle bedrifter under Statistik',
    onPress,
    children: [span('party-toast__icon', '🏅'), span('party-toast__words', span('toast__text', act.text))]
  });
}

// Det personlige mål: et kort midt på skærmen. Siden bagved kan stadig bruges.
// Strålerne ligger ved siden af kortet (ikke i det), så de altid er bag kortets bund.
export function goalCard(act, { onClose }) {
  const card = el('div', { class: `card card--tint party-card reader-${act.reader.id}`, data: { kind: 'goal' } }, [
    hidden('div', { class: 'party-card__show' }, [
      span('party-card__trophy', '🏆'),
      avatar(act.reader.id, act.avatar, { size: 'big' }),
      span('party-card__title', `${act.reader.name} har nået sit mål!`),
      span('party-card__text', `${fmt(PERSON_GOAL)} sider læst. Vildt godt gået!`)
    ]),
    button('Luk', onClose, 'btn btn--gold party-card__close')
  ]);
  return el('div', { class: 'party-spot' }, [hidden('span', { class: 'party-rays' }), card]);
}

// Milepælen: et bredt banner over den øverste tredjedel med hele familien, der jubler.
export function milestoneBanner(act, { avatars = {}, onPress }) {
  const crowd = READERS.map((reader, index) => el('span', { class: 'party-banner__fan', vars: { '--i': index } }, avatar(reader.id, avatars[reader.id] || '')));
  return el('button', { type: 'button', class: 'party-banner', data: { mark: String(act.mark) }, 'aria-label': 'Luk fejringen', onClick: onPress },
    hidden('span', { class: 'party-banner__inner' }, [
      span('party-banner__eyebrow', `${act.mark} % af rejsen`),
      el('span', { class: 'party-banner__title', vars: { '--len': Math.max(6, String(act.title).length) } }, act.title),
      span('party-banner__text', act.text),
      span('party-banner__crowd', crowd)
    ]));
}

// Hele målet er nået: den eneste fejring, der får lov at standse appen — som en rigtig dialog.
export function openPrizeSheet(act, { onCelebrate, onClose }) {
  return openSheet({
    title: 'MÅLET ER NÅET!',
    className: 'party-prize',
    content: [
      el('p', { class: 'party-prize__lead' }, prizeLine()),
      el('div', { class: 'party-prize__box' }, [
        el('p', { class: 'party-prize__caption' }, 'PRÆMIEN ER JERES'),
        el('p', { class: 'party-prize__prize' }, act.prize || 'Vælg præmien')
      ])
    ],
    actions: ({ close }) => [button('Fejr videre', () => { onCelebrate(); close(); }, 'btn btn--gold btn--big party-prize__go')],
    onClose
  });
}
