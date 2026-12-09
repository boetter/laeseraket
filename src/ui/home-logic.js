// Forsidens rene regnestykker og formuleringer: ingen DOM, ingen lagring — så de kan testes
// i node og giver samme tekst på alle enheder. Tallene selv kommer fra derive.js.
import { GOAL, READERS } from '../config.js';
import { pace } from '../derive.js';
import { dateLabel, fmt, plural } from './dom.js';

export const PAGE_SIZE = 20;
export const CHEERS = ['Wroooom!', 'Mod præmien!', 'Læs, læs, læs!', 'Fuld fart!'];
export const MARKS = [25, 50, 75];

export const readerName = id => READERS.find(reader => reader.id === id)?.name || '?';
export const shareOf = total => Math.min(1, Math.max(0, total / GOAL));

// "48,4" — højst én decimal, dansk komma.
export const percentText = total => (total / GOAL * 100).toLocaleString('da-DK', { maximumFractionDigits: 1 });

export const heroSub = total => `${fmt(total)} af ${fmt(GOAL)} sider · ${percentText(total)} % af målet`;

// Mærkaterne under tælleren. action: 'shelf' gør mærkatet til en knap til boghylderne.
export function heroChips(total, family, date = new Date()) {
  const plan = pace(total, date);
  const chips = [];
  if (plan.diff > 0) chips.push({ text: `${fmt(plan.diff)} sider foran planen`, variant: 'good' });
  else if (plan.diff < 0) chips.push({ text: `${fmt(-plan.diff)} sider efter planen`, variant: 'warn' });
  else chips.push({ text: 'Lige på planen', variant: 'good' });
  chips.push({ text: `Dag ${plan.day} af ${plan.days}`, variant: '' });
  if (total >= GOAL) chips.push({ text: 'Målet er nået 🎉', variant: 'good' });
  else chips.push({ text: `≈ ${fmt(plan.daily)} sider om dagen herfra`, variant: '' });
  if (family.readingCount > 0) {
    chips.push({ text: `📖 ${fmt(family.pagesInProgress)} sider på vej i ${plural(family.readingCount, 'bog', 'bøger')}`, variant: 'warn', action: 'shelf' });
  }
  return chips;
}

// null betyder "målet er nået".
export const remainingPages = total => (total >= GOAL ? null : `${fmt(GOAL - total)} sider`);

export const journeyMarks = total => MARKS.map(mark => ({
  share: mark / 100,
  label: fmt(GOAL * mark / 100),
  sub: `${mark} %`,
  reached: total >= GOAL * mark / 100
}));

/* ---------- personkortene ---------- */

export const personLabel = stats => `${stats.reader.name}s boghylde: ${fmt(stats.pages)} sider, ${plural(stats.bookCount, 'bog', 'bøger')}`;

// { bold, rest } til "<b>6 sider</b> til Kometjæger" — eller kun rest på øverste trin.
export function nextRankText(stats) {
  if (!stats.nextRank) return { bold: '', rest: 'Højeste rang nået!' };
  return { bold: plural(stats.nextRank.remaining, 'side', 'sider'), rest: ` til ${stats.nextRank.title}` };
}

// Alt det, et personkort viser: ens tekst = intet at tegne om.
export function personSignature(stats) {
  const now = stats.reading[0];
  return JSON.stringify([
    stats.pages, stats.bookCount, stats.profile?.avatar || '', stats.rank.level, stats.nextRank?.remaining ?? -1,
    now ? [now.id, now.title, now.pages, now.progress] : null,
    stats.badges.map(badge => (badge.earned ? 1 : 0)).join('')
  ]);
}

/* ---------- ny bog: forslag fra hylden ---------- */

const normalized = text => String(text ?? '').trim().toLocaleLowerCase('da');

// Det man er i gang med først, så det man ønsker sig; højst seks, så kortet ikke drukner.
export const shelfSuggestions = stats => (stats ? [...stats.reading, ...stats.wish].slice(0, 6) : []);

