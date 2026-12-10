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

// "48,3" — højst én decimal, dansk komma. Rundet ned, så der aldrig står "50 %" eller
// "100 % af målet", før familien faktisk er nået dertil.
export const percentText = total => (Math.floor(total * 1000 / GOAL) / 10).toLocaleString('da-DK', { maximumFractionDigits: 1 });

export const heroSub = total => `${fmt(total)} af ${fmt(GOAL)} sider · ${percentText(total)} % af målet`;

// Mærkaterne under tælleren. action: 'shelf' gør mærkatet til en knap til boghylderne.
export function heroChips(total, family, date = new Date()) {
  const plan = pace(total, date);
  const chips = [];
  if (plan.diff > 0) chips.push({ text: `${plural(plan.diff, 'side', 'sider')} foran planen`, variant: 'good' });
  else if (plan.diff < 0) chips.push({ text: `${plural(-plan.diff, 'side', 'sider')} efter planen`, variant: 'warn' });
  else chips.push({ text: 'Lige på planen', variant: 'good' });
  chips.push({ text: `Dag ${plan.day} af ${plan.days}`, variant: '' });
  if (total >= GOAL) chips.push({ text: 'Målet er nået 🎉', variant: 'good' });
  else chips.push({ text: `≈ ${plural(plan.daily, 'side', 'sider')} om dagen herfra`, variant: '' });
  if (family.readingCount > 0) {
    chips.push({ text: `📖 ${plural(family.pagesInProgress, 'side', 'sider')} på vej i ${plural(family.readingCount, 'bog', 'bøger')}`, variant: 'warn', action: 'shelf' });
  }
  return chips;
}

// null betyder "målet er nået".
export const remainingPages = total => (total >= GOAL ? null : plural(GOAL - total, 'side', 'sider'));

export const journeyMarks = total => MARKS.map(mark => ({
  share: mark / 100,
  label: fmt(GOAL * mark / 100),
  sub: `${mark} %`,
  reached: total >= GOAL * mark / 100
}));

/* ---------- personkortene ---------- */

export const personLabel = stats => `${stats.reader.name}s boghylde: ${plural(stats.pages, 'side', 'sider')}, ${plural(stats.bookCount, 'bog', 'bøger')}`;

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

// Store/små bogstaver og ekstra mellemrum er ligegyldige, når to titler sammenlignes.
const normalized = text => String(text ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('da');

// Alle læserens bøger på hylden, man kan koble en ny læst bog til: det man er i gang med først,
// så det man ønsker sig.
export const shelfCandidates = stats => (stats ? [...stats.reading, ...stats.wish] : []);

// Forslagene over formularen: højst seks, så kortet ikke drukner. En titel kobles stadig til
// alle læserens hyldebøger (shelfCandidates), også dem, der ikke vises her.
export const shelfSuggestions = stats => shelfCandidates(stats).slice(0, 6);

// Må formularen blive ved med at pege på hyldebogen id, efter tilstanden har ændret sig?
// Ja, så længe den står på læserens hylde — og også, når den er blevet til en læst bog (fx sendt
// afsted fra en anden enhed, mens barnet skrev): så siger "Send" nej i stedet for at tælle siderne
// en gang til. Er den fjernet fra hylden (ikke læst), er der intet at koble til.
export function keepsLink(state, id, reader) {
  if (!id || !reader) return false;
  if (state.books.some(book => book.id === id && !book.deletedAt)) return true;
  const item = state.shelf.find(entry => entry.id === id);
  return Boolean(item && !item.deletedAt && !item.finishedAt && item.reader === reader);
}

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

// En dato fra datofeltet (YYYY-MM-DD) — og ikke ude i fremtiden. day: dagens dato i samme form.
// Datoen sammenlignes som tekst, så tidszoner og ur aldrig kommer i vejen.
export function dateProblem(date, day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date ?? ''))) return 'Vælg den dag, bogen blev læst færdig.';
  if (date > day) return 'Datoen kan ikke ligge ude i fremtiden.';
  return '';
}

// Det første, der mangler i "Ny bog læst?" — i den rækkefølge, barnet møder felterne — eller null.
// field: hvor fokus skal hen. message: én kort linje ved knappen.
export function missingField({ reader, title, pages, date }, day) {
  if (!reader) return { field: 'reader', message: 'Vælg først, hvem der har læst bogen.' };
  if (!String(title ?? '').trim()) return { field: 'title', message: 'Skriv bogens titel.' };
  const text = String(pages ?? '').trim();
  const number = Number(text);
  if (!/^\d+$/.test(text) || number < 1 || number > 10_000) return { field: 'pages', message: 'Sidetallet skal være et helt tal fra 1 til 10.000.' };
  const problem = dateProblem(date, day);
  return problem ? { field: 'date', message: problem } : null;
}

// Datofeltet følger med dagen, så længe ingen selv har valgt en anden dato i det: en tablet,
// der står åben natten over, må ikke give morgenens bøger gårsdagens dato.
// Svaret er de nye { value, defaultValue, max } — value er urørt, hvis nogen har valgt selv.
export function followToday({ value, defaultValue }, day) {
  const untouched = !value || value === defaultValue;
  return { value: untouched ? day : value, defaultValue: day, max: day };
}

// Har læseren allerede en anden bog med samme titel i logbogen? Så siger beskeden det —
// det er ingen fejl (man kan sagtens læse en bog to gange), men en dobbelt indtastning ses straks.
export const hasSameTitle = (books, book) => books.some(other => other.id !== book.id && !other.deletedAt
  && other.reader === book.reader && normalized(other.title) === normalized(book.title));

export const addedText = (book, { again = false } = {}) => `“${book.title}” er tilføjet.${again ? ` ${readerName(book.reader)} har allerede en bog med den titel.` : ''}`;

// Hvilke felter i bog-redigeringen er faktisk rettet i forhold til det, formularen blev fyldt med?
// Kun dem sendes, så en rettelse fra en anden enhed i et andet felt aldrig skrives over.
export function changedFields(initial, current) {
  const changed = {};
  for (const [key, value] of Object.entries(current)) {
    if (!(key in initial)) continue;
    const before = key === 'pages' ? String(initial[key]) : initial[key];
    const after = key === 'pages' ? String(value).trim() : value;
    if (after !== before) changed[key] = value;
  }
  return changed;
}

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

export const logCount = (count, total) => `${plural(count, 'bog', 'bøger')} · ${plural(total, 'side', 'sider')}`;

export const entryLabel = book => `${book.title}, ${plural(book.pages, 'side', 'sider')}, ${readerName(book.reader)}, ${dateLabel(book.date, { day: 'numeric', month: 'long', year: 'numeric' })}`;

/* ---------- opsendelsen ---------- */

// Hvad raketten skal gøre, når familiens sider ændrer sig. hidden: siden ligger i baggrunden.
export function launchPlan(change, { hidden = false } = {}) {
  const diff = change.totalAfter - change.totalBefore;
  if (!diff) return null;
  const share = shareOf(change.totalAfter);
  // Sider ned (slettet eller rettet) — eller en helt ny enhed, der henter familiens bøger første
  // gang (change.news === false): raketten glider bare på plads, uden fest.
  if (diff < 0 || change.news === false) return { up: diff > 0, share, total: change.totalAfter, boost: false, say: '', whoosh: false, burst: 0 };
  return { up: true, share, total: change.totalAfter, boost: true, say: `+${plural(diff, 'side', 'sider')}`, whoosh: !hidden || change.local, burst: 60 };
}
