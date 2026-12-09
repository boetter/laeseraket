// Fejringernes drejebog: hvad skal vises, i hvilken rækkefølge og med hvilke ord.
// Rene funktioner uden DOM, lyd eller lagring — så reglerne kan testes linje for linje,
// og så alle enheder i familien fejrer præcis det samme.
import { GOAL, PERSON_GOAL, READERS } from '../config.js';
import { fmt, plural } from './dom.js';

// Flere end fire store øjeblikke på én gang drukner hinanden; resten samles i én besked.
export const MAX_FULL_ACTS = 4;
export const MAX_QUEUE = 8;

const FULL_KINDS = new Set(['prize', 'milestone', 'goal', 'rank', 'badge']);
// Milepæle og præmien er familiens største øjeblikke: dem smider køen aldrig ud.
const KEEP_KINDS = new Set(['prize', 'milestone']);
const TYPE_ORDER = ['milestone', 'goal', 'rank', 'badge'];
// Medaljer og rang er det, børnene læser én bog mere for: de får hele skærmen et øjeblik.
// Kommer der mange på én gang (en import, første synk på en ny enhed), er det kun de første,
// der får scenen — ellers står familien og venter et halvt minut på at kunne bruge appen.
export const MAX_SPOTLIGHTS = 2;
const SPOT_KINDS = new Set(['badge', 'rank']);
const TITLE_ROOM = 48;

export const MILESTONE_WORDS = {
  25: { title: 'Første etape klaret!', text: '5.000 sider — I har nået Månen.' },
  50: { title: 'HALVVEJS!', text: '10.000 sider — halvdelen af rejsen er fløjet.' },
  75: { title: 'Sidste etape!', text: '15.000 sider — nu kan I se præmien.' }
};

const readerIndex = reader => {
  const index = READERS.findIndex(entry => entry.id === reader?.id);
  return index < 0 ? READERS.length : index;
};
const nameOf = id => READERS.find(reader => reader.id === id)?.name || '';
const avatarOf = (state, reader) => state?.profiles?.[reader?.id]?.avatar || '';
const sumPages = books => books.reduce((sum, book) => sum + (Number(book.pages) || 0), 0);

// "Marie, Jacob, Alfred og Hugo"
export function joinNames(names) {
  if (names.length < 2) return names.join('');
  return `${names.slice(0, -1).join(', ')} og ${names.at(-1)}`;
}

// En meget lang titel må ikke fylde hele beskeden nederst på skærmen.
export function shortTitle(title, room = TITLE_ROOM) {
  const text = String(title ?? '').trim();
  return text.length > room ? `${text.slice(0, room - 1).trimEnd()}…` : text;
}

// Nyt fra de andre enheder: én bog nævnes ved navn, flere samles i én linje.
export function newsText(books) {
  const pages = `+${fmt(sumPages(books))} sider`;
  if (books.length === 1) {
    const [book] = books;
    return `🚀 ${nameOf(book.reader) || 'Familien'} har læst “${shortTitle(book.title)}” · ${pages}`;
  }
  const readers = READERS.filter(reader => books.some(book => book.reader === reader.id)).map(reader => reader.name);
  const from = readers.length && readers.length <= 2 ? joinNames(readers) : 'familien';
  return `🚀 ${fmt(books.length)} nye bøger fra ${from} · ${pages}`;
}

export const moreText = count => `… og ${plural(count, 'bedrift', 'bedrifter')} mere. Se dem under Statistik.`;

