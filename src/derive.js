// Afledte tal til brugerfladen: rene funktioner af (state, dato).
// Ingen DOM, ingen lagring, intet netværk — samme input giver samme output på alle enheder.
import { BADGES, CHALLENGE, GOAL, PERSON_GOAL, RANKS, READERS } from './config.js';

const DAY_MS = 864e5;
const MILESTONE_MARKS = [25, 50, 75, 100];
const MONTH_LABELS = ['Aug', 'Sep', 'Okt', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'Maj', 'Jun', 'Jul'];
const COVER_PATTERNS = ['stars', 'stripes', 'dots', 'waves', 'zigzag', 'moons'];

// Tåler en state uden shelf/profiles (fx gamle data), så UI'et aldrig vælter.
const visibleBooksOf = state => (Array.isArray(state?.books) ? state.books : []).filter(book => !book.deletedAt);
const shelfOf = state => (Array.isArray(state?.shelf) ? state.shelf : []);
// En hyldebog er færdig, når den er markeret sådan — eller når den læste bog, den blev til (samme id), findes.
const readIdsOf = state => new Set(visibleBooksOf(state).map(book => book.id));
const activeShelfOf = (state, readIds = readIdsOf(state)) => shelfOf(state).filter(item => !item.deletedAt && !item.finishedAt && !readIds.has(item.id));
const sumPages = books => books.reduce((sum, book) => sum + book.pages, 0);
const sumProgress = items => items.reduce((sum, item) => sum + item.progress, 0);
const readerById = readerId => READERS.find(reader => reader.id === readerId) || null;

// Stabil sortering, så den første af flere lige tykke bøger vinder — som i den gamle statistik.
const biggestOf = books => [...books].sort((a, b) => b.pages - a.pages)[0] || null;

const compareDesc = (a, b) => (a < b ? 1 : a > b ? -1 : 0);
const compareAsc = (a, b) => -compareDesc(a, b);

function maxBooksInOneMonth(books) {
  const perMonth = new Map();
  for (const book of books) {
    const month = String(book.date).slice(0, 7);
    perMonth.set(month, (perMonth.get(month) || 0) + 1);
  }
  return Math.max(0, ...perMonth.values());
}

function rankFor(pages) {
  let reached = RANKS[0];
  for (const rank of RANKS) {
    if (pages >= rank.min) reached = rank;
  }
  return reached;
}

function nextRankFor(pages) {
  const next = RANKS.find(rank => rank.min > pages);
  return next ? { ...next, remaining: next.min - pages } : null;
}

// Hvor langt hver medalje er nået. Rækkefølgen af nøglerne er ligegyldig; BADGES bestemmer visningen.
function badgeProgress({ bookCount, pages, biggestPages, bookwormCount, shelfCount, finishedCount }) {
  return {
    first: [bookCount, 1],
    books5: [bookCount, 5],
    books10: [bookCount, 10],
    pages1000: [pages, 1000],
    pages2500: [pages, 2500],
    goal: [pages, PERSON_GOAL],
    big300: [biggestPages, 300],
    big500: [biggestPages, 500],
    bookworm: [bookwormCount, 3],
    shelf3: [shelfCount, 3],
    finisher: [finishedCount, 1],
    bonus: [pages, 7500]
  };
}

export function familyStats(state) {
  const books = visibleBooksOf(state);
  const total = sumPages(books);
  const active = activeShelfOf(state);
  const reading = active.filter(item => item.status === 'reading');
  const totals = READERS.map(reader => ({
    reader,
    pages: sumPages(books.filter(book => book.reader === reader.id))
  }));
  const top = [...totals].sort((a, b) => b.pages - a.pages)[0];
  return {
    total,
    bookCount: books.length,
    average: books.length ? total / books.length : 0,
    biggest: biggestOf(books),
    topReader: top && top.pages > 0 ? top : null,
    readingCount: reading.length,
    wishCount: active.filter(item => item.status === 'wish').length,
    pagesInProgress: sumProgress(reading)
  };
}

export function readerStats(state, readerId) {
  const reader = readerById(readerId);
  if (!reader) return null;
  const books = visibleBooksOf(state)
    .filter(book => book.reader === reader.id)
    .sort((a, b) => compareDesc(a.date, b.date) || compareDesc(a.createdAt, b.createdAt));
  const pages = sumPages(books);
  const biggest = biggestOf(books);
  const ownShelf = shelfOf(state).filter(item => item.reader === reader.id && !item.deletedAt);
  const readIds = readIdsOf(state);
  const done = item => Boolean(item.finishedAt) || readIds.has(item.id);
  const active = ownShelf.filter(item => !done(item));
  const reading = active
    .filter(item => item.status === 'reading')
    .sort((a, b) => compareDesc(a.updatedAt, b.updatedAt) || compareAsc(a.id, b.id));
  const wish = active
    .filter(item => item.status === 'wish')
    .sort((a, b) => compareAsc(a.createdAt, b.createdAt) || compareAsc(a.id, b.id));
  const progress = badgeProgress({
    bookCount: books.length,
    pages,
    biggestPages: biggest ? biggest.pages : 0,
    bookwormCount: maxBooksInOneMonth(books),
    shelfCount: ownShelf.length,
    finishedCount: ownShelf.filter(done).length
  });
  const profiles = state?.profiles;
  // Læser-id'et er allerede tjekket mod READERS, så det er sikkert som objektnøgle.
  const profile = profiles && typeof profiles === 'object' && Object.hasOwn(profiles, reader.id) ? profiles[reader.id] : null;
  return {
    reader,
    profile: profile || null,
    books,
    bookCount: books.length,
    pages,
    biggest,
    goalShare: pages / PERSON_GOAL,
    rank: rankFor(pages),
    nextRank: nextRankFor(pages),
    badges: BADGES.map(badge => {
      const [current, target] = progress[badge.id];
      return { ...badge, earned: current >= target, progress: { current: Math.min(current, target), target } };
    }),
    reading,
    wish,
    pagesInProgress: sumProgress(reading)
  };
}

