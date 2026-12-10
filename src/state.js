import { AVATARS, EMOJIS, MAX_OPERATION_BYTES, READERS, SHELF_STATUSES, STAMP_LIMIT } from './config.js';

// Valideringsreglerne findes kun her. Serveren (netlify/functions/validation.mjs)
// importerer dem, så klient og server aldrig kan blive uenige om en post.

export const uuid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MILESTONES = [25, 50, 75, 100];

const isObject = value => value !== null && typeof value === 'object';
const iso = value => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const isoOrEmpty = value => value == null || iso(value);
// Hyldebøger og profiler er nye, så de kan kræve den præcise form, som appen selv skriver
// (2026-12-09T10:00:00.000Z). Ellers sammenligner to enheder tidspunkter som tekst forkert.
// Bøger og præmien beholder den løse regel: gamle enheder har skrevet andre former.
const canonical = value => typeof value === 'string' && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString() === value;
const canonicalOrEmpty = value => value == null || canonical(value);
const validDate = value => DATE.test(value || '') && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
const knownReader = reader => READERS.some(entry => entry.id === reader);
const inRange = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

// Skrald (fx et Symbol som id) må aldrig vælte appen — det er bare en ugyldig post.
const guarded = (rule, fallback) => value => {
  try {
    return rule(value);
  } catch {
    return typeof fallback === 'function' ? fallback() : fallback;
  }
};

export const validateBook = guarded(book => {
  if (!isObject(book) || !UUID.test(book.id || '')) return 'Bog-id skal være et UUID';
  if (typeof book.title !== 'string' || !book.title.trim() || book.title.length > 160) return 'Titlen skal være 1–160 tegn';
  if (typeof book.author !== 'string' || book.author.length > 120) return 'Forfatteren må højst være 120 tegn';
  if (!inRange(book.pages, 1, 10_000)) return 'Sidetal skal være et heltal mellem 1 og 10.000';
  if (!knownReader(book.reader)) return 'Ukendt læser';
  if (!EMOJIS.includes(book.emoji)) return 'Ukendt reaktion';
  if (!validDate(book.date)) return 'Datoen er ugyldig';
  if (typeof book.comment !== 'string' || book.comment.length > 500) return 'Kommentaren må højst være 500 tegn';
  if (!iso(book.createdAt) || !iso(book.updatedAt) || !isoOrEmpty(book.deletedAt)) return 'Versionsdatoen er ugyldig';
  return '';
}, 'Bogen er ugyldig');

export const validateShelfItem = guarded(item => {
  if (!isObject(item) || !UUID.test(item.id || '')) return 'Hyldebogens id skal være et UUID';
  if (!knownReader(item.reader)) return 'Ukendt læser';
  if (!SHELF_STATUSES.includes(item.status)) return 'Ukendt status på hyldebogen';
  if (typeof item.title !== 'string' || !item.title.trim() || item.title.length > 160) return 'Titlen skal være 1–160 tegn';
  if (typeof item.author !== 'string' || item.author.length > 120) return 'Forfatteren må højst være 120 tegn';
  if (!inRange(item.pages, 0, 10_000)) return 'Sidetal skal være et heltal mellem 0 og 10.000';
  if (!inRange(item.progress, 0, 10_000)) return 'Læst til side skal være et heltal mellem 0 og 10.000';
  if (item.pages > 0 && item.progress > item.pages) return 'Man kan ikke være nået længere end bogens sidste side';
  if (typeof item.note !== 'string' || item.note.length > 500) return 'Noten må højst være 500 tegn';
  if (!canonical(item.createdAt) || !canonical(item.updatedAt)) return 'Versionsdatoen er ugyldig';
  if (!canonicalOrEmpty(item.startedAt) || !canonicalOrEmpty(item.finishedAt) || !canonicalOrEmpty(item.deletedAt)) return 'Versionsdatoen er ugyldig';
  return '';
}, 'Hyldebogen er ugyldig');

// En profil, som den ligger i state.profiles[læser]. Læseren tjekkes for sig.
export const validateProfile = guarded(profile => {
  if (!isObject(profile) || !AVATARS.includes(profile.avatar)) return 'Ukendt avatar';
  if (!canonical(profile.updatedAt)) return 'Versionsdatoen er ugyldig';
  return '';
}, 'Profilen er ugyldig');

export const validBook = book => validateBook(book) === '';
export const validShelfItem = item => validateShelfItem(item) === '';
export const validProfile = profile => validateProfile(profile) === '';

const failure = error => ({ ok: false, error });

// Passer operationen inden for serverens grænse? Den sendes som JSON, så det er bytes, der tæller.
export function operationFits(operation) {
  try {
    return new TextEncoder().encode(JSON.stringify(operation)).length <= MAX_OPERATION_BYTES;
  } catch {
    return false;
  }
}

