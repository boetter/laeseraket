import { achievementKeys, newAchievements } from './derive.js';
import { visibleBooks } from './state.js';

const pages = books => books.reduce((sum, book) => sum + book.pages, 0);

// Hvad skete der mellem to tilstande? Brugerfladen bruger svaret til at sende raketten
// afsted og fejre — uanset om ændringen kom fra denne enhed eller fra en anden via synk.
//   added / removed: synlige bøger, der er kommet til eller forsvundet (slettet)
//   achievements:    nye milepæle, mål, rang og medaljer (se freshAchievements nedenfor)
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
    achievements: freshAchievements(known, current)
  };
}

const keysOf = value => (value instanceof Set ? value : achievementKeys(value));

// Som newAchievements, men en læser, der er steget flere trin på én gang, har de trin, der blev
// sprunget over, med som lower: de er lige så nye, og fejringen af det højeste trin står også for
// dem. Ellers ville et "Fortryd" huske dem som allerede fejret, og det rigtige trin blev aldrig fejret.
export function freshAchievements(known, current) {
  const before = keysOf(known);
  const after = keysOf(current);
  return newAchievements(before, after).map(item => {
    if (item.type !== 'rank') return item;
    const lower = [];
    for (let level = item.rank.level - 1; level > 0; level--) {
      const key = `rank:${item.reader.id}:${level}`;
      if (after.has(key) && !before.has(key)) lower.push(key);
    }
    return lower.length ? { ...item, lower } : item;
  });
}

// En fejret bedrift, der forsvinder og kommer igen kort efter, er ikke nyt: en bog slettet ved et
// uheld og hentet tilbage med "Fortryd", eller et sidetal rettet ned og op igen. Barnet har set festen.
export const REGAIN_GRACE_MS = 10 * 60_000;
const ACHIEVEMENT_KEY = /^(milestone|rank|badge):/;

// Husker, hvornår fejrede bedrifter holdt op med at holde: lost = { nøgle: tidspunkt i ms }.
// before / after: achievementKeys() før og efter ændringen. owed: nøglerne, hvis fejring stadig
// venter eller står på skærmen — den trækkes tilbage, og intet huskes, så det rigtige øjeblik
// fejres, når det kommer. now: uret i ms (læses aldrig her, så reglen kan testes).
// Svaret: { lost } til indstillingerne og { quiet }: de nøgler, der er kommet tilbage inden for
// fristen og derfor ikke er en bedrift. Et ur, der er gået lidt baglæns, tæller som inden for
// fristen — men højst én frist frem i tiden: et tidspunkt længere ude er skrald (et ur, der gik
// for stærkt, eller en ødelagt værdi), og det må ikke holde en rigtig bedrift tavs i timevis.
// Ældre poster ryger, så indstillingen aldrig vokser.
export function trackLost(lost, before, after, owed, now) {
  const recent = at => at <= now + REGAIN_GRACE_MS && now - at < REGAIN_GRACE_MS;
  const stored = lost && typeof lost === 'object' && !Array.isArray(lost) ? lost : {};
  const next = Object.fromEntries(Object.entries(stored).filter(([key, at]) => ACHIEVEMENT_KEY.test(key) && Number.isFinite(at) && recent(at)));
  const quiet = new Set();
  for (const key of after) {
    if (before.has(key)) continue;
    if (Object.hasOwn(next, key)) quiet.add(key);
    delete next[key];
  }
  for (const key of before) {
    if (!after.has(key) && !owed.has(key)) next[key] = now;
  }
  return { lost: next, quiet };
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
