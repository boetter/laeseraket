// Fejringernes udseende: ét element pr. akt. Ingen af dem kender køen eller tiden —
// celebrate.js bestemmer, hvornår de kommer og går. Teksterne er pynt (aria-hidden):
// skærmlæsere får den samme besked gennem lagets live-område.
import { GOAL, PERSON_GOAL, READERS } from '../config.js';
import { button, el, fmt } from './dom.js';
import { avatar, medal, rankBadge } from './kit.js';
import { joinNames } from './celebrate-plan.js';

const hidden = (tag, attrs, children) => el(tag, { ...attrs, 'aria-hidden': 'true' }, children);
const span = (className, children) => el('span', { class: className }, children);
const GOLDEN_ANGLE = 2.39996;

// Konfetti i læserens farve, lavet af små CSS-stykker: lærredets konfetti har faste farver,
// og her skal det være Hugos grønne eller Maries lyserøde, der regner. Stykkerne spredes med
// den gyldne vinkel, så de fordeler sig jævnt hele vejen rundt uden tilfældighed.
export function confettiBits(count = 26, { spread = 1 } = {}) {
  const bits = Array.from({ length: count }, (_, index) => {
    const angle = index * GOLDEN_ANGLE;
    const reach = (120 + (index * 47) % 110) * spread;
    return el('i', {
      vars: {
        '--x': `${Math.round(Math.cos(angle) * reach)}px`,
        '--y': `${Math.round(Math.sin(angle) * reach * .7 - 50 * spread)}px`,
        '--r': `${(index * 97) % 720 - 360}deg`,
        '--d': `${(index % 5) * 40}ms`
      }
    });
  });
  return hidden('span', { class: 'party-bits' }, bits);
}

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

// Rampelyset: selve medaljen eller rangskjoldet stort midt på skærmen, med barnets hjelm og navn.
// Hele rampelyset er én knap (et tryk springer videre), men det er ikke en dialog: fokus bliver,
// hvor det er, og resten af siden kan bruges imens.
function spotlight({ kind, act, label, onPress, hero, words }) {
  return el('button', { type: 'button', class: `party-spotlight reader-${act.reader.id}`, data: { kind }, 'aria-label': label, onClick: onPress },
    hidden('span', { class: 'party-spotlight__show' }, [
      span('party-spotlight__stage', [span('party-spotlight__rays'), confettiBits(), hero]),
      span('party-spotlight__who', [avatar(act.reader.id, act.avatar), span('party-spotlight__eyebrow', words.eyebrow)]),
      span('party-spotlight__title', words.title),
      span('party-spotlight__text', words.text)
    ]));
}

export function medalSpotlight(act, { onPress }) {
  const coin = medal({ ...act.badge, earned: true });
  coin.append(span('party-spotlight__shine'));
  return spotlight({
    kind: 'badge',
    act,
    label: 'Luk beskeden om den nye medalje',
    onPress,
    hero: span('party-spotlight__coin', coin),
    words: { eyebrow: `Ny medalje til ${act.reader.name}!`, title: act.badge.title, text: act.badge.description }
  });
}