export const validateOperation = guarded(operation => {
  if (!isObject(operation) || !UUID.test(operation.operationId || '')) return failure('Operation-id skal være et UUID');
  if (!iso(operation.createdAt)) return failure('Operationens dato er ugyldig');
  if (operation.type === 'upsert') {
    const error = validateBook(operation.book);
    return error ? failure(error) : { ok: true };
  }
  if (operation.type === 'settings' && typeof operation.prize === 'string' && operation.prize.length <= 200 && iso(operation.updatedAt)) {
    return { ok: true };
  }
  if (operation.type === 'shelf') {
    const error = validateShelfItem(operation.item);
    return error ? failure(error) : { ok: true };
  }
  if (operation.type === 'profile') {
    if (!knownReader(operation.reader)) return failure('Ukendt læser');
    const error = validateProfile({ avatar: operation.avatar, updatedAt: operation.updatedAt });
    return error ? failure(error) : { ok: true };
  }
  return failure('Ukendt eller ugyldig operation');
}, () => failure('Ukendt eller ugyldig operation'));

// Et stempel, som en rigtig klient skriver: præcis Date#toISOString med firecifret år og før
// STAMP_LIMIT. Andre former sorterer forkert som tekst (bogstaver efter cifre, år 9999), så ingen
// senere rettelse kan vinde over dem, og posten kan hverken rettes eller slettes.
const YEAR = /^\d{4}-/;
export const realStamp = value => canonical(value) && YEAR.test(value) && value < STAMP_LIMIT;
const realOrEmpty = value => value == null || realStamp(value);

function stampsOf(operation) {
  const { book, item } = operation;
  if (operation.type === 'upsert') return { required: [book.createdAt, book.updatedAt], optional: [book.deletedAt] };
  if (operation.type === 'shelf') return { required: [item.createdAt, item.updatedAt], optional: [item.startedAt, item.finishedAt, item.deletedAt] };
  return { required: [operation.updatedAt], optional: [] };
}

// Reglen for NYE operationer: serverens POST, appens egne ændringer og importen. Det, der allerede
// er gemt, læses stadig med validateOperation og de løse regler, så intet gemt forsvinder.
export const validateNewOperation = guarded(operation => {
  const result = validateOperation(operation);
  if (!result.ok) return result;
  const { required, optional } = stampsOf(operation);
  if (!realStamp(operation.createdAt) || !required.every(realStamp) || !optional.every(realOrEmpty)) return failure('Versionsdatoen er ugyldig');
  return result;
}, () => failure('Ukendt eller ugyldig operation'));

// Profiler læses kun gennem READERS-listen, så nøgler som "__proto__" aldrig
// bliver brugt som objektnøgle.
function sanitizeProfiles(value) {
  const profiles = {};
  if (!isObject(value)) return profiles;
  for (const { id } of READERS) {
    if (Object.hasOwn(value, id) && validProfile(value[id])) {
      profiles[id] = { avatar: value[id].avatar, updatedAt: value[id].updatedAt };
    }
  }
  return profiles;
}

export function sanitizeState(value = {}) {
  const source = isObject(value) ? value : {};
  return {
    books: Array.isArray(source.books) ? source.books.filter(validBook) : [],
    shelf: Array.isArray(source.shelf) ? source.shelf.filter(validShelfItem) : [],
    profiles: sanitizeProfiles(source.profiles),
    prize: typeof source.prize === 'string' ? source.prize.slice(0, 200) : '',
    prizeUpdatedAt: typeof source.prizeUpdatedAt === 'string' ? source.prizeUpdatedAt : '',
    celebrated: Array.isArray(source.celebrated) ? source.celebrated.filter(n => MILESTONES.includes(n)) : [],
    muted: Boolean(source.muted)
  };
}

// Sidste skriver vinder pr. id. Strengt ">" betyder, at uafgjort beholder den post der var der først.
function lastWriterWins(records, incoming) {
  const byId = new Map(records.map(record => [record.id, record]));
  for (const record of incoming) {
    const existing = byId.get(record.id);
    if (!existing || record.updatedAt > existing.updatedAt) byId.set(record.id, record);
  }
  return [...byId.values()];
}

function mergeProfiles(profiles, incoming) {
  const merged = { ...profiles };
  for (const { id } of READERS) {
    const candidate = incoming[id];
    if (candidate && (!merged[id] || candidate.updatedAt > merged[id].updatedAt)) merged[id] = candidate;
  }
  return merged;
}