// Samme bedrift kan komme to gange, når flere ændringer er lagt sammen (mergeChanges).
// En læser, der er steget flere trin på én gang, fejres kun for det højeste.
function tidy(achievements) {
  const list = Array.isArray(achievements) ? achievements.filter(item => item && TYPE_ORDER.includes(item.type)) : [];
  const seen = new Set();
  const bestRank = new Map();
  for (const item of list) {
    if (item.type !== 'rank') continue;
    const best = bestRank.get(item.reader?.id);
    if (!best || item.rank.level > best.rank.level) bestRank.set(item.reader?.id, item);
  }
  const unique = list.filter(item => {
    if (item.type === 'rank' && bestRank.get(item.reader?.id) !== item) return false;
    const key = item.type === 'milestone' ? `m:${item.mark}`
      : item.type === 'badge' ? `b:${item.reader?.id}:${item.badge?.id}`
      : `${item.type}:${item.reader?.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // Stabil sortering: type først, så familiens rækkefølge — lige ting beholder leveringsordenen.
  return unique
    .map((item, index) => ({ item, index }))
    .sort((a, b) => TYPE_ORDER.indexOf(a.item.type) - TYPE_ORDER.indexOf(b.item.type)
      || (a.item.type === 'milestone' ? b.item.mark - a.item.mark : readerIndex(a.item.reader) - readerIndex(b.item.reader))
      || a.index - b.index)
    .map(entry => entry.item);
}

function toAct(item, state) {
  if (item.type === 'milestone') {
    if (item.mark >= 100) return { kind: 'prize', prize: typeof state?.prize === 'string' ? state.prize : '' };
    const words = MILESTONE_WORDS[item.mark] || { title: `${item.mark} %`, text: `${fmt(item.pages)} sider` };
    return { kind: 'milestone', mark: item.mark, pages: item.pages, title: words.title, text: words.text };
  }
  const base = { kind: item.type, reader: item.reader, avatar: avatarOf(state, item.reader) };
  if (item.type === 'rank') return { ...base, rank: item.rank };
  if (item.type === 'badge') return { ...base, badge: item.badge };
  return base;
}

// Hvem kommer på scenen, når der er for mange? Prioriteten er typernes rækkefølge, men en læser,
// der både når sit mål og stiger i rang, får kun målet — så en anden læsers rang kan komme med.
function pickFull(items) {
  if (items.length <= MAX_FULL_ACTS) return items;
  const goalReaders = new Set(items.filter(item => item.type === 'goal').map(item => item.reader?.id));
  const preferred = items.filter(item => !(item.type === 'rank' && goalReaders.has(item.reader?.id)));
  return preferred.slice(0, MAX_FULL_ACTS);
}

// change = { local, news, totalBefore, totalAfter, added, removed, achievements } fra main.js.
export function planCelebrations(change, state) {
  if (!change || change.news === false) return [];
  const acts = [];
  const added = Array.isArray(change.added) ? change.added.filter(book => book && !book.deletedAt) : [];
  if (!change.local && added.length) acts.push({ kind: 'news', text: newsText(added) });

  const items = tidy(change.achievements);
  // Flere milepæle på én gang (fx en stor import): kun den højeste fejres.
  const top = items.find(item => item.type === 'milestone');
  const rest = items.filter(item => item.type !== 'milestone');
  const candidates = top ? [top, ...rest] : rest;
  const chosen = pickFull(candidates);
  acts.push(...chosen.map(item => toAct(item, state)));
  const left = candidates.length - chosen.length;
  if (left > 0) acts.push({ kind: 'more', count: left, text: moreText(left) });
  return acts;
}

// Køen må aldrig vokse ud over max: de ældste små fejringer ryger først, milepæle bliver.
// kindOf gør, at funktionen både virker på akter og på køens { act, local }-poster.
export function capQueue(items, max = MAX_QUEUE, kindOf = item => item.kind) {
  const kept = [...items];
  let index = 0;
  while (kept.length > max && index < kept.length) {
    if (KEEP_KINDS.has(kindOf(kept[index]))) index++;
    else kept.splice(index, 1);
  }
  return kept;
}

// Markerer, hvilke af en samlet levering der får rampelyset (spotlight: true); resten bliver toasts.
export function withSpotlights(acts, max = MAX_SPOTLIGHTS) {
  let left = max;
  return acts.map(act => {
    if (!SPOT_KINDS.has(act?.kind)) return act;
    const spotlight = left > 0;
    if (spotlight) left--;
    return { ...act, spotlight };
  });
}

// Konfetti-regn: mange små udbrud spredt ud over hele bredden og et par sekunder, i stedet for ét
// stort udbrud midt på skærmen. Hver bølge forskyder sine kolonner, så regnen dækker jævnt.
// Giver [{ at (ms), x, y (andele 0..1), count }] — selve affyringen klarer celebrate.js.
export function confettiRain({ duration = 3000, waves = 6, columns = 3, count = 40, top = .22 } = {}) {
  const bursts = [];
  for (let wave = 0; wave < waves; wave++) {
    const shift = wave % 2 ? .75 : .25;
    for (let column = 0; column < columns; column++) {
      bursts.push({ at: Math.round(wave * duration / waves), x: (column + shift) / columns, y: wave % 2 ? top + .08 : top, count });
    }
  }
  return bursts;
}

export const isFullAct = act => FULL_KINDS.has(act?.kind);

// Den fulde tekst til skærmlæsere; de synlige fejringer er pynt (aria-hidden) ved siden af.
export function actText(act) {
  const name = act.reader?.name || '';
  switch (act.kind) {
    case 'badge': return `Ny medalje til ${name}: ${act.badge.title}`;
    case 'rank': return `${name} er steget i rang: ${act.rank.title}, niveau ${act.rank.level}`;
    case 'goal': return `${name} har nået sit mål: ${fmt(PERSON_GOAL)} sider læst. Vildt godt gået!`;
    case 'milestone': return `${act.title} ${act.text}`;
    case 'prize': return `Målet er nået! ${prizeLine()} Præmien: ${act.prize || 'Vælg præmien'}`;
    default: return act.text || '';
  }
}

export const prizeLine = () => `${fmt(GOAL)} sider læst som familie. Vildt godt gået, ${joinNames(READERS.map(reader => reader.name))}.`;
