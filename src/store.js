import { READERS, STORAGE_KEY } from './config.js';
import { applyOperation, applyOperations, mergeStates, sanitizeState } from './state.js';
import { countRejected, loadLocal, loadOutbox, queue, queueMany, runSyncPass, saveLocal } from './sync.js';

const LOCAL_FIELDS = ['muted', 'celebrated'];
// Flere operationer end dette i én commit er en import: de lægges på i ét gennemløb, og udbakken
// skrives én gang. Hverdagens ændringer (en til to operationer) går præcis den vej, de altid har.
const BULK = 8;

// Hver posts version som id → updatedAt. Enhedens egne felter (lyd, viste milepæle) er ikke med.
function versions(state) {
  const map = new Map();
  for (const book of state.books) map.set(`book:${book.id}`, book.updatedAt);
  for (const item of state.shelf) map.set(`shelf:${item.id}`, item.updatedAt);
  for (const { id } of READERS) {
    if (state.profiles[id]) map.set(`profile:${id}`, state.profiles[id].updatedAt);
  }
  if (state.prizeUpdatedAt) map.set('prize', state.prizeUpdatedAt);
  return map;
}

// Har ours en post (eller en nyere version af en), som theirs mangler?
function hasMoreThan(ours, theirs) {
  const known = versions(theirs);
  for (const [key, version] of versions(ours)) {
    if (!known.has(key) || known.get(key) < version) return true;
  }
  return false;
}

/**
 * Den eneste ejer af appens tilstand. Alle ændringer går gennem commit(), og
 * synkroniseringen fletter ind i tilstanden som den er, når svaret kommer —
 * ikke som den var, da runden startede.
 */
