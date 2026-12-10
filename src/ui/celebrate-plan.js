// Fejringernes drejebog: hvad skal vises, i hvilken rækkefølge og med hvilke ord.
// Rene funktioner uden DOM, lyd eller lagring — så reglerne kan testes linje for linje,
// og så alle enheder i familien fejrer præcis det samme.
import { freshAchievements } from '../changes.js';
import { GOAL, PERSON_GOAL, RANKS, READERS } from '../config.js';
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
  const pages = `+${plural(sumPages(books), 'side', 'sider')}`;
  if (books.length === 1) {
    const [book] = books;
    return `🚀 ${nameOf(book.reader) || 'Familien'} har læst “${shortTitle(book.title)}” · ${pages}`;
  }
  const readers = READERS.filter(reader => books.some(book => book.reader === reader.id)).map(reader => reader.name);
  const from = readers.length && readers.length <= 2 ? joinNames(readers) : 'familien';
  return `🚀 ${fmt(books.length)} nye bøger fra ${from} · ${pages}`;
}

export const moreText = count => `… og ${plural(count, 'bedrift', 'bedrifter')} mere. Se dem under Statistik.`;

const levelOf = key => Number(String(key).split(':')[2]);
const readerOf = key => String(key).split(':')[1];
const byLevel = (a, b) => levelOf(b) - levelOf(a);

