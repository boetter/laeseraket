import { READERS } from '../config.js';
import { LEGACY_PRIZE_TIME } from '../legacy.js';
import { createBook, createShelfItem, finishShelfItem, now, operationFits, stableUuid, uuid, validBook, validProfile, validShelfItem, validateOperation } from '../state.js';

// Alle ændringer af familiens data går gennem denne fil — ingen visning bygger selv
// operationer. Hver handling samler de operationer, ændringen består af, tjekker dem
// med de samme regler som serveren og lægger dem i butikken i ét hug: enten gemmes
// det hele, eller også gemmes intet. Svaret er { ok: true, … } eller { ok: false, error }.

const fail = error => ({ ok: false, error });
const text = value => String(value ?? '');

// En ændring skal altid vinde over den version, den bygger på — også hvis denne
// enheds ur går bagud i forhold til den enhed, der gemte sidst. Så stemples den lige
// efter den gamle version, med et tilfældigt lille tillæg: retter to enheder den samme
// post samtidig, må de ikke ende på præcis samme tidspunkt (så ville hver beholde sin egen).
export function stampAfter(...previous) {
  const current = now();
  const latest = previous.filter(Boolean).sort().at(-1);
  if (!latest || current > latest) return current;
  return new Date(Date.parse(latest) + 1 + Math.floor(Math.random() * 1000)).toISOString();
}

const bookFields = fields => ({
  title: text(fields.title),
  author: text(fields.author),
  pages: Number(fields.pages),
  reader: fields.reader,
  emoji: fields.emoji,
  comment: text(fields.comment),
  date: fields.date
});

// Samme id-opskrift som synkroniseringens "heling" (src/sync.js): den samme version af
// den samme post giver samme operation på alle enheder, så en fil kan importeres igen
// og igen uden at fylde serveren med kopier.
const versionId = key => stableUuid(`heal:${key}`);

const bookImport = book => ({ operationId: versionId(`book:${book.id}:${book.updatedAt}`), type: 'upsert', createdAt: book.updatedAt, book });
const itemImport = item => ({ operationId: versionId(`shelf:${item.id}:${item.updatedAt}`), type: 'shelf', createdAt: item.updatedAt, item });

// Hvilke poster i en importeret fil er nye eller nyere end dem, enheden har?
// Kun dem bliver til operationer; resten ville alligevel tabe ved sammenfletningen.
// En post, hvis operation er for stor til serveren, tælles som ugyldig: den ville aldrig
// nå frem og ville kun ende på listen over afviste ændringer.
export function importPlan(state, candidate) {
  const source = candidate && typeof candidate === 'object' ? candidate : {};
  const list = value => (Array.isArray(value) ? value : []);
  const fresh = (records, existing) => {
    const known = new Map(existing.map(record => [record.id, record]));
    const latest = new Map();
    for (const record of records) {
      const old = latest.get(record.id) ?? known.get(record.id);
      if (!old || record.updatedAt > old.updatedAt) latest.set(record.id, record);
    }
    return [...latest.values()];
  };
  const books = list(source.books);
  const shelf = list(source.shelf);
  const validBooks = books.filter(book => validBook(book) && operationFits(bookImport(book)));
  const validShelf = shelf.filter(item => validShelfItem(item) && operationFits(itemImport(item)));
  const profiles = [];
  for (const { id } of READERS) {
    const profile = source.profiles && Object.hasOwn(source.profiles, id) ? source.profiles[id] : null;
    const old = state.profiles[id];
    if (validProfile(profile) && (!old || profile.updatedAt > old.updatedAt)) profiles.push({ reader: id, avatar: profile.avatar, updatedAt: profile.updatedAt });
  }
  const prizeTime = typeof source.prizeUpdatedAt === 'string' && !Number.isNaN(Date.parse(source.prizeUpdatedAt)) ? source.prizeUpdatedAt : '';
  const prize = typeof source.prize === 'string' && prizeTime && prizeTime !== LEGACY_PRIZE_TIME && prizeTime > state.prizeUpdatedAt
    ? { prize: source.prize.slice(0, 200), updatedAt: prizeTime }
    : null;
  return {
    books: { total: books.length, valid: validBooks.length, fresh: fresh(validBooks, state.books) },
    shelf: { total: shelf.length, valid: validShelf.length, fresh: fresh(validShelf, state.shelf) },
    profiles,
    prize
  };
}