export function rankSpotlight(act, { onPress }) {
  const shield = span('party-shield', [span('party-shield__face', [span('party-shield__star', '★'), span('party-shield__level', String(act.rank.level))])]);
  return spotlight({
    kind: 'rank',
    act,
    label: 'Luk beskeden om den nye rang',
    onPress,
    hero: span('party-spotlight__badge', [span('party-shield__ring'), shield]),
    words: { eyebrow: `${act.reader.name} er nu`, title: `${act.rank.title}!`, text: `Rang ${act.rank.level} af 10` }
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
  return el('div', { class: `party-spot reader-${act.reader.id}` }, [hidden('span', { class: 'party-rays' }), confettiBits(34, { spread: 1.5 }), card]);
}

// Hele familien i en række; hver hjelm hopper, når det er dens tur (--i styrer turen).
const crowd = (avatars, className) => READERS.map((reader, index) => el('span', { class: className, vars: { '--i': index } }, avatar(reader.id, avatars[reader.id] || '')));

// En overskrift med et lysglimt, der fejer hen over bogstaverne: glimtet er en kopi af teksten
// ovenpå, så det kun rammer selve bogstaverne og ikke boksen omkring dem.
const shinyTitle = (className, text, vars = {}) => el('span', { class: `${className} party-shiny`, vars }, [text, hidden('span', { class: 'party-shiny__glint' }, text)]);

// Milepælen: et bredt banner over den øverste tredjedel med hele familien, der jubler.
export function milestoneBanner(act, { avatars = {}, onPress }) {
  return el('button', { type: 'button', class: 'party-banner', data: { mark: String(act.mark) }, 'aria-label': 'Luk fejringen', onClick: onPress },
    hidden('span', { class: 'party-banner__inner' }, [
      span('party-banner__eyebrow', `${act.mark} % af rejsen`),
      shinyTitle('party-banner__title', act.title, { '--len': Math.max(6, String(act.title).length) }),
      span('party-banner__text', act.text),
      span('party-banner__crowd', crowd(avatars, 'party-banner__fan'))
    ]));
}

// Præmiens første sekunder: kun en kæmpe overskrift med hoppende bogstaver over den øverste del
// af skærmen, så fyrværkeriet og raketten, der lander, har hele scenen.
export function prizeHeadline(text = 'MÅLET ER NÅET!') {
  let index = 0;
  const words = text.split(' ').map(word => span('party-headline__word', [...word].map(letter => el('span', { class: 'party-headline__letter', vars: { '--i': index++ } }, letter))));
  return hidden('div', { class: 'party-headline' }, words);
}

// Præmiekortet: en rigtig dialog (fokus, Esc, fokus tilbage bagefter), men med en lys baggrund,
// så fyrværkeriet på siden stadig kan ses. Dialogen ligger i browserens øverste lag over sidens
// konfetti-lærred — derfor har den sit eget lærred, som celebrate.js skyder konfetti på.
export function openPrizeCard(act, { avatars = {}, calm = false, onCelebrate, onClose }) {
  const opener = document.activeElement;
  const canvas = hidden('canvas', { class: 'party-prize__confetti' });
  const close = () => { if (dialog.open) dialog.close(); };
  const celebrate = button('Fejr videre 🎉', () => onCelebrate(), 'btn btn--gold btn--big party-prize__go');
  celebrate.autofocus = true;
  const dialog = el('dialog', { class: `party-prize${calm ? ' party-calm' : ''}`, 'aria-labelledby': 'party-prize-title', 'aria-describedby': 'party-prize-text' }, [
    canvas,
    el('div', { class: 'party-prize__card' }, [
      el('h2', { class: 'party-prize__title', id: 'party-prize-title' }, 'MÅLET ER NÅET!'),
      hidden('div', { class: 'party-prize__crowd' }, crowd(avatars, 'party-prize__fan')),
      el('div', { id: 'party-prize-text' }, [
        el('p', { class: 'party-prize__lead' }, `${fmt(GOAL)} sider læst som familie`),
        el('p', { class: 'party-prize__names' }, `Vildt godt gået, ${joinNames(READERS.map(reader => reader.name))}!`),
        el('div', { class: 'party-gift' }, [
          el('div', { class: 'party-gift__room' }, el('div', { class: 'party-gift__reveal' }, [
            el('p', { class: 'party-gift__caption' }, 'Præmien er jeres:'),
            shinyTitle('party-gift__prize', act.prize || 'Vælg præmien')
          ])),
          hidden('div', { class: 'party-gift__box' }, [span('party-gift__lid'), span('party-gift__body')])
        ])
      ]),
      el('div', { class: 'party-prize__actions' }, [celebrate, button('Luk', close, 'btn btn--big party-prize__close')])
    ])
  ]);
  // Kortet er lukket i det øjeblik, det lukkes — ikke først, når 'close' kommer en opgave senere:
  // så kan en genindlæsning lige efter aldrig nå at bringe præmien tilbage.
  let closed = false;
  const done = () => {
    if (closed) return;
    closed = true;
    onClose();
  };
  new MutationObserver(() => { if (!dialog.open) done(); }).observe(dialog, { attributes: true, attributeFilter: ['open'] });
  dialog.addEventListener('close', () => {
    dialog.remove();
    done();
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  });
  document.body.append(dialog);
  dialog.showModal();
  return { dialog, canvas, close };
}
