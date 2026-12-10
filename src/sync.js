import { BACKUP_KEY, OUTBOX_KEY, READERS, REJECTED_KEY, STORAGE_KEY } from './config.js';
import { LEGACY_PRIZE_TIME, LEGACY_STORAGE_KEY, migrateLegacyState } from './legacy.js';
import { applyOperation, mergeStates, now, sanitizeState, stableUuid, uuid } from './state.js';

// Alle funktioner tager storage som parameter, men falder tilbage til den globale
// localStorage på kaldstidspunktet — de gamle tests sætter global.localStorage løbende.
const defaultStorage = () => globalThis.localStorage;
const isObject = value => value !== null && typeof value === 'object';
const MAX_REJECTED = 200;
// Statuskoder hvor serveren har sagt nej til netop denne version. Alt andet (5xx, 408, 429, netværk)
// er midlertidigt, og operationen bliver i udbakken.
const PERMANENT_REJECTIONS = [400, 413, 422];
// Et svar, der aldrig kommer, må ikke holde runden (og alle senere runder) fast.
export const DEFAULT_TIMEOUT_MS = 20_000;
// En afvist ændring prøves igen efter 5 min, 10 min, 20 min … men aldrig sjældnere end én gang i døgnet.
// Så når den alligevel frem, hvis serveren fx er rullet tilbage til en ældre udgave og senere frem igen.
const RETRY_FIRST_MS = 5 * 60_000;
const RETRY_MAX_MS = 24 * 60 * 60_000;
// Serverens lager kan være op til et minut om at vise en ny operation i sit svar. En version, som
// serveren lige har kvitteret for, mangler derfor ikke — den er bare ikke nået med endnu — og heles
// først, hvis den stadig mangler efter denne frist.
export const HEAL_GRACE_MS = 5 * 60_000;