export function mergeStates(local, remote) {
  const merged = sanitizeState(local);
  const incoming = sanitizeState(remote);
  merged.books = lastWriterWins(merged.books, incoming.books);
  merged.shelf = lastWriterWins(merged.shelf, incoming.shelf);
  merged.profiles = mergeProfiles(merged.profiles, incoming.profiles);
  // Præmien overtages som i den gamle klient: rå værdier fra remote, sammenlignet på tidsstempel.
  if ((remote?.prizeUpdatedAt || '') > merged.prizeUpdatedAt) {
    merged.prize = remote.prize;
    merged.prizeUpdatedAt = remote.prizeUpdatedAt;
  }
  const remoteCelebrated = Array.isArray(remote?.celebrated) ? remote.celebrated : [];
  merged.celebrated = [...new Set([...merged.celebrated, ...remoteCelebrated])];
  return merged;
}

export function createBook(fields, timestamp = now(), id = uuid()) {
  return {
    id,
    title: fields.title.trim(),
    author: fields.author.trim(),
    pages: Number(fields.pages),
    reader: fields.reader,
    emoji: fields.emoji,
    comment: fields.comment.trim(),
    date: fields.date,
    createdAt: timestamp,
    updatedAt: timestamp,
    deletedAt: null
  };
}

export function createShelfItem(fields, timestamp = now(), id = uuid()) {
  const { reader, status, title, author = '', pages = 0, progress = 0, note = '' } = fields;
  return {
    id,
    reader,
    status,
    title: String(title ?? '').trim(),
    author: String(author ?? '').trim(),
    pages: Number(pages),
    progress: Number(progress),
    note: String(note ?? '').trim(),
    createdAt: timestamp,
    updatedAt: timestamp,
    startedAt: status === 'reading' ? timestamp : null,
    finishedAt: null,
    deletedAt: null
  };
}

// Bogen får hyldebogens id. Afslutter to enheder den samme hyldebog samtidig,
// lander begge på samme bog-id, og sammenfletningen beholder kun én — siderne
// tælles aldrig dobbelt.
export function finishShelfItem(item, fields, timestamp = now()) {
  const book = createBook({
    title: fields.title ?? item.title,
    author: fields.author ?? item.author,
    pages: fields.pages,
    reader: item.reader,
    emoji: fields.emoji,
    comment: fields.comment ?? '',
    date: fields.date
  }, timestamp, item.id);
  const finished = { ...item, finishedAt: timestamp, updatedAt: timestamp, pages: book.pages, progress: book.pages };
  return { book, item: finished };
}

export function applyOperation(state, operation) {
  const next = sanitizeState(state);
  const op = isObject(operation) ? operation : {};
  if (op.type === 'upsert' && validBook(op.book)) return mergeStates(next, { books: [op.book] });
  if (op.type === 'settings' && typeof op.prize === 'string') return mergeStates(next, { prize: op.prize.slice(0, 200), prizeUpdatedAt: op.updatedAt });
  if (op.type === 'shelf' && validShelfItem(op.item)) return mergeStates(next, { shelf: [op.item] });
  if (op.type === 'profile' && knownReader(op.reader)) {
    return mergeStates(next, { profiles: { [op.reader]: { avatar: op.avatar, updatedAt: op.updatedAt } } });
  }
  return next;
}

// Mange operationer på én gang (en import): præcis samme resultat som at lægge dem på én ad gangen
// med applyOperation, men i ét gennemløb. applyOperation renser og fletter hele tilstanden for hver
// operation, og det gør en stor fil kvadratisk langsom. Mellemtilstandene er kun til regning; den
// sidste operation lægges på med applyOperation selv, så resultatet får nøjagtig samme form.
export function applyOperations(state, operations) {
  const list = Array.isArray(operations) ? operations : [];
  if (!list.length) return state;
  const base = sanitizeState(state);
  // Indtil den første fletning står tilstanden, som sanitizeState gav den (også med dubletter).
  let books = base.books;
  let shelf = base.shelf;
  let celebrated = base.celebrated;
  let merged = false;
  const { profiles } = base;
  let { prize, prizeUpdatedAt } = base;
  const merge = () => {
    if (merged) return;
    merged = true;
    books = new Map(books.map(book => [book.id, book]));
    shelf = new Map(shelf.map(item => [item.id, item]));
    celebrated = [...new Set(celebrated)];
  };
  const put = (records, record) => {
    const existing = records.get(record.id);
    if (!existing || record.updatedAt > existing.updatedAt) records.set(record.id, record);
  };
  for (const operation of list.slice(0, -1)) {
    const op = isObject(operation) ? operation : {};
    if (op.type === 'upsert' && validBook(op.book)) {
      merge();
      put(books, op.book);
    } else if (op.type === 'settings' && typeof op.prize === 'string') {
      merge();
      // Samme sammenligning som mergeStates — også når stemplet ikke er tekst.
      if ((op.updatedAt || '') > prizeUpdatedAt) {
        prize = op.prize.slice(0, 200);
        prizeUpdatedAt = typeof op.updatedAt === 'string' ? op.updatedAt : '';
      }
    } else if (op.type === 'shelf' && validShelfItem(op.item)) {
      merge();
      put(shelf, op.item);
    } else if (op.type === 'profile' && knownReader(op.reader)) {
      merge();
      const candidate = { avatar: op.avatar, updatedAt: op.updatedAt };
      if (validProfile(candidate) && (!profiles[op.reader] || candidate.updatedAt > profiles[op.reader].updatedAt)) profiles[op.reader] = candidate;
    }
  }
  const values = records => (merged ? [...records.values()] : records);
  const before = { books: values(books), shelf: values(shelf), profiles, prize, prizeUpdatedAt, celebrated, muted: base.muted };
  return applyOperation(before, list.at(-1));
}

