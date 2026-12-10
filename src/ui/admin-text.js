// Rene hjælpere til Data-siden: filnavne, CSV, ordlyden i import-arket og synk-status i ord.
// Ingen DOM og ingen lagring her, så det hele kan testes i node (test/admin-view.test.js).
import { READERS } from '../config.js';
import { fmt, plural } from './dom.js';

const nameOf = id => READERS.find(reader => reader.id === id)?.name || String(id ?? '');
const pad = number => String(number).padStart(2, '0');
const localDate = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export const backupFileName = (date = new Date()) => `laeseraket-backup-${localDate(date)}.json`;

// Et regneark må aldrig udføre en celle som formel: "=1+1" bliver til "'=1+1".
const FORMULA = /^[=+\-@]/;
function cell(value) {
  let text = String(value ?? '');
  if (FORMULA.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

// Boglisten til regneark. BOM'en først får Excel til at læse æøå rigtigt.
export function buildCsv(books) {
  const visible = (Array.isArray(books) ? books : []).filter(book => book && !book.deletedAt);
  const header = ['Titel', 'Forfatter', 'Sider', 'Læser', 'Dato', 'Reaktion', 'Kommentar'];
  const rows = [...visible]
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .map(book => [book.title, book.author, book.pages, nameOf(book.reader), book.date, book.emoji, book.comment]);
  return `﻿${[header, ...rows].map(row => row.map(cell).join(',')).join('\r\n')}\r\n`;
}

// Ligner filen overhovedet en kopi fra Læseraketten? Ellers er der intet at vise i et forhåndsark.
export function looksLikeBackup(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && (Array.isArray(value.books) || Array.isArray(value.shelf));
}

// "Hent sikkerhedskopien" giver filen { savedAt, state: "<tilstanden som tekst>", outbox: "<udbakken som tekst>" | null }.
// Den læses ind som enhedens tilstand dengang plus de ændringer, der ventede i udbakken — derefter
// går den gennem samme forhåndsvisning og fletning efter id som enhver anden kopi.
// Alt andet kommer uændret tilbage.
export function unwrapBackup(value) {
  const isPlain = entry => Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry);
  if (!isPlain(value) || typeof value.state !== 'string' || !('savedAt' in value)) return value;
  const parse = text => {
    try {
      return typeof text === 'string' ? JSON.parse(text) : text;
    } catch {
      return null;
    }
  };
  const list = entry => (Array.isArray(entry) ? entry : []);
  const inner = isPlain(parse(value.state)) ? parse(value.state) : {};
  const books = [...list(inner.books)];
  const shelf = [...list(inner.shelf)];
  // Kun familiens egne læsere bliver nøgler, så "__proto__" og lignende aldrig følger med.
  const profiles = {};
  for (const { id } of READERS) {
    if (isPlain(inner.profiles) && Object.hasOwn(inner.profiles, id)) profiles[id] = inner.profiles[id];
  }
  let { prize, prizeUpdatedAt } = inner;
  for (const operation of list(parse(value.outbox)).filter(isPlain)) {
    if (operation.type === 'upsert') books.push(operation.book);
    if (operation.type === 'shelf') shelf.push(operation.item);
    const known = READERS.some(reader => reader.id === operation.reader);
    if (operation.type === 'profile' && known && typeof operation.updatedAt === 'string' && !(profiles[operation.reader]?.updatedAt >= operation.updatedAt)) {
      profiles[operation.reader] = { avatar: operation.avatar, updatedAt: operation.updatedAt };
    }
    if (operation.type === 'settings' && typeof operation.prize === 'string' && typeof operation.updatedAt === 'string' && operation.updatedAt > (typeof prizeUpdatedAt === 'string' ? prizeUpdatedAt : '')) {
      prize = operation.prize;
      prizeUpdatedAt = operation.updatedAt;
    }
  }
  return { ...inner, books, shelf, profiles, prize, prizeUpdatedAt };
}

// Hvor mange poster en import vil sende (samme optælling som importOperations i actions.js).
export const importCount = plan => plan.books.fresh.length + plan.shelf.fresh.length + plan.profiles.length + (plan.prize ? 1 : 0);

// Forhåndsarkets linjer i almindeligt dansk. plan = ctx.actions.previewImport(fil)
export function importSummary(plan) {
  const lines = [];
  const { books, shelf } = plan;
  const nothing = importCount(plan) === 0;
  if (!books.total) lines.push('Filen indeholder ingen læste bøger.');
  else if (nothing) lines.push(`Filen indeholder ${plural(books.total, 'bog', 'bøger')}.`);
  else lines.push(`Filen indeholder ${plural(books.total, 'bog', 'bøger')}. ${fmt(books.fresh.length)} af dem er nye eller nyere end dem, I har.`);
  if (books.total > books.valid) lines.push(`${fmt(books.total - books.valid)} af bøgerne kan ikke læses og springes over.`);
  if (shelf.total) lines.push(`Hyldebøger: ${fmt(shelf.total)}, heraf ${fmt(shelf.fresh.length)} nye.`);
  if (shelf.total > shelf.valid) lines.push(`${fmt(shelf.total - shelf.valid)} af hyldebøgerne kan ikke læses og springes over.`);
  if (plan.profiles.length) lines.push(`Figurer: ${fmt(plan.profiles.length)} nye.`);
  if (plan.prize) lines.push('Præmien i filen er nyere og overtager den nuværende.');
  if (nothing) lines.push('Alt i filen findes allerede her. Der er intet at læse ind.');
  return lines;
}

export const clock = date => date.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });

// Synk-status i ord. status = { phase, pending, lastSync }
export function syncText(status) {
  const waiting = plural(status.pending, 'ændring', 'ændringer');
  if (status.phase === 'syncing') return 'Synkroniserer…';
  if (status.phase === 'offline') {
    return status.pending
      ? `Offline lige nu — ${waiting} venter og sendes, når der er net`
      : 'Offline lige nu — alt er gemt på denne enhed';
  }
  if (status.lastSync instanceof Date) return `Sidst synkroniseret kl. ${clock(status.lastSync)}`;
  return 'Venter på første synkronisering…';
}

// En afvist ændring som en linje, et menneske kan forstå. entry = { operation, status, error, at, attempts }
export function rejectedTitle(operation) {
  const type = operation?.type;
  if (type === 'upsert') return `Bogen “${operation.book?.title || 'uden titel'}”`;
  if (type === 'shelf') return `Hyldebogen “${operation.item?.title || 'uden titel'}”`;
  if (type === 'profile') return `Figur for ${nameOf(operation.reader)}`;
  if (type === 'settings') return 'Præmien';
  return 'En ændring';
}

export function whenText(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.toLocaleDateString('da-DK', { day: 'numeric', month: 'short' })} kl. ${clock(date)}`;
}

// Papirkurven: nyeste sletning først.
export const trashedBooks = books => books.filter(book => book.deletedAt).sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt)));
export const trashedShelf = shelf => (Array.isArray(shelf) ? shelf : []).filter(item => item.deletedAt).sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt)));

export const deletedText = iso => `slettet ${new Date(iso).toLocaleDateString('da-DK', { day: 'numeric', month: 'short' })}`;

export function bookMeta(book) {
  return [nameOf(book.reader), plural(book.pages, 'side', 'sider'), deletedText(book.deletedAt)].join(' · ');
}

export function shelfMeta(item) {
  const parts = [nameOf(item.reader), item.finishedAt ? 'læst færdig' : item.status === 'wish' ? 'vil læse' : 'læser nu'];
  if (item.pages > 0) parts.push(plural(item.pages, 'side', 'sider'));
  parts.push(deletedText(item.deletedAt));
  return parts.join(' · ');
}

export function metaLine({ books, shelf, pending }) {
  const waiting = pending ? `${plural(pending, 'ændring', 'ændringer')} venter på at blive sendt` : 'ingen ændringer venter på at blive sendt';
  return `${plural(books, 'bog', 'bøger')} · ${plural(shelf, 'hyldebog', 'hyldebøger')} · ${waiting}`;
}