function read(storage, key, fallback) {
  try {
    return JSON.parse(storage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

const readList = (storage, key) => {
  const value = read(storage, key, []);
  return Array.isArray(value) ? value : [];
};

// Samme operation kan have ligget i udbakken to gange; den kendes på sit id.
const operationKey = operation => (isObject(operation) && typeof operation.operationId === 'string'
  ? `id:${operation.operationId}`
  : `raw:${JSON.stringify(operation)}`);

export const loadOutbox = (storage = defaultStorage()) => readList(storage, OUTBOX_KEY);
export const loadRejected = (storage = defaultStorage()) => readList(storage, REJECTED_KEY);

// Kun poster, der bærer en version af en familiepost, er ændringer, familien skal have at vide om.
// Skrald (null, tekst, operationer uden version) bliver liggende, men tælles ikke med.
export const countRejected = (storage = defaultStorage()) => loadRejected(storage).filter(entry => versionKey(entry?.operation)).length;
export const saveLocal = (state, storage = defaultStorage()) => storage.setItem(STORAGE_KEY, JSON.stringify(state));

// Udbakken skrives altid som læs-ret-skriv mod det, der ligger på disken lige nu,
// aldrig som en liste der blev læst tidligere — ellers kan en samtidig ændring forsvinde.
export function queue(operation, storage = defaultStorage()) {
  const outbox = loadOutbox(storage);
  const key = operationKey(operation);
  if (outbox.some(item => operationKey(item) === key)) return;
  storage.setItem(OUTBOX_KEY, JSON.stringify([...outbox, operation]));
}

// Mange operationer på én gang (en import): samme udbakke som queue() én ad gangen — samme
// rækkefølge, ingen dubletter — men læst og skrevet én gang i stedet for én gang pr. operation.
export function queueMany(operations, storage = defaultStorage()) {
  const outbox = loadOutbox(storage);
  const known = new Set(outbox.map(operationKey));
  const added = [];
  for (const operation of operations) {
    const key = operationKey(operation);
    if (known.has(key)) continue;
    known.add(key);
    added.push(operation);
  }
  if (added.length) storage.setItem(OUTBOX_KEY, JSON.stringify([...outbox, ...added]));
}

export function removeFromOutbox(operation, storage = defaultStorage()) {
  const key = operationKey(operation);
  const outbox = loadOutbox(storage);
  const remaining = outbox.filter(item => operationKey(item) !== key);
  if (remaining.length !== outbox.length) storage.setItem(OUTBOX_KEY, JSON.stringify(remaining));
}

/* ---------- afviste ændringer ---------- */

// En afvist ændring kendes på den version, den bærer: den oprindelige operation og en senere
// heling af samme version deler én post. Skrald uden version kendes på operationen selv.
const rejectedKey = operation => versionKey(operation) || operationKey(operation);
const attemptsOf = entry => (Number.isInteger(entry?.attempts) && entry.attempts > 0 ? entry.attempts : 1);

// Ventetiden efter det n'te afslag.
export function retryDelay(attempts) {
  const count = Number.isInteger(attempts) && attempts > 0 ? attempts : 1;
  return Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** (count - 1));
}

// Hvornår (ms) en afvist ændring tidligst må prøves igen. Poster fra før forsøgstælleren tæller som ét forsøg.
// Et ulæseligt tidspunkt giver 0: så prøves den med det samme og får et rigtigt tidspunkt.
export function retryAt(entry) {
  const at = Date.parse(entry?.at);
  return Number.isNaN(at) ? 0 : at + retryDelay(attemptsOf(entry));
}

// Ligger tidspunktet i fremtiden, er uret skruet tilbage siden afvisningen (fx et tablet, hvis dato
// var forkert). Så prøves den med det samme og får et nyt tidspunkt — ellers ventede den måske et år.
export function mayRetry(entry, nowMs) {
  const at = Date.parse(entry?.at);
  if (!Number.isNaN(at) && nowMs < at) return true;
  return nowMs >= retryAt(entry);
}

// En operation serveren har afvist, flyttes ud af udbakken, så den ikke blokerer resten.
// Afvises samme version igen, tælles forsøget op på den samme post.
export function rejectOperation(operation, status, error = '', storage = defaultStorage(), at = now()) {
  const key = rejectedKey(operation);
  const list = loadRejected(storage);
  const previous = list.find(entry => rejectedKey(entry?.operation) === key);
  const others = list.filter(entry => rejectedKey(entry?.operation) !== key);
  const attempts = previous ? attemptsOf(previous) + 1 : 1;
  const entry = { operation, status, error: String(error || ''), at, attempts };
  storage.setItem(REJECTED_KEY, JSON.stringify([...others, entry].slice(-MAX_REJECTED)));
  removeFromOutbox(operation, storage);
}

// Serveren har taget imod en version: afvisninger af den samme eller en ældre version af posten er forbi.
// (Er en hyldebog afvist i tre versioner, sendes kun den nyeste igen — de to andre er så også klaret.)
function forgetRejection(operation, storage) {
  const accepted = recordVersion(operation);
  if (!accepted) return;
  const covered = entry => {
    const rejected = recordVersion(entry?.operation);
    if (!rejected || rejected.record !== accepted.record) return false;
    if (rejected.version === accepted.version) return true;
    return typeof rejected.version === 'string' && typeof accepted.version === 'string' && rejected.version <= accepted.version;
  };
  const list = loadRejected(storage);
  const remaining = list.filter(entry => !covered(entry));
  if (remaining.length !== list.length) storage.setItem(REJECTED_KEY, JSON.stringify(remaining));
}

// Har serveren allerede denne version af posten (eller en nyere)? remote er renset med sanitizeState.
function serverHas(operation, remote, remotePrizeTime) {
  const atLeast = (known, version) => typeof known === 'string' && typeof version === 'string' && known >= version;
  const byId = (records, id) => records.find(record => record.id === id);
  if (operation.type === 'upsert') return atLeast(byId(remote.books, operation.book.id)?.updatedAt, operation.book.updatedAt);
  if (operation.type === 'shelf') return atLeast(byId(remote.shelf, operation.item.id)?.updatedAt, operation.item.updatedAt);
  if (operation.type === 'settings') return atLeast(remotePrizeTime, operation.updatedAt);
  if (operation.type === 'profile') {
    const known = Object.hasOwn(remote.profiles, operation.reader) ? remote.profiles[operation.reader] : null;
    return atLeast(known?.updatedAt, operation.updatedAt);
  }
  return false;
}

// Efter en vellykket download: afvisninger, som serveren alligevel har fået (fra en anden enhed
// eller ved et senere forsøg), fjernes. Poster uden version bliver liggende.
function pruneRejected(storage, remoteRaw) {
  const remote = sanitizeState(remoteRaw);
  const prizeTime = typeof remoteRaw?.prizeUpdatedAt === 'string' ? remoteRaw.prizeUpdatedAt : '';
  const list = loadRejected(storage);
  const remaining = list.filter(entry => !(versionKey(entry?.operation) && serverHas(entry.operation, remote, prizeTime)));
  if (remaining.length !== list.length) storage.setItem(REJECTED_KEY, JSON.stringify(remaining));
}

// Engangskopi af de rå data fra før boghylden. Den må aldrig overskrives og aldrig vælte opstarten.
function writeBackupOnce(storage) {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw == null || storage.getItem(BACKUP_KEY) != null) return;
    const outbox = storage.getItem(OUTBOX_KEY);
    storage.setItem(BACKUP_KEY, JSON.stringify({ savedAt: now(), state: raw, outbox: outbox ?? null }));
  } catch {
    // Fuldt lager eller en begrænset storage — appen skal starte alligevel.
  }
}