// Kalenderdagens nummer: midnat i lokal tid, uanset sommer- og vintertid. Et døgn er ikke altid
// 24 timer, så en tæller i millisekunder ville skifte dag kl. 23 om vinteren.
const calendarDay = date => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;

// Samme regnestykke som pace() i den gamle app.js — kun total og dato er gjort til parametre.
// Eneste forskel: dagens nummer tælles i kalenderdage, så "Dag N" skifter ved midnat hele året.
export function pace(total, date = new Date()) {
  const start = new Date(`${CHALLENGE.start}T00:00:00`);
  const end = new Date(`${CHALLENGE.end}T00:00:00`);
  const stamp = date;
  const share = Math.min(Math.max((stamp - start) / (end - start), 0), 1);
  const days = Math.round((end - start) / DAY_MS);
  return {
    diff: Math.round(total - GOAL * share),
    day: Math.max(1, Math.min(days, calendarDay(stamp) - calendarDay(start) + 1)),
    days,
    daily: Math.max(0, Math.ceil((GOAL - total) / Math.max(1, Math.round((end - stamp) / DAY_MS)))),
    share
  };
}

export function monthlyPages(state) {
  const books = visibleBooksOf(state);
  const startYear = Number(CHALLENGE.start.slice(0, 4));
  return MONTH_LABELS.map((label, index) => {
    const year = startYear + (index < 5 ? 0 : 1);
    const month = String((7 + index) % 12 + 1).padStart(2, '0');
    const key = `${year}-${month}`;
    const inMonth = books.filter(book => book.date.startsWith(key));
    const byReader = {};
    for (const reader of READERS) {
      byReader[reader.id] = sumPages(inMonth.filter(book => book.reader === reader.id));
    }
    return { key, label, pages: sumPages(inMonth), books: inMonth.length, byReader };
  });
}

export function milestones(total) {
  return MILESTONE_MARKS.map(mark => {
    const pages = GOAL * mark / 100;
    return { mark, pages, reached: total >= pages };
  });
}

export function achievementKeys(state) {
  const keys = new Set();
  const total = familyStats(state).total;
  for (const milestone of milestones(total)) {
    if (milestone.reached) keys.add(`milestone:${milestone.mark}`);
  }
  for (const reader of READERS) {
    const stats = readerStats(state, reader.id);
    for (const rank of RANKS) {
      if (rank.level <= stats.rank.level) keys.add(`rank:${reader.id}:${rank.level}`);
    }
    for (const badge of stats.badges) {
      if (badge.earned) keys.add(`badge:${reader.id}:${badge.id}`);
    }
  }
  return keys;
}

const keysOf = value => (value instanceof Set ? value : achievementKeys(value));

// before/after kan være states eller færdige nøglesæt fra achievementKeys().
export function newAchievements(before, after) {
  const previous = keysOf(before);
  const fresh = new Set([...keysOf(after)].filter(key => !previous.has(key)));
  const events = [];
  for (const mark of [...MILESTONE_MARKS].reverse()) {
    if (fresh.has(`milestone:${mark}`)) events.push({ type: 'milestone', mark, pages: GOAL * mark / 100 });
  }
  for (const reader of READERS) {
    if (fresh.has(`badge:${reader.id}:goal`)) events.push({ type: 'goal', reader });
  }
  for (const reader of READERS) {
    const rank = [...RANKS].reverse().find(candidate => fresh.has(`rank:${reader.id}:${candidate.level}`));
    if (rank) events.push({ type: 'rank', reader, rank });
  }
  for (const reader of READERS) {
    for (const badge of BADGES) {
      // Det personlige mål fejres allerede som 'goal'-begivenhed.
      if (badge.id !== 'goal' && fresh.has(`badge:${reader.id}:${badge.id}`)) events.push({ type: 'badge', reader, badge });
    }
  }
  return events;
}

// FNV-1a efterfulgt af en murmur3-finalizer, så nabo-titler spredes over alle bits.
function hash32(text, salt) {
  let hash = (0x811c9dc5 ^ salt) >>> 0;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return hash >>> 0;
}

export function coverFor(text) {
  // Små forskelle i stavemåde og mellemrum giver samme omslag på alle enheder.
  const normalized = String(text ?? '').normalize('NFC').trim().toLowerCase();
  return {
    hue: hash32(normalized, 1) % 360,
    pattern: COVER_PATTERNS[hash32(normalized, 2) % COVER_PATTERNS.length],
    tilt: (hash32(normalized, 3) % 3) - 1,
    tall: (hash32(normalized, 4) % 101) / 100
  };
}