export function importOperations(plan) {
  const operations = [];
  for (const book of plan.books.fresh) operations.push(bookImport(book));
  for (const item of plan.shelf.fresh) operations.push(itemImport(item));
  for (const profile of plan.profiles) operations.push({ operationId: versionId(`profile:${profile.reader}:${profile.updatedAt}`), type: 'profile', createdAt: profile.updatedAt, ...profile });
  if (plan.prize) operations.push({ operationId: versionId(`prize::${plan.prize.updatedAt}`), type: 'settings', createdAt: plan.prize.updatedAt, ...plan.prize });
  return operations;
}

export function createActions(store) {
  const state = () => store.getState();
  const operation = (type, payload, stamp) => ({ operationId: uuid(), type, createdAt: stamp, ...payload });

  function send(operations) {
    for (const entry of operations) {
      const check = validateOperation(entry);
      if (!check.ok) return fail(check.error);
      // Serveren tager ikke imod mere end MAX_OPERATION_BYTES; en større ændring ville sidde fast.
      if (!operationFits(entry)) return fail('Ændringen er for stor til at blive gemt.');
    }
    try {
      store.commit(operations);
    } catch {
      return fail('Enheden kunne ikke gemme ændringen — måske er dens lager fuldt.');
    }
    store.sync();
    return { ok: true };
  }

  const findBook = id => state().books.find(book => book.id === id);
  const findItem = id => state().shelf.find(item => item.id === id);

  function saveBook(book, stamp) {
    const result = send([operation('upsert', { book }, stamp)]);
    return result.ok ? { ok: true, book } : result;
  }

  function saveItem(item, stamp) {
    const result = send([operation('shelf', { item }, stamp)]);
    return result.ok ? { ok: true, item } : result;
  }

  /* ---------- læste bøger ---------- */

  // fields: { title, author, pages, reader, emoji, comment, date }.
  // shelfItemId: bogen stod på læserens hylde — så afsluttes hyldebogen i samme hug.
  function addBook(fields, { shelfItemId = '' } = {}) {
    const linked = shelfItemId ? findItem(shelfItemId) : null;
    if (linked && !linked.deletedAt && !linked.finishedAt && linked.reader === fields.reader) return finishFromShelf(linked.id, fields);
    const stamp = now();
    let book;
    try {
      book = createBook(bookFields(fields), stamp);
    } catch {
      return fail('Bogen er ugyldig');
    }
    return saveBook(book, stamp);
  }

  function editBook(id, fields) {
    const old = findBook(id);
    if (!old) return fail('Bogen findes ikke længere.');
    const stamp = stampAfter(old.updatedAt);
    const book = { ...old, ...createBook(bookFields(fields), old.createdAt, old.id), createdAt: old.createdAt, updatedAt: stamp, deletedAt: old.deletedAt ?? null };
    return saveBook(book, stamp);
  }

  function trashBook(id) {
    const old = findBook(id);
    if (!old) return fail('Bogen findes ikke længere.');
    const stamp = stampAfter(old.updatedAt);
    return saveBook({ ...old, deletedAt: stamp, updatedAt: stamp }, stamp);
  }

  function restoreBook(id) {
    const old = findBook(id);
    if (!old) return fail('Bogen findes ikke længere.');
    const stamp = stampAfter(old.updatedAt);
    return saveBook({ ...old, deletedAt: null, updatedAt: stamp }, stamp);
  }

  /* ---------- boghylden ---------- */

  // fields: { reader, status: 'reading' | 'wish', title, author?, pages?, progress?, note? }
  function addShelfItem(fields) {
    const stamp = now();
    return saveItem(createShelfItem(fields, stamp), stamp);
  }

  // changes: en delmængde af { title, author, pages, progress, note, status }
  function updateShelfItem(id, changes) {
    const old = findItem(id);
    if (!old || old.deletedAt) return fail('Bogen står ikke længere på hylden.');
    const stamp = stampAfter(old.updatedAt);
    const item = { ...old, updatedAt: stamp };
    if ('title' in changes) item.title = text(changes.title).trim();
    if ('author' in changes) item.author = text(changes.author).trim();
    if ('note' in changes) item.note = text(changes.note).trim();
    if ('pages' in changes) item.pages = Number(changes.pages);
    if ('progress' in changes) item.progress = Number(changes.progress);
    // Bliver bogen kortere end bogmærket (sidetallet er rettet), følger bogmærket med ned.
    if ('pages' in changes && !('progress' in changes) && item.pages > 0 && item.progress > item.pages) item.progress = item.pages;
    if ('status' in changes) {
      item.status = changes.status;
      if (item.status === 'reading' && !item.startedAt) item.startedAt = stamp;
    }
    return saveItem(item, stamp);
  }

  function removeShelfItem(id) {
    const old = findItem(id);
    if (!old) return fail('Bogen står ikke længere på hylden.');
    const stamp = stampAfter(old.updatedAt);
    return saveItem({ ...old, deletedAt: stamp, updatedAt: stamp }, stamp);
  }

  function restoreShelfItem(id) {
    const old = findItem(id);
    if (!old) return fail('Bogen står ikke længere på hylden.');
    const stamp = stampAfter(old.updatedAt);
    return saveItem({ ...old, deletedAt: null, updatedAt: stamp }, stamp);
  }

  // Bogen er læst færdig: den bliver til en læst bog med SAMME id som hyldebogen, og
  // hyldebogen markeres som afsluttet. Sker det på to enheder, bliver det stadig kun én bog.
  // fields: { pages, date, emoji, comment?, title?, author? }
  function finishFromShelf(id, fields) {
    const old = findItem(id);
    if (!old || old.deletedAt) return fail('Bogen står ikke længere på hylden.');
    const existing = findBook(id);
    if (old.finishedAt && existing && !existing.deletedAt) return fail('Bogen er allerede sendt afsted.');
    const stamp = stampAfter(old.updatedAt, existing?.updatedAt);
    const details = { pages: Number(fields.pages), date: fields.date, emoji: fields.emoji, comment: text(fields.comment) };
    if (text(fields.title).trim()) details.title = text(fields.title);
    if ('author' in fields) details.author = text(fields.author);
    let finished;
    try {
      finished = finishShelfItem(old, details, stamp);
    } catch {
      return fail('Bogen er ugyldig');
    }
    const result = send([operation('upsert', { book: finished.book }, stamp), operation('shelf', { item: finished.item }, stamp)]);
    // before: hvor bogmærket stod — så "Fortryd" kan sætte bogen tilbage på hylden, som den var.
    return result.ok ? { ok: true, book: finished.book, item: finished.item, before: { pages: old.pages, progress: old.progress } } : result;
  }

  // Fortryd "Færdig!": den læste bog lægges i papirkurven, og hyldebogen står på hylden igen.
  // before: { pages, progress } fra finishFromShelf — uden den står bogmærket på sidste side.
  function reopenShelfItem(id, before = {}) {
    const old = findItem(id);
    if (!old || old.deletedAt) return fail('Bogen står ikke længere på hylden.');
    const book = findBook(id);
    const stamp = stampAfter(old.updatedAt, book?.updatedAt);
    const item = { ...old, finishedAt: null, updatedAt: stamp };
    if (Number.isInteger(before.pages)) item.pages = before.pages;
    if (Number.isInteger(before.progress)) item.progress = before.progress;
    const operations = [];
    if (book && !book.deletedAt) operations.push(operation('upsert', { book: { ...book, deletedAt: stamp, updatedAt: stamp } }, stamp));
    operations.push(operation('shelf', { item }, stamp));
    const result = send(operations);
    return result.ok ? { ok: true, item } : result;
  }

  /* ---------- præmie, figur og enhedens egne valg ---------- */

  function setPrize(prize) {
    const stamp = stampAfter(state().prizeUpdatedAt);
    return send([operation('settings', { updatedAt: stamp, prize: text(prize).trim().slice(0, 200) }, stamp)]);
  }

  function setAvatar(reader, avatar) {
    const stamp = stampAfter(state().profiles[reader]?.updatedAt);
    return send([operation('profile', { updatedAt: stamp, reader, avatar }, stamp)]);
  }

  // Lyd og viste milepæle hører til enheden og bliver ikke til operationer.
  const setMuted = muted => store.patchLocal({ muted: Boolean(muted) });
  const markCelebrated = marks => store.patchLocal({ celebrated: [...new Set([...state().celebrated, ...marks])] });

  /* ---------- import ---------- */

  const previewImport = candidate => importPlan(state(), candidate);

  // Fletter en eksporteret fil ind efter id: én commit og én synkronisering, uanset antal poster.
  function importData(candidate) {
    const plan = importPlan(state(), candidate);
    const operations = importOperations(plan);
    if (!operations.length) return { ok: true, plan, imported: 0 };
    const result = send(operations);
    return result.ok ? { ok: true, plan, imported: operations.length } : result;
  }

  return {
    addBook, editBook, trashBook, restoreBook,
    addShelfItem, updateShelfItem, removeShelfItem, restoreShelfItem, finishFromShelf, reopenShelfItem,
    setPrize, setAvatar, setMuted, markCelebrated,
    previewImport, importData
  };
}