function loadStoredState(storage) {
  const stored = read(storage, STORAGE_KEY, null);
  if (stored) return sanitizeState(stored);
  const legacy = read(storage, LEGACY_STORAGE_KEY, null);
  const migrated = legacy ? sanitizeState(migrateLegacyState(legacy)) : sanitizeState({});
  // Uden v1-data må der ikke sættes et migrerings-tidsstempel på præmien —
  // så ville enheden se sig selv som lige så opdateret som serveren.
  if (!migrated.books.length && !migrated.prize) return sanitizeState({});
  // Bøger fra v1 lægges i udbakken, så en enhed der aldrig nåede at
  // synkronisere også får sine bøger op i familiens fælles log.
  saveLocal(migrated, storage);
  for (const book of migrated.books) queue({ operationId: uuid(), type: 'upsert', createdAt: now(), book }, storage);
  return migrated;
}

// Afviste ændringer er lige så meget enhedens sandhed som udbakken: den gamle app (fx under en
// tilbagerulning) gemmer sin tilstand uden boghylde og profiler, og så findes en afvist hyldebog
// kun i listen over afviste. Sidste skriver vinder, så en ældre version taber altid til en nyere.
export function applyRejected(state, storage = defaultStorage()) {
  let next = state;
  for (const entry of loadRejected(storage)) {
    if (versionKey(entry?.operation)) next = applyOperation(next, entry.operation);
  }
  return next;
}

export function loadLocal(storage = defaultStorage()) {
  writeBackupOnce(storage);
  let state = applyRejected(loadStoredState(storage), storage);
  // Alt der venter i udbakken lægges oven på, så ventende ændringer altid kan ses —
  // også hvis den gemte tilstand blev overskrevet af en forældet kopi.
  for (const operation of loadOutbox(storage)) state = applyOperation(state, operation);
  return state;
}

export function commit(state, operation, storage = defaultStorage()) {
  const next = applyOperation(state, operation);
  saveLocal(next, storage);
  queue(operation, storage);
  return next;
}

/* ---------- én synkroniseringsrunde ---------- */

// Hvilken post en operation ændrer, og hvilken version den bærer.
function recordVersion(operation) {
  if (!isObject(operation)) return null;
  if (operation.type === 'upsert' && isObject(operation.book)) return { record: `book:${operation.book.id}`, version: operation.book.updatedAt };
  if (operation.type === 'shelf' && isObject(operation.item)) return { record: `shelf:${operation.item.id}`, version: operation.item.updatedAt };
  if (operation.type === 'settings') return { record: 'prize:', version: operation.updatedAt };
  if (operation.type === 'profile') return { record: `profile:${operation.reader}`, version: operation.updatedAt };
  return null;
}

// Den præcise version en operation bærer: samme version må aldrig sendes to gange i samme runde.
export function versionKey(operation) {
  const found = recordVersion(operation);
  return found ? `${found.record}:${found.version}` : '';
}

const healId = key => stableUuid(`heal:${key}`);
const isIso = value => typeof value === 'string' && !Number.isNaN(Date.parse(value));