export const visibleBooks = state => state.books.filter(book => !book.deletedAt);
// Hyldebøger, der stadig står på hylden. En hyldebog, der er blevet til en læst bog (de deler id),
// er færdig — også hvis beskeden om, at den blev afsluttet, aldrig nåede frem til denne enhed.
// Ellers ville bogen både stå som "læser nu" og tælle med som læst.
export function visibleShelf(state) {
  const shelf = Array.isArray(state?.shelf) ? state.shelf : [];
  const read = new Set((Array.isArray(state?.books) ? state.books : []).filter(book => !book.deletedAt).map(book => book.id));
  return shelf.filter(item => !item.deletedAt && !item.finishedAt && !read.has(item.id));
}

export const emptyState = () => ({ books: [], shelf: [], profiles: {}, prize: '', prizeUpdatedAt: '', celebrated: [], muted: false });

// Serverens sammenfoldning af operationsloggen oven på en base (den migrerede v1-log).
// Gamle operationer behandles præcis som før: sorteret på createdAt, ugyldige
// springes over, og sidste skriver vinder med strengt ">".
export function mergeOperations(operations, state = emptyState()) {
  const base = isObject(state) ? state : emptyState();
  const result = { ...base };
  const books = new Map((Array.isArray(base.books) ? base.books : []).filter(isObject).map(book => [book.id, book]));
  const shelf = new Map((Array.isArray(base.shelf) ? base.shelf : []).filter(validShelfItem).map(item => [item.id, item]));
  const profiles = sanitizeProfiles(base.profiles);
  const sortKey = operation => (typeof operation.createdAt === 'string' ? operation.createdAt : '');
  const ordered = (Array.isArray(operations) ? operations : [])
    .filter(isObject)
    .sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  for (const op of ordered) {
    if (!validateOperation(op).ok) continue;
    if (op.type === 'upsert') {
      const old = books.get(op.book.id);
      if (!old || op.book.updatedAt > old.updatedAt) books.set(op.book.id, op.book);
    }
    if (op.type === 'settings' && op.updatedAt > result.prizeUpdatedAt) {
      result.prize = op.prize;
      result.prizeUpdatedAt = op.updatedAt;
    }
    if (op.type === 'shelf') {
      const old = shelf.get(op.item.id);
      if (!old || op.item.updatedAt > old.updatedAt) shelf.set(op.item.id, op.item);
    }
    if (op.type === 'profile') {
      const old = profiles[op.reader];
      if (!old || op.updatedAt > old.updatedAt) profiles[op.reader] = { avatar: op.avatar, updatedAt: op.updatedAt };
    }
  }
  result.books = [...books.values()];
  result.shelf = [...shelf.values()];
  result.profiles = profiles;
  return result;
}

const STABLE_PREFIX = 'laeseraket-stable:';

// FNV-1a efterfulgt af murmur3's slutblanding, så små forskelle i seed spreder sig til alle bits.
function hash32(text) {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  value ^= value >>> 16;
  value = Math.imul(value, 0x85ebca6b) >>> 0;
  value ^= value >>> 13;
  value = Math.imul(value, 0xc2b2ae35) >>> 0;
  value ^= value >>> 16;
  return (value >>> 0).toString(16).padStart(8, '0');
}

// Samme seed giver samme UUID på alle enheder. Blok-nummeret står forrest, så de
// fire 32-bit blokke starter fra hver sin tilstand og ikke kolliderer sammen.
export function stableUuid(seed) {
  const text = `${STABLE_PREFIX}${String(seed)}`;
  const hex = [0, 1, 2, 3].map(block => hash32(`${block}:${text}`)).join('');
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