// En titel, der staves som en hyldebog (store/små bogstaver og mellemrum er ligegyldige).
export function matchShelfTitle(items, title) {
  const wanted = normalized(title);
  if (!wanted) return null;
  return items.find(item => normalized(item.title) === wanted) || null;
}

// Hvad et tryk på en hyldebog skriver i formularen. Sidetallet røres kun, når det er kendt og
// feltet enten er tomt eller selv blev udfyldt af en hyldebog — barnets eget tal overskrives aldrig.
export function chipFill(item, values, pagesFromChip) {
  const fill = { title: item.title, author: item.author || '' };
  if (item.pages > 0 && (!String(values.pages ?? '').trim() || pagesFromChip)) fill.pages = String(item.pages);
  return fill;
}

// Formularen kan sendes, når der er en læser, en titel og et sidetal over nul.
export const canSubmit = ({ reader, title, pages }) => Boolean(reader) && Boolean(String(title ?? '').trim()) && Number(pages) > 0;

/* ---------- logbogen ---------- */

export const DEFAULT_FILTERS = { search: '', reader: '', month: '', emoji: '', sort: 'date' };

const compareDesc = (a, b) => (a < b ? 1 : a > b ? -1 : 0);
const SORTS = {
  date: (a, b) => compareDesc(a.date, b.date) || compareDesc(a.createdAt, b.createdAt),
  pages: (a, b) => b.pages - a.pages || compareDesc(a.date, b.date),
  title: (a, b) => a.title.localeCompare(b.title, 'da') || compareDesc(a.date, b.date)
};

// Søg, filtrér og sortér synlige bøger. Rører aldrig listen, den får.
export function filterBooks(books, filters = {}) {
  const { search, reader, month, emoji, sort } = { ...DEFAULT_FILTERS, ...filters };
  const words = normalized(search);
  const matches = book => (!reader || book.reader === reader)
    && (!month || String(book.date).startsWith(month))
    && (!emoji || book.emoji === emoji)
    && (!words || normalized(`${book.title} ${book.author}`).includes(words));
  return books.filter(book => !book.deletedAt && matches(book)).sort(SORTS[sort] || SORTS.date);
}

// Rækkerne i logbogen: en måneds-overskrift før hver ny måned (kun når der sorteres efter dato).
export function logRows(books, { sort = 'date', limit = PAGE_SIZE } = {}) {
  const rows = [];
  let month = '';
  for (const book of books.slice(0, limit)) {
    const key = String(book.date).slice(0, 7);
    if (sort === 'date' && key !== month) {
      month = key;
      rows.push({ type: 'month', key, label: dateLabel(`${key}-01`, { month: 'long', year: 'numeric' }) });
    }
    rows.push({ type: 'book', book });
  }
  return rows;
}

export const logCount = (count, total) => `${plural(count, 'bog', 'bøger')} · ${fmt(total)} sider`;

export const entryLabel = book => `${book.title}, ${fmt(book.pages)} sider, ${readerName(book.reader)}, ${dateLabel(book.date, { day: 'numeric', month: 'long', year: 'numeric' })}`;

/* ---------- opsendelsen ---------- */

// Hvad raketten skal gøre, når familiens sider ændrer sig. hidden: siden ligger i baggrunden.
export function launchPlan(change, { hidden = false } = {}) {
  const diff = change.totalAfter - change.totalBefore;
  if (!diff) return null;
  const share = shareOf(change.totalAfter);
  // Sider ned (slettet eller rettet) — eller en helt ny enhed, der henter familiens bøger første
  // gang (change.news === false): raketten glider bare på plads, uden fest.
  if (diff < 0 || change.news === false) return { up: diff > 0, share, total: change.totalAfter, boost: false, say: '', whoosh: false, burst: 0 };
  return { up: true, share, total: change.totalAfter, boost: true, say: `+${fmt(diff)} sider`, whoosh: !hidden || change.local, burst: 60 };
}
