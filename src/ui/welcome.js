// Første gang den nye udgave åbnes på en enhed, der kender den gamle: sig goddag, vis hvad der er nyt
// — og først og fremmest, at alle familiens bøger og sider er fulgt med.
import { familyStats } from '../derive.js';
import { button, el, plural } from './dom.js';
import { openSheet } from './kit.js';

const NEWS = [
  { icon: '🪐', title: 'Rumrejsen er i 3D', text: 'Tryk på raketten — eller flyv med hele vejen mod præmien.' },
  { icon: '📚', title: 'Jeres egne boghylder', text: 'Sæt de bøger op, I læser nu, og dem, I gerne vil læse.' },
  { icon: '🏅', title: 'Medaljer og rang', text: 'Saml medaljer, stig i rang, og vælg jeres egen figur.' }
];

// synced: false, når familiens fælles logbog ikke kunne hentes endnu. Så er tallene kun denne
// enheds — og det skal stå klart, så ingen tror, at bøger er blevet væk.
export function carriedText({ bookCount, total }, { synced = true } = {}) {
  const books = `${plural(bookCount, 'bog', 'bøger')} og ${plural(total, 'side', 'sider')}`;
  return synced
    ? `Alle jeres bøger er fløjet med: ${books}.`
    : `På denne enhed ligger ${books}. Familiens fælles logbog bliver hentet, så snart der er forbindelse.`;
}

// Svaret har refresh(state, { synced }), som main.js kalder, når tallene ændrer sig, mens arket er åbent.
export function openWelcome(ctx, { synced = true, onClose = () => {} } = {}) {
  const sheet = openSheet({
    title: 'Raketten er blevet opgraderet! 🚀',
    lead: carriedText(familyStats(ctx.state()), { synced }),
    className: 'sheet--welcome',
    onClose,
    content: el('ul', { class: 'welcome' }, NEWS.map(item => el('li', { class: 'welcome__item' }, [
      el('span', { class: 'welcome__icon', 'aria-hidden': 'true' }, item.icon),
      el('div', { class: 'welcome__text' }, [el('b', {}, item.title), el('span', {}, item.text)])
    ]))),
    actions: ({ close }) => [
      button('Se boghylderne 📚', () => { close(); ctx.navigate('shelf'); }, 'btn btn--ghost'),
      el('button', { type: 'button', class: 'btn btn--primary', autofocus: true, onClick: close }, 'Flyv videre 🚀')
    ]
  });
  const lead = sheet.dialog.querySelector('.sheet__lead');
  return {
    ...sheet,
    refresh(state, options) {
      if (lead) lead.textContent = carriedText(familyStats(state), options);
    }
  };
}
