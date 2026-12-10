import { READERS, STAMP_LIMIT } from '../config.js';
import { LEGACY_PRIZE_TIME } from '../legacy.js';
import { applyOperation, createBook, createShelfItem, finishShelfItem, now, operationFits, realStamp, stableUuid, uuid, validProfile, validateNewOperation } from '../state.js';

// Alle ændringer af familiens data går gennem denne fil — ingen visning bygger selv
// operationer. Hver handling samler de operationer, ændringen består af, tjekker dem
// med de samme regler som serveren og lægger dem i butikken i ét hug: enten gemmes
// det hele, eller også gemmes intet. Svaret er { ok: true, … } eller { ok: false, error }.

const fail = error => ({ ok: false, error });
const text = value => String(value ?? '');
const STUCK = 'Ændringen kunne ikke gemmes, fordi en anden enhed har gemt den med en forkert dato. Resten af familiens data er urørt.';
const DELETED = 'Bogen er slettet på en anden enhed. Den ligger i papirkurven under Data.';

// Fejler en ændring kun på den gemte posts egen oprettelsesdato (en form, de nye regler ikke tager
// imod), kan familien intet gøre ved den: så får de samme venlige besked som for en post, intet
// kan vinde over — ikke "Versionsdatoen er ugyldig".
function oldStampOnly(operation) {
  const field = operation?.type === 'upsert' ? 'book' : operation?.type === 'shelf' ? 'item' : '';
  const record = field ? operation[field] : null;
  if (!record || realStamp(record.createdAt)) return false;
  return validateNewOperation({ ...operation, [field]: { ...record, createdAt: operation.createdAt } }).ok;
}

// Står præcis den version, operationen bærer, nu i tilstanden?
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function holds(state, operation) {
  if (operation.type === 'upsert') return same(state.books.find(book => book.id === operation.book.id), operation.book);
  if (operation.type === 'shelf') return same(state.shelf.find(item => item.id === operation.item.id), operation.item);
  if (operation.type === 'profile') return state.profiles[operation.reader]?.updatedAt === operation.updatedAt && state.profiles[operation.reader]?.avatar === operation.avatar;
  if (operation.type === 'settings') return state.prizeUpdatedAt === operation.updatedAt && state.prize === operation.prize;
  return true;
}

// En ændring skal altid vinde over den version, den bygger på — også hvis denne
// enheds ur går bagud i forhold til den enhed, der gemte sidst. Så stemples den lige
// efter den gamle version, med et tilfældigt lille tillæg: retter to enheder den samme
// post samtidig, må de ikke ende på præcis samme tidspunkt (så ville hver beholde sin egen).
// Stemplet holdes under STAMP_LIMIT, så serveren tager imod det. Bærer den gamle version et
// stempel, ingen rigtig klient skriver, kan intet vinde over den — det fanger send().
export function stampAfter(...previous) {
  const current = now();
  const latest = previous.filter(Boolean).sort().at(-1);
  if (!latest || current > latest) return current;
  const base = Date.parse(latest);
  if (Number.isNaN(base)) return current;
  return new Date(Math.min(base + 1 + Math.floor(Math.random() * 1000), Date.parse(STAMP_LIMIT) - 1)).toISOString();
}