// Lokale poster som serveren ikke har (eller har i en ældre version) sendes op igen.
// Operation-id'et er deterministisk, så alle enheder og alle forsøg giver samme id,
// og serverens onlyIfNew gør gentagelser gratis.
export function healOperations(local, remote, skip) {
  const operations = [];
  const add = (key, build) => {
    if (skip.has(key)) return;
    skip.add(key);
    operations.push({ operationId: healId(key), ...build() });
  };
  const newer = (records, remoteRecords) => {
    const remoteById = new Map(remoteRecords.map(record => [record.id, record]));
    return records.filter(record => {
      const known = remoteById.get(record.id);
      return !known || record.updatedAt > known.updatedAt;
    });
  };
  for (const book of newer(local.books, remote.books)) {
    add(`book:${book.id}:${book.updatedAt}`, () => ({ type: 'upsert', createdAt: book.updatedAt, book }));
  }
  for (const item of newer(local.shelf, remote.shelf)) {
    add(`shelf:${item.id}:${item.updatedAt}`, () => ({ type: 'shelf', createdAt: item.updatedAt, item }));
  }
  // En præmie med v1-migreringens tidsstempel er aldrig sat på denne enhed og sendes ikke op.
  const prizeTime = local.prizeUpdatedAt;
  if (isIso(prizeTime) && prizeTime !== LEGACY_PRIZE_TIME && prizeTime > (remote.prizeUpdatedAt || '')) {
    add(`prize::${prizeTime}`, () => ({ type: 'settings', createdAt: prizeTime, updatedAt: prizeTime, prize: local.prize }));
  }
  for (const { id } of READERS) {
    const profile = local.profiles[id];
    const known = remote.profiles[id];
    if (!profile || (known && profile.updatedAt <= known.updatedAt)) continue;
    add(`profile:${id}:${profile.updatedAt}`, () => ({
      type: 'profile',
      createdAt: profile.updatedAt,
      updatedAt: profile.updatedAt,
      reader: id,
      avatar: profile.avatar
    }));
  }
  return operations;
}

async function readError(response) {
  try {
    const body = await response.json();
    return typeof body?.error === 'string' ? body.error : '';
  } catch {
    return '';
  }
}

// Ét kald til serveren inklusive læsning af svaret, med en øvre grænse for ventetiden.
// Signalet afbryder en rigtig fetch; timeren sørger for, at runden slutter, også når
// en fetch ignorerer signalet eller kroppen aldrig kommer.
async function timedRequest(request, url, options, timeoutMs, readBody) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timer;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller?.abort();
      reject(new Error('Serveren svarede ikke i tide'));
    }, timeoutMs);
  });
  const work = (async () => {
    const response = await request(url, controller ? { ...options, signal: controller.signal } : options);
    return { response, body: await readBody(response) };
  })();
  // Taber arbejdet kapløbet, må dets senere fejl ikke blive en ubehandlet afvisning.
  work.catch(() => {});
  try {
    return await Promise.race([work, expired]);
  } finally {
    clearTimeout(timer);
  }
}

const isPermanent = response => PERMANENT_REJECTIONS.includes(response?.status);

// Næste operation, der skal sendes i denne runde: først udbakken, så de helinger, der ikke kunne
// lægges i udbakken (fx fordi lageret er fuldt). Hver operation sendes højst én gang pr. runde.
function nextOperation(storage, direct, done) {
  const fresh = operation => !done.has(operationKey(operation));
  return loadOutbox(storage).find(fresh) ?? direct.find(fresh);
}

// Lagerfejl efter et svar må ikke stoppe runden: serveren har allerede svaret, og resten af
// udbakken skal stadig op. Det, der ikke kunne skrives ned, prøves igen i næste runde.
function tryStore(write, message) {
  try {
    write();
    return true;
  } catch (error) {
    console.error(message, error);
    return false;
  }
}

// Sender én operation ad gangen. Returnerer false, hvis runden må stoppe (offline).
async function upload({ storage, send, uploaded, accepted, done, unrecorded, rejectedAt, acknowledge }, direct = []) {
  while (true) {
    const operation = nextOperation(storage, direct, done);
    if (!operation) return true;
    const key = operationKey(operation);
    let answer;
    try {
      answer = await send('/api/operations', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(operation)
      }, response => (!response?.ok && isPermanent(response) ? readError(response) : ''));
    } catch {
      return false;
    }
    const { response, body } = answer;
    if (response?.ok) {
      done.add(key);
      uploaded.add(versionKey(operation));
      accepted.add(key);
      acknowledge(versionKey(operation));
      tryStore(() => removeFromOutbox(operation, storage), 'Udbakken kunne ikke opdateres:');
      tryStore(() => forgetRejection(operation, storage), 'Listen over afviste ændringer kunne ikke opdateres:');
    } else if (isPermanent(response)) {
      done.add(key);
      // Kan afvisningen ikke skrives ned, bliver operationen i udbakken og prøves i næste runde —
      // men resten af udbakken sendes stadig, og familien får besked om den.
      const recorded = tryStore(() => rejectOperation(operation, response.status, body, storage, rejectedAt()), 'Afvisningen kunne ikke gemmes:');
      if (!recorded) unrecorded.add(key);
    } else {
      return false;
    }
  }
}

// Et svar fra GET /api/state tæles kun som familiens log, hvis det ligner en: et objekt med en bogliste.
// En tom krop eller en fejlside med status 200 ville ellers få enheden til at sende alt op igen.
const looksLikeState = body => isObject(body) && !Array.isArray(body) && Array.isArray(body.books);

