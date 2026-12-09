// Første gang den nye udgave åbnes på en enhed, der kender den gamle: sig goddag, vis hvad der er nyt
// — og først og fremmest, at alle familiens bøger og sider er fulgt med.
import { familyStats } from '../derive.js';
import { button, el, fmt, plural } from './dom.js';
import { openSheet } from './kit.js';

const NEWS = [
  { icon: '🪐', title: 'Rumrejsen er i 3D', text: 'Tryk på raketten — eller flyv med hele vejen mod præmien.' },
  { icon: '📚', title: 'Jeres egne boghylder', text: 'Sæt de bøger op, I læser nu, og dem, I gerne vil læse.' },
  { icon: '🏅', title: 'Medaljer og rang', text: 'Saml medaljer, stig i rang, og vælg jeres egen figur.' }
];

export const carriedText = ({ bookCount, total }) => `Alle jeres bøger er fløjet med: ${plural(bookCount, 'bog', 'bøger')} og ${fmt(total)} sider.`;

export function openWelcome(ctx) {
  return openSheet({
    title: 'Raketten er blevet opgraderet! 🚀',
    lead: carriedText(familyStats(ctx.state())),
    className: 'sheet--welcome',
    content: el('ul', { class: 'welcome' }, NEWS.map(item => el('li', { class: 'welcome__item' }, [
      el('span', { class: 'welcome__icon', 'aria-hidden': 'true' }, item.icon),
      el('div', { class: 'welcome__text' }, [el('b', {}, item.title), el('span', {}, item.text)])
    ]))),
    actions: ({ close }) => [
      button('Se boghylderne 📚', () => { close(); ctx.navigate('shelf'); }, 'btn btn--ghost'),
      el('button', { type: 'button', class: 'btn btn--primary', autofocus: true, onClick: close }, 'Flyv videre 🚀')
    ]
  });
}