const BOOK_FIELDS = ['title', 'author', 'pages', 'reader', 'emoji', 'comment', 'date'];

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
// En post, hvis operation er for stor til serveren eller bærer et stempel, ingen rigtig klient
// skriver, tælles som ugyldig: den ville aldrig nå frem og ville kun ende på listen over afviste ændringer.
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
  // Skrald (null, tekst, et Symbol som id) er bare en ugyldig post.
  const sendable = build => record => {
    try {
      const operation = build(record);
      return validateNewOperation(operation).ok && operationFits(operation);
    } catch {
      return false;
    }
  };
  const validBooks = books.filter(sendable(bookImport));
  const validShelf = shelf.filter(sendable(itemImport));
  const profiles = [];
  for (const { id } of READERS) {
    const profile = source.profiles && Object.hasOwn(source.profiles, id) ? source.profiles[id] : null;
    const old = state.profiles[id];
    if (validProfile(profile) && realStamp(profile.updatedAt) && (!old || profile.updatedAt > old.updatedAt)) profiles.push({ reader: id, avatar: profile.avatar, updatedAt: profile.updatedAt });
  }
  const prizeTime = realStamp(source.prizeUpdatedAt) ? source.prizeUpdatedAt : '';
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

  // verify: en ny version af en post skal stå i tilstanden bagefter. Bærer den gamle version et
  // stempel, ingen rigtig klient skriver (fx år 9999), taber ændringen sammenfletningen — så må
  // appen ikke sige, at den er gemt. Det prøves først uden at gemme, så en ændring af flere poster
  // (fx "Færdig!") aldrig gemmes halvt. Importen slår det fra: dér er det rigtigt, at en ældre
  // post i filen taber til en nyere på enheden.
  function send(operations, { verify = true } = {}) {
    for (const entry of operations) {
      const check = validateNewOperation(entry);
      if (!check.ok) return fail(oldStampOnly(entry) ? STUCK : check.error);
      // Serveren tager ikke imod mere end MAX_OPERATION_BYTES; en større ændring ville sidde fast.
      if (!operationFits(entry)) return fail('Ændringen er for stor til at blive gemt.');
    }
    if (verify) {
      const preview = operations.reduce(applyOperation, state());
      if (!operations.every(entry => holds(preview, entry))) return fail(STUCK);
    }
    try {
      store.commit(operations);
    } catch {
      return fail('Enheden kunne ikke gemme ændringen — måske er dens lager fuldt.');
    }
    const landed = !verify || operations.every(entry => holds(state(), entry));
    store.sync();
    return landed ? { ok: true } : fail(STUCK);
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
    // Er hyldebogen allerede blevet til en læst bog (fx sendt afsted fra en anden enhed, mens
    // barnet skrev titlen her), tæller dens sider allerede. En ny bog ville tælle dem to gange —
    // også selv om beskeden om, at hyldebogen er færdig, endnu ikke er nået hertil.
    const done = shelfItemId ? findBook(shelfItemId) : null;
    if (done && !done.deletedAt && (linked ?? done).reader === fields.reader) {
      return { ok: false, already: true, error: `“${done.title}” er allerede sendt afsted — siderne tæller med.` };
    }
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

  // fields: kun de felter, der er rettet (blandt BOOK_FIELDS). Alt andet bliver, som den NUVÆRENDE
  // version har det — en formular, der blev åbnet før en synkronisering, må aldrig skrive gamle
  // værdier oven i en rettelse fra en anden enhed. Er intet faktisk ændret, gemmes intet.
  function editBook(id, fields) {
    const old = findBook(id);
    if (!old) return fail('Bogen findes ikke længere.');
    // Slettet et andet sted, mens formularen stod åben: en rettelse ville ikke kunne ses nogen steder.
    if (old.deletedAt) return fail(DELETED);
    const given = BOOK_FIELDS.filter(key => fields && Object.hasOwn(fields, key));
    let edited;
    try {
      edited = createBook(bookFields({ ...old, ...Object.fromEntries(given.map(key => [key, fields[key]])) }), old.createdAt, old.id);
    } catch {
      return fail('Bogen er ugyldig');
    }
    const changed = given.filter(key => edited[key] !== old[key]);
    if (!changed.length) return { ok: true, book: old };
    const stamp = stampAfter(old.updatedAt);
    const book = { ...old, ...Object.fromEntries(changed.map(key => [key, edited[key]])), updatedAt: stamp, deletedAt: old.deletedAt ?? null };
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
    const result = send(operations, { verify: false });
    return result.ok ? { ok: true, plan, imported: operations.length } : result;
  }

  return {
    addBook, editBook, trashBook, restoreBook,
    addShelfItem, updateShelfItem, removeShelfItem, restoreShelfItem, finishFromShelf, reopenShelfItem,
    setPrize, setAvatar, setMuted, markCelebrated,
    previewImport, importData
  };
}