// Samme bedrift kan komme to gange, når flere ændringer er lagt sammen (mergeChanges).
// En læser, der er steget flere trin på én gang, fejres kun for det højeste — men den fejring
// står også for de trin, der blev sprunget over (lower, højeste først), ligesom en milepæl.
function tidy(achievements) {
  const list = Array.isArray(achievements) ? achievements.filter(item => item && TYPE_ORDER.includes(item.type)) : [];
  const seen = new Set();
  const bestRank = new Map();
  const rankKeys = new Map();
  for (const item of list) {
    if (item.type !== 'rank') continue;
    const id = item.reader?.id;
    const best = bestRank.get(id);
    if (!best || item.rank.level > best.rank.level) bestRank.set(id, item);
    rankKeys.set(id, new Set([...(rankKeys.get(id) || []), achievementKey(item), ...(Array.isArray(item.lower) ? item.lower : [])]));
  }
  const unique = list.filter(item => {
    if (item.type === 'rank' && bestRank.get(item.reader?.id) !== item) return false;
    const key = item.type === 'milestone' ? `m:${item.mark}`
      : item.type === 'badge' ? `b:${item.reader?.id}:${item.badge?.id}`
      : `${item.type}:${item.reader?.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map(item => {
    if (item.type !== 'rank') return item;
    const lower = [...rankKeys.get(item.reader?.id)].filter(key => levelOf(key) < item.rank.level).sort(byLevel);
    return { ...item, lower };
  });
  // Stabil sortering: type først, så familiens rækkefølge — lige ting beholder leveringsordenen.
  return unique
    .map((item, index) => ({ item, index }))
    .sort((a, b) => TYPE_ORDER.indexOf(a.item.type) - TYPE_ORDER.indexOf(b.item.type)
      || (a.item.type === 'milestone' ? b.item.mark - a.item.mark : readerIndex(a.item.reader) - readerIndex(b.item.reader))
      || a.index - b.index)
    .map(entry => entry.item);
}

// Bedriftens nøgle, præcis som achievementKeys() i derive.js skriver den. Det personlige mål er
// medaljen 'goal', og præmien er milepælen 100.
export function achievementKey(item) {
  if (item?.type === 'milestone') return `milestone:${item.mark}`;
  if (item?.type === 'goal') return `badge:${item.reader?.id}:goal`;
  if (item?.type === 'rank') return `rank:${item.reader?.id}:${item.rank?.level}`;
  return `badge:${item?.reader?.id}:${item?.badge?.id}`;
}

const milestoneItem = mark => ({ type: 'milestone', mark, pages: GOAL * mark / 100 });
const markOf = key => Number(String(key).slice('milestone:'.length));

// Hver akt bærer nøglen til den bedrift, den fejrer: holder bedriften ikke længere (et "Fortryd"),
// trækkes akten tilbage. En milepæl husker også de lavere milepæle fra samme ændring (lower), så
// et 75 %-banner, der ikke længere holder, kan blive til det HALVVEJS, der stadig gør.
// En rang husker på samme måde de trin, den står for, så den kan blive til det højeste, der holder.
function toAct(item, state, lower = []) {
  const keys = [achievementKey(item)];
  const below = lower.length ? { lower } : {};
  if (item.type === 'milestone') {
    if (item.mark >= 100) return { kind: 'prize', prize: typeof state?.prize === 'string' ? state.prize : '', keys, ...below };
    const words = MILESTONE_WORDS[item.mark] || { title: `${item.mark} %`, text: plural(item.pages, 'side', 'sider') };
    return { kind: 'milestone', mark: item.mark, pages: item.pages, title: words.title, text: words.text, keys, ...below };
  }
  const base = { kind: item.type, reader: item.reader, avatar: avatarOf(state, item.reader), keys };
  if (item.type === 'rank') return { ...base, rank: item.rank, ...below };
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
  if (!change.local && added.length) acts.push({ kind: 'news', text: newsText(added), books: added.map(book => book.id) });

  const items = tidy(change.achievements);
  // Flere milepæle på én gang (fx en stor import): kun den højeste fejres.
  const marks = items.filter(item => item.type === 'milestone');
  const [top] = marks;
  const rest = items.filter(item => item.type !== 'milestone');
  const candidates = top ? [top, ...rest] : rest;
  const chosen = pickFull(candidates);
  const lower = marks.slice(1).map(achievementKey);
  acts.push(...chosen.map(item => toAct(item, state, item === top ? lower : item.lower || [])));
  const left = candidates.filter(item => !chosen.includes(item));
  if (left.length) acts.push(moreAct(left));
  return acts;
}

// "… og N bedrifter mere": tæller kun de bedrifter, der står i den; sprungne rangtrin står i lower.
function moreAct(items) {
  const lower = items.flatMap(item => item.lower || []);
  return { kind: 'more', count: items.length, text: moreText(items.length), keys: items.map(achievementKey), ...(lower.length ? { lower } : {}) };
}

// Nøglerne, en akt står for: dem, der skal holde, og dem, den kan falde tilbage på.
export const actKeys = act => [...(Array.isArray(act?.keys) ? act.keys : []), ...(Array.isArray(act?.lower) ? act.lower : [])];

// Holder aktens grundlag stadig? holding er achievementKeys() for tilstanden nu.
// Svaret er akten selv (uændret), en omskrevet akt — eller null, når der ikke er noget at fejre.
// En akt uden nøgler (fx fra prøvebænken) står, som den er.
export function reviseAct(act, holding, state) {
  if (!act) return null;
  const holds = key => holding.has(key);
  if (act.kind === 'news') {
    if (!Array.isArray(act.books)) return act;
    const visible = new Map((Array.isArray(state?.books) ? state.books : []).filter(book => book && !book.deletedAt).map(book => [book.id, book]));
    const books = act.books.map(id => visible.get(id)).filter(Boolean);
    if (!books.length) return null;
    return books.length === act.books.length ? act : { ...act, books: books.map(book => book.id), text: newsText(books) };
  }
  if (!Array.isArray(act.keys)) return act;
  if (act.kind === 'more') {
    if (actKeys(act).every(holds)) return act;
    // Det, der stadig holder — for en rang, der ikke længere holder, det højeste lavere trin, der gør.
    const below = Array.isArray(act.lower) ? act.lower : [];
    const under = (top, key) => key.startsWith('rank:') && readerOf(key) === readerOf(top) && levelOf(key) < levelOf(top);
    const keys = act.keys.map(key => (holds(key) ? key : below.filter(other => under(key, other) && holds(other)).sort(byLevel)[0])).filter(Boolean);
    if (!keys.length) return null;
    const lower = below.filter(key => holds(key) && keys.some(top => top.startsWith('rank:') && under(top, key)));
    const revised = { ...act, keys, count: keys.length, text: moreText(keys.length), lower };
    if (!lower.length) delete revised.lower;
    return revised;
  }
  if (act.keys.every(holds)) return act;
  // En milepæl eller rang, der ikke længere holder, kan blive til den højeste lavere, der stadig gør.
  const lower = Array.isArray(act.lower) ? act.lower : [];
  const index = lower.findIndex(holds);
  if (index < 0) return null;
  if (['milestone', 'prize'].includes(act.kind)) return toAct(milestoneItem(markOf(lower[index])), state, lower.slice(index + 1));
  const rank = RANKS.find(entry => entry.level === levelOf(lower[index]));
  if (act.kind !== 'rank' || !rank) return null;
  const spot = 'spotlight' in act ? { spotlight: act.spotlight } : {};
  return { ...toAct({ type: 'rank', reader: act.reader, rank }, state, lower.slice(index + 1)), ...spot };
}

// Køen efter en tilbagetrækning: de ventende akter med nøgler planlægges forfra ud fra det, de
// stadig står for — som drejebogen ville have planlagt netop de bedrifter, så en "… og N mere",
// der nu er plads til, bliver til rigtige akter. Enhedens egne bedrifter først, som i resume().
// Nyheder og prøvebænkens akter bliver på deres pladser; de nye akter tager de gamles.
// entries er køens { act, local, fixed }-poster; holding er achievementKeys() for tilstanden nu.
export function replanQueue(entries, holding, state) {
  const keyed = entry => !entry.fixed && entry.act?.kind !== 'news' && Array.isArray(entry.act?.keys);
  const planned = owedAchievements(owedKeys(entries.filter(keyed)), holding).flatMap(({ local, achievements }) =>
    withSpotlights(planCelebrations({ local, news: true, added: [], removed: [], achievements }, state)).map(act => ({ act, local, fixed: false })));
  let left = entries.filter(keyed).length;
  const queue = [];
  for (const entry of entries) {
    if (!keyed(entry)) queue.push(entry);
    else if (--left > 0) queue.push(...planned.splice(0, 1));
    else queue.push(...planned.splice(0));
  }
  return queue;
}

// Milepælene, en akt fejrer, når den vises: dens egen og de lavere fra samme ændring, der holder.
// Den gamle udgave af appen husker dem i state.celebrated og fejrer dem så ikke igen.
export function actMarks(act, holding) {
  if (!['milestone', 'prize'].includes(act?.kind)) return [];
  return actKeys(act).filter(key => key.startsWith('milestone:') && holding.has(key)).map(markOf);
}

// Det, enheden skylder at fejre: { nøgle: true (enhedens egen bedrift) | false (kom via synk) }.
// entries er køens { act, local }-poster; pending de skyldige nøgler, der endnu ikke er sat i kø igen.
export function owedKeys(entries, pending = {}) {
  const owed = { ...pending };
  for (const { act, local } of entries) {
    for (const key of actKeys(act)) owed[key] = Boolean(local);
  }
  return owed;
}

// De skyldige nøgler, der stadig holder, som de bedrifter newAchievements() ville have meldt:
// [{ local, achievements }] — enhedens egne først. Andre nøgler er glemt.
export function owedAchievements(owed, holding) {
  const groups = [true, false].map(local => {
    const keys = Object.entries(owed && typeof owed === 'object' ? owed : {}).filter(([key, mine]) => Boolean(mine) === local && holding.has(key)).map(([key]) => key);
    return { local, achievements: keys.length ? freshAchievements(new Set(), new Set(keys)) : [] };
  });
  return groups.filter(group => group.achievements.length);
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
