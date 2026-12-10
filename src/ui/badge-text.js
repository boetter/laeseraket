// Medaljernes ord. Boghylden og statistik-siden viser de samme medaljer og skal sige det samme om dem.
// Ingen DOM her, så alt kan testes i node.
import { clamp, fmt, plural } from './dom.js';

// Medaljens fremskridt i ord, som et barn kan læse. badge = readerStats(...).badges[i]
export function badgeProgressText(badge) {
  if (badge.earned) return 'Opnået! 🎉';
  const { current, target } = badge.progress;
  switch (badge.id) {
    case 'first':
    case 'books5':
    case 'books10':
      return `${fmt(current)} af ${plural(target, 'bog', 'bøger')}`;
    case 'pages1000':
    case 'pages2500':
    case 'goal':
    case 'bonus':
      return `${fmt(current)} af ${fmt(target)} sider — ${plural(target - current, 'side', 'sider')} tilbage`;
    case 'big300':
    case 'big500':
      return current > 0
        ? `Din tykkeste bog har ${plural(current, 'side', 'sider')}. Find en på ${fmt(target)} sider eller mere`
        : `Ingen bøger endnu. Find en på ${fmt(target)} sider eller mere`;
    case 'bookworm':
      return `${fmt(current)} af ${plural(target, 'bog', 'bøger')} på én måned`;
    case 'shelf3':
      return `${fmt(current)} af ${plural(target, 'bog', 'bøger')} på din boghylde`;
    case 'finisher':
      return 'Læs en bog færdig, som står på din boghylde';
    default:
      return `${fmt(current)} af ${fmt(target)}`;
  }
}

// Hvor fyldt medaljens glasrør er: 1 når den er opnået, ellers andelen af vejen.
export const badgeShare = badge => (badge.earned ? 1 : clamp(badge.progress.current / Math.max(1, badge.progress.target), 0, 1));