export function createStore({
  onChange = () => {},
  onStatus = () => {},
  fetch = globalThis.fetch,
  storage = globalThis.localStorage,
  events = globalThis,
  timeoutMs,
  now
} = {}) {
  let state = loadLocal(storage);
  let destroyed = false;
  let lastStatus = { phase: 'idle', healed: 0, lastSync: null };

  // Single-flight: hvert kald af sync() får et nummer; en runde dækker alle numre
  // der var uddelt, da den startede. Kald undervejs giver præcis én runde mere.
  let requested = 0;
  let completed = 0;
  let running = null;
  const waiters = [];
  // Versioner, serveren har kvitteret for i denne session (se HEAL_GRACE_MS i sync.js).
  const recent = new Map();
  // Kunne enheden ikke gemme det, synkroniseringen sidst hentede (fuldt lager)? Det vises alligevel.
  let storageFull = false;

  // unrecorded: afvisninger fra seneste runde, som lageret ikke kunne gemme. De tæller med.
  const status = () => ({
    phase: lastStatus.phase,
    pending: loadOutbox(storage).length,
    rejected: countRejected(storage) + (lastStatus.unrecorded || 0),
    healed: lastStatus.healed,
    lastSync: lastStatus.lastSync,
    storageFull
  });

  // En visning, der fejler, må aldrig stoppe synkroniseringen eller en gemning.
  const notifyChange = () => {
    if (destroyed) return;
    try {
      onChange(state);
    } catch (error) {
      console.error('Visningen kunne ikke opdateres:', error);
    }
  };

  const setStatus = next => {
    lastStatus = { ...lastStatus, ...next, unrecorded: next.unrecorded || 0, lastSync: next.lastSync ?? lastStatus.lastSync };
    if (destroyed) return;
    try {
      onStatus(status());
    } catch {
      // En fejl i visningen må ikke stoppe synkroniseringen.
    }
  };

  function getState() {
    return state;
  }

  function commit(operationOrArray) {
    const operations = [].concat(operationOrArray).filter(Boolean);
    if (!operations.length) return state;
    const bulk = operations.length > BULK;
    let next = state;
    if (bulk) next = applyOperations(state, operations);
    else for (const operation of operations) next = applyOperation(next, operation);
    // Tilstanden gemmes før udbakken. Kan tilstanden ikke gemmes, ændres intet, og fejlen
    // går videre til kalderen. Kan udbakken ikke gemmes bagefter, er ændringen alligevel gemt:
    // posten ligger i den lokale tilstand, og helingen sender den op ved næste vellykkede runde.
    saveLocal(next, storage);
    try {
      if (bulk) queueMany(operations, storage);
      else for (const operation of operations) queue(operation, storage);
    } catch (error) {
      console.error('Udbakken kunne ikke gemmes — ændringen sendes op ved næste synkronisering:', error);
    }
    state = next;
    notifyChange();
    return state;
  }

  function patchLocal(patch = {}) {
    const allowed = {};
    for (const key of LOCAL_FIELDS) {
      if (Object.hasOwn(patch, key)) allowed[key] = patch[key];
    }
    state = sanitizeState({ ...state, ...allowed });
    saveLocal(state, storage);
    notifyChange();
    return state;
  }

  async function pass() {
    try {
      await runSyncPass({
        storage,
        fetch,
        getState,
        // Det hentede vises, også når enheden ikke kan gemme det (fuldt lager): serveren har det,
        // og næste start henter det igen. Ellers så familien hverken nye bøger eller sandheden om
        // synkroniseringen. Enhedens egne ændringer afvises stadig i commit, hvis de ikke kan gemmes.
        setState: next => {
          state = next;
          try {
            saveLocal(state, storage);
            storageFull = false;
          } catch (error) {
            storageFull = true;
            console.error('Det hentede kunne ikke gemmes på enheden — det vises alligevel:', error);
          }
          notifyChange();
        },
        onStatus: setStatus,
        recent,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
        ...(now === undefined ? {} : { now })
      });
    } catch {
      setStatus({ phase: 'offline', healed: 0 });
    }
  }

  async function drive() {
    while (completed < requested && !destroyed) {
      const covering = requested;
      await pass();
      completed = covering;
      for (let index = waiters.length - 1; index >= 0; index--) {
        if (waiters[index].ticket <= completed) waiters.splice(index, 1)[0].resolve(status());
      }
    }
    running = null;
    // Efter destroy() venter ingen længere på en runde.
    for (const waiter of waiters.splice(0)) waiter.resolve(status());
  }

  function sync() {
    if (destroyed) return Promise.resolve(status());
    requested += 1;
    const ticket = requested;
    const done = new Promise(resolve => waiters.push({ ticket, resolve }));
    if (!running) running = drive();
    return done;
  }

  // En anden fane har gemt: flet dens tilstand ind i vores, så ingen af dem overskriver den anden.
  // Den gamle app (uden boghylde og profiler) gemmer hele sin tilstand oven i vores. Mangler den
  // gemte udgave noget, som vi har, skrives den flettede tilstand tilbage — ellers ville en
  // hyldebog, der endnu ikke er sendt op, kun findes i denne fanes hukommelse. Har den gemte udgave
  // allerede alt, skrives intet, så to nye faner ikke skriver frem og tilbage i det uendelige.
  function onStorage(event) {
    if (destroyed || !event) return;
    if (event.key !== STORAGE_KEY || !event.newValue) return;
    let incoming;
    try {
      incoming = sanitizeState(JSON.parse(event.newValue));
    } catch {
      return;
    }
    state = mergeStates(state, incoming);
    if (hasMoreThan(state, incoming)) {
      try {
        // Lyd er et valg for hele enheden: den anden fanes valg bevares på disken.
        saveLocal({ ...state, muted: incoming.muted }, storage);
      } catch (error) {
        console.error('Den flettede tilstand kunne ikke gemmes:', error);
      }
    }
    notifyChange();
  }

  if (typeof events?.addEventListener === 'function') events.addEventListener('storage', onStorage);

  function destroy() {
    destroyed = true;
    if (typeof events?.removeEventListener === 'function') events.removeEventListener('storage', onStorage);
  }

  return { getState, commit, patchLocal, sync, status, destroy };
}