const toMs = value => (value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(value));

/**
 * Én fuld runde: upload → download → flet → hel → (upload igen).
 * Kaster aldrig; resultatet meldes gennem onStatus og returværdien.
 * timeoutMs: længste ventetid pr. kald. now: uret (ms eller Date), så tests kan styre tiden.
 * recent: versioner, serveren har kvitteret for (version → tidspunkt i ms). Kalderen ejer den, så den
 * lever på tværs af runder; uden den husker runden kun sig selv.
 */
export async function runSyncPass({
  storage = defaultStorage(),
  fetch = globalThis.fetch,
  getState,
  setState,
  onStatus = () => {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
  now: clock = Date.now,
  recent = new Map()
}) {
  const fetchImpl = fetch;
  // Kaldes som fri funktion: window.fetch kaldt som metode på et andet objekt giver "Illegal invocation".
  const request = (...args) => fetchImpl(...args);
  const send = (url, options, readBody) => timedRequest(request, url, options, timeoutMs, readBody);
  const nowMs = () => toMs(clock());
  const rejectedAt = () => new Date(nowMs()).toISOString();
  // Afvisninger, der ikke kunne skrives ned, tælles med, så familien ikke får at vide, at alt er i orden.
  const unrecorded = new Set();
  const counts = () => ({ pending: loadOutbox(storage).length, rejected: countRejected(storage) + unrecorded.size });
  const report = (phase, extra = {}) => {
    const status = { phase, ...counts(), healed: 0, ...extra };
    if (unrecorded.size) status.unrecorded = unrecorded.size;
    onStatus(status);
    return status;
  };
  const uploaded = new Set();
  const accepted = new Set();
  const done = new Set();
  const acknowledge = key => { if (key) recent.set(key, nowMs()); };
  const context = { storage, send, uploaded, accepted, done, unrecorded, rejectedAt, acknowledge };
  let repairs = [];
  // Kun helinger, serveren faktisk har taget imod i denne runde, meldes som sendt op.
  const healed = () => repairs.filter(operation => accepted.has(operationKey(operation))).length;
  try {
    report('syncing');
    if (!(await upload(context))) return report('offline');

    const { response, body: remote } = await send('/api/state', { cache: 'no-store' }, answer => (answer?.ok ? answer.json() : null));
    if (!response?.ok || !looksLikeState(remote)) return report('offline');
    tryStore(() => pruneRejected(storage, remote), 'Listen over afviste ændringer kunne ikke ryddes:');
    // Afviste ændringer lægges oven på, så de kan heles, selv hvis den gemte tilstand har mistet dem.
    const merged = applyRejected(mergeStates(getState(), remote), storage);
    setState(merged);

    // Samme version sendes aldrig to gange i en runde. En afvist version venter, til dens
    // ventetid er gået — så heles den igen som alt andet, serveren mangler.
    const skip = new Set(uploaded);
    for (const operation of loadOutbox(storage)) skip.add(versionKey(operation));
    const current = nowMs();
    for (const entry of loadRejected(storage)) {
      if (!mayRetry(entry, current)) skip.add(versionKey(entry?.operation));
    }
    // Det, serveren kvitterede for inden for fristen, er ikke væk, selv om svaret ikke viser det endnu.
    for (const [key, at] of recent) {
      if (current >= at && current - at < HEAL_GRACE_MS) skip.add(key);
      else recent.delete(key);
    }
    repairs = healOperations(merged, sanitizeState(remote), skip);
    // Helinger bygges forfra i hver runde. Kan de ikke lægges i udbakken (fuldt lager), sendes de
    // direkte fra hukommelsen — ellers kom en ændring, som udbakken ikke kunne gemme, aldrig op.
    const direct = repairs.filter(operation => !tryStore(() => queue(operation, storage), 'Helingen kunne ikke lægges i udbakken:'));
    if (!(await upload(context, direct))) return report('offline', { healed: healed() });

    return report('online', { lastSync: new Date(), healed: healed() });
  } catch {
    return report('offline', { healed: healed() });
  }
}

// Den gamle API: én runde på en given tilstand. Bruges af tests og ældre kaldere.
export async function synchronize(state, onStatus = () => {}) {
  let current = state;
  const storage = defaultStorage();
  await runSyncPass({
    storage,
    fetch: globalThis.fetch,
    getState: () => current,
    setState: next => {
      current = next;
      saveLocal(next, storage);
    },
    onStatus
  });
  return current;
}
