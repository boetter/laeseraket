// Boghyldens ord og små beregninger: rene funktioner uden DOM, så de kan testes i node.
// Alle tal går gennem fmt() og plural(), så de står med dansk tusindtalsprik overalt.
import { READERS } from '../config.js';
import { clamp, fmt, plural } from './dom.js';

const MAX_PAGES = 10_000;

export const readerName = id => READERS.find(reader => reader.id === id)?.name || '?';
export const isReader = id => READERS.some(reader => reader.id === id);

// Hvilken hylde skal vises? Adressen vinder, så tilbage-knappen og delte links virker;
// ellers den læser, enheden kiggede på sidst; ellers den første i familien.
export function pickReader(param, saved) {
  if (isReader(param)) return param;
  if (isReader(saved)) return saved;
  return READERS[0].id;
}

// "Hugos hylde", men "Marie"s → "Maries". Navne på s får bare en apostrof.
export const possessive = name => (/[sxz]$/i.test(name) ? `${name}'` : `${name}s`);

/* ---------- rang ---------- */

// Linjen under navnet og røret, der viser vejen fra denne rang til den næste.
// strong er den fremhævede del (<b>), rest resten af linjen; label siger det hele til skærmlæsere.
export function rankLine({ pages, rank, nextRank }) {
  const read = `${fmt(pages)} sider læst`;
  if (!nextRank) return { strong: 'Højeste rang nået', rest: ` · ${read}`, label: `Højeste rang nået · ${read}`, share: 1 };
  const strong = `${fmt(nextRank.remaining)} sider`;
  const rest = ` til ${nextRank.title} · ${read}`;
  const span = Math.max(1, nextRank.min - rank.min);
  return { strong, rest, label: `${strong}${rest}`, share: clamp((pages - rank.min) / span, 0, 1) };
}

/* ---------- medaljer ---------- */

const bookCount = target => plural(target, 'bog', 'bøger');

// Hvor langt man er nået mod en medalje, sagt så et barn forstår det.
// badge = { id, earned, progress: { current, target } } fra readerStats().
export function badgeProgressText(badge) {
  if (badge.earned) return 'Opnået! 🎉';
  const { current, target } = badge.progress;
  switch (badge.id) {
    case 'first':
    case 'books5':
    case 'books10':
      return `${fmt(current)} af ${bookCount(target)}`;
    case 'pages1000':
    case 'pages2500':
    case 'goal':
    case 'bonus':
      return `${fmt(current)} af ${fmt(target)} sider`;
    case 'big300':
    case 'big500':
      return current > 0 ? `Tykkeste bog: ${fmt(current)} af ${fmt(target)} sider` : 'Ingen bog læst færdig endnu';
    case 'bookworm':
      return `${fmt(current)} af ${bookCount(target)} på én måned`;
    case 'shelf3':
      return `${fmt(current)} af ${bookCount(target)} på hylden`;
    case 'finisher':
      return 'Ingen bog læst færdig fra hylden endnu';
    default:
      return `${fmt(current)} af ${fmt(target)}`;
  }
}

export const badgeShare = badge => (badge.earned ? 1 : clamp(badge.progress.current / Math.max(1, badge.progress.target), 0, 1));

/* ---------- bogmærket ---------- */

// Procent, men aldrig "100 %" før den sidste side faktisk er læst.
export function percentOf(progress, pages) {
  if (!(pages > 0)) return null;
  const share = clamp(progress / pages, 0, 1);
  const percent = Math.round(share * 100);
  return progress < pages ? Math.min(percent, 99) : 100;
}

// Fremdriften på et "Læser nu"-kort. pages 0 betyder ukendt sidetal: så er der hverken procent eller rør.
export function progressWords({ progress = 0, pages = 0 }) {
  const known = pages > 0;
  const percent = percentOf(progress, pages);
  const share = known ? clamp(progress / pages, 0, 1) : 0;
  if (progress <= 0) return { known, strong: 'Ikke begyndt endnu', rest: '', percent: known ? '0 %' : '', share: 0 };
  return {
    known,
    strong: `Side ${fmt(progress)}`,
    rest: known ? ` af ${fmt(pages)}` : '',
    percent: known ? `${percent} %` : '',
    share
  };
}

// Beskeden, når bogmærket er flyttet. last: den sidste side er nået (så tilbydes "Send bogen afsted").
export function bookmarkMessage(progress, pages) {
  if (pages > 0 && progress >= pages) return { text: 'Du har læst den sidste side! 🎉', last: true };
  const percent = percentOf(progress, pages);
  const where = `Bogmærket står nu på side ${fmt(progress)}`;
  return { text: percent == null ? `${where}.` : `${where} — ${percent} % af bogen!`, last: false };
}

// Et af de hurtige "+10"-tryk: aldrig forbi sidste side (eller appens loft, når sidetallet er ukendt).
export const stepProgress = (progress, step, pages) => clamp(Math.round(Number(progress) || 0) + step, 0, pages > 0 ? pages : MAX_PAGES);

/* ---------- formularer ---------- */

const normalize = title => String(title ?? '').normalize('NFC').trim().toLocaleLowerCase('da');

// Står bogen allerede på læserens hylde? exceptId: bogen, man er ved at rette i.
export function isDuplicate(items, title, exceptId = '') {
  const wanted = normalize(title);
  return Boolean(wanted) && items.some(item => item.id !== exceptId && normalize(item.title) === wanted);
}

// Et talfelt: tomt eller ugyldigt bliver 0 (= ukendt / ikke begyndt).
export const wholeNumber = value => {
  const number = Math.round(Number(String(value ?? '').trim() || 0));
  return Number.isFinite(number) && number > 0 ? number : 0;
};

// Felterne fra "Ny bog på hylden" som de skal sendes til addShelfItem — eller en fejl til arket.
export function addFields(values, { reader, status, existing = [] }) {
  const title = String(values.title ?? '').trim();
  const pages = wholeNumber(values.pages);
  const progress = status === 'reading' ? wholeNumber(values.progress) : 0;
  if (!title) return { error: 'Bogen skal have en titel.' };
  if (isDuplicate(existing, title)) return { error: 'Den bog står allerede på din hylde.' };
  if (pages > 0 && progress > pages) return { error: 'Du kan ikke være nået længere end bogens sidste side.' };
  return { fields: { reader, status, title, author: String(values.author ?? '').trim(), pages, progress, note: String(values.note ?? '').trim() } };
}

/* ---------- signaturer ---------- */

// Hver del af siden bygges kun om, når dens signatur ændrer sig — så synk hvert 10. minut
// ikke får bøgerne til at blinke eller røret til at starte forfra.
export function signatures(stats, avatars) {
  const pick = (list, keys) => list.map(item => keys.map(key => item[key]));
  return {
    head: JSON.stringify([stats.reader.id, avatars]),
    profile: JSON.stringify([stats.reader.id, stats.profile?.avatar || '', stats.pages, stats.rank.level, stats.nextRank?.remaining ?? null, stats.badges.map(badge => [badge.earned, badge.progress.current])]),
    reading: JSON.stringify([stats.reader.id, pick(stats.reading, ['id', 'title', 'author', 'pages', 'progress', 'note'])]),
    wish: JSON.stringify([stats.reader.id, pick(stats.wish, ['id', 'title', 'author'])]),
    read: JSON.stringify([stats.reader.id, pick(stats.books, ['id', 'title', 'pages', 'emoji'])])
  };
}
