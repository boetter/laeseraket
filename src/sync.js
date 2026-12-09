import { BACKUP_KEY, OUTBOX_KEY, READERS, REJECTED_KEY, STORAGE_KEY } from './config.js';
import { LEGACY_PRIZE_TIME, LEGACY_STORAGE_KEY, migrateLegacyState } from './legacy.js';
import { applyOperation, mergeStates, now, sanitizeState, stableUuid, uuid } from './state.js';

// Alle funktioner tager storage som parameter, men falder tilbage til den globale
// localStorage på kaldstidspunktet — de gamle tests sætter global.localStorage løbende.
const defaultStorage = () => globalThis.localStorage;
const isObject = value => value !== null && typeof value === 'object';
const MAX_REJECTED = 200;
// Statuskoder hvor serveren har sagt endegyldigt nej. Alt andet (5xx, 408, 429, netværk) prøves igen.
const PERMANENT_REJECTIONS = [400, 413, 422];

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
export const saveLocal = (state, storage = defaultStorage()) => storage.setItem(STORAGE_KEY, JSON.stringify(state));

// Udbakken skrives altid som læs-ret-skriv mod det, der ligger på disken lige nu,
// aldrig som en liste der blev læst tidligere — ellers kan en samtidig ændring forsvinde.
export function queue(operation, storage = defaultStorage()) {
  const outbox = loadOutbox(storage);
  const key = operationKey(operation);
  if (outbox.some(item => operationKey(item) === key)) return;
  storage.setItem(OUTBOX_KEY, JSON.stringify([...outbox, operation]));
}

export function removeFromOutbox(operation, storage = defaultStorage()) {
  const key = operationKey(operation);
  const outbox = loadOutbox(storage);
  const remaining = outbox.filter(item => operationKey(item) !== key);
  if (remaining.length !== outbox.length) storage.setItem(OUTBOX_KEY, JSON.stringify(remaining));
}

// En operation serveren har afvist for altid, flyttes i karantæne, så den ikke blokerer resten af udbakken.
export function rejectOperation(operation, status, error = '', storage = defaultStorage()) {
  const key = operationKey(operation);
  const others = loadRejected(storage).filter(entry => operationKey(entry?.operation) !== key);
  const entry = { operation, status, error: String(error || ''), at: now() };
  storage.setItem(REJECTED_KEY, JSON.stringify([...others, entry].slice(-MAX_REJECTED)));
  removeFromOutbox(operation, storage);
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

export function loadLocal(storage = defaultStorage()) {
  writeBackupOnce(storage);
  let state = loadStoredState(storage);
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

// Den præcise version en operation bærer: samme version må aldrig sendes to gange i samme runde.
export function versionKey(operation) {
  if (!isObject(operation)) return '';
  if (operation.type === 'upsert' && isObject(operation.book)) return `book:${operation.book.id}:${operation.book.updatedAt}`;
  if (operation.type === 'shelf' && isObject(operation.item)) return `shelf:${operation.item.id}:${operation.item.updatedAt}`;
  if (operation.type === 'settings') return `prize::${operation.updatedAt}`;
  if (operation.type === 'profile') return `profile:${operation.reader}:${operation.updatedAt}`;
  return '';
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

// Sender udbakken én operation ad gangen. Returnerer false, hvis runden må stoppe (offline).
async function upload({ storage, request, uploaded }) {
  while (true) {
    const outbox = loadOutbox(storage);
    if (!outbox.length) return true;
    const operation = outbox[0];
    let response;
    try {
      response = await request('/api/operations', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(operation)
      });
    } catch {
      return false;
    }
    if (response?.ok) {
      removeFromOutbox(operation, storage);
      uploaded.add(versionKey(operation));
    } else if (PERMANENT_REJECTIONS.includes(response?.status)) {
      rejectOperation(operation, response.status, await readError(response), storage);
    } else {
      return false;
    }
    // Kunne operationen ikke fjernes (fx et fuldt lager), ville løkken aldrig slutte.
    const key = operationKey(operation);
    if (loadOutbox(storage).some(item => operationKey(item) === key)) return false;
  }
}

/**
 * Én fuld runde: upload → download → flet → hel → (upload igen).
 * Kaster aldrig; resultatet meldes gennem onStatus og returværdien.
 */
export async function runSyncPass({ storage = defaultStorage(), fetch = globalThis.fetch, getState, setState, onStatus = () => {} }) {
  const fetchImpl = fetch;
  // Kaldes som fri funktion: window.fetch kaldt som metode på et andet objekt giver "Illegal invocation".
  const request = (...args) => fetchImpl(...args);
  const counts = () => ({ pending: loadOutbox(storage).length, rejected: loadRejected(storage).length });
  const report = (phase, extra = {}) => {
    const status = { phase, ...counts(), healed: 0, ...extra };
    onStatus(status);
    return status;
  };
  let healed = 0;
  try {
    report('syncing');
    const uploaded = new Set();
    if (!(await upload({ storage, request, uploaded }))) return report('offline');

    const response = await request('/api/state', { cache: 'no-store' });
    if (!response?.ok) return report('offline');
    const remote = await response.json();
    const merged = mergeStates(getState(), remote);
    setState(merged);

    const skip = new Set(uploaded);
    for (const operation of loadOutbox(storage)) skip.add(versionKey(operation));
    for (const entry of loadRejected(storage)) skip.add(versionKey(entry?.operation));
    const repairs = healOperations(merged, sanitizeState(remote), skip);
    for (const operation of repairs) queue(operation, storage);
    healed = repairs.length;
    if (healed && !(await upload({ storage, request, uploaded }))) return report('offline', { healed });

    return report('online', { lastSync: new Date(), healed });
  } catch {
    return report('offline', { healed });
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
