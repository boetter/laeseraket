import { newAchievements } from './derive.js';
import { visibleBooks } from './state.js';

const pages = books => books.reduce((sum, book) => sum + book.pages, 0);

// Hvad skete der mellem to tilstande? Brugerfladen bruger svaret til at sende raketten
// afsted og fejre — uanset om ændringen kom fra denne enhed eller fra en anden via synk.
//   added / removed: synlige bøger, der er kommet til eller forsvundet (slettet)
//   achievements:    nye milepæle, mål, rang og medaljer (se newAchievements i derive.js)
// known / current: bedrifterne før og efter som færdige Set fra achievementKeys(), så de ikke skal
// regnes ud igen — uden dem regnes de ud af tilstandene.
export function describeChange(before, after, known = before, current = after) {
  const was = visibleBooks(before);
  const now = visibleBooks(after);
  const wasIds = new Set(was.map(book => book.id));
  const nowIds = new Set(now.map(book => book.id));
  return {
    totalBefore: pages(was),
    totalAfter: pages(now),
    added: now.filter(book => !wasIds.has(book.id)),
    removed: was.filter(book => !nowIds.has(book.id)),
    achievements: newAchievements(known, current)
  };
}

// Flere ændringer i træk set som én: fra før den første til efter den sidste. Bruges, når
// en visning ikke var fremme, mens ændringerne kom, og skal have det hele at vide på én gang.
// En bog, der både kom og forsvandt undervejs, tæller ikke med.
export function mergeChanges(first, second) {
  if (!first) return second;
  if (!second) return first;
  const gone = new Set(second.removed.map(book => book.id));
  const back = new Set(second.added.map(book => book.id));
  return {
    ...first,
    ...second,
    local: Boolean(first.local || second.local),
    news: Boolean(first.news || second.news),
    totalBefore: first.totalBefore,
    totalAfter: second.totalAfter,
    added: [...first.added.filter(book => !gone.has(book.id)), ...second.added.filter(book => !first.removed.some(old => old.id === book.id))],
    removed: [...first.removed.filter(book => !back.has(book.id)), ...second.removed.filter(book => !first.added.some(old => old.id === book.id))],
    achievements: [...first.achievements, ...second.achievements]
  };
}
