import { STORAGE_KEY } from './config.js';
import { applyOperation, mergeStates, sanitizeState } from './state.js';
import { loadLocal, loadOutbox, loadRejected, queue, runSyncPass, saveLocal } from './sync.js';

const LOCAL_FIELDS = ['muted', 'celebrated'];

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
  events = globalThis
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

  const status = () => ({
    phase: lastStatus.phase,
    pending: loadOutbox(storage).length,
    rejected: loadRejected(storage).length,
    healed: lastStatus.healed,
    lastSync: lastStatus.lastSync
  });

  const notifyChange = () => {
    if (!destroyed) onChange(state);
  };

  const setStatus = next => {
    lastStatus = { ...lastStatus, ...next, lastSync: next.lastSync ?? lastStatus.lastSync };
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
    let next = state;
    for (const operation of operations) next = applyOperation(next, operation);
    // Tilstanden gemmes før udbakken: går det galt midt imellem, findes posten
    // lokalt, og helingen sender den op ved næste runde.
    saveLocal(next, storage);
    for (const operation of operations) queue(operation, storage);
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
        setState: next => {
          state = next;
          saveLocal(state, storage);
          notifyChange();
        },
        onStatus: setStatus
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
  function onStorage(event) {
    if (destroyed || !event) return;
    if (event.key !== STORAGE_KEY || !event.newValue) return;
    let parsed;
    try {
      parsed = JSON.parse(event.newValue);
    } catch {
      return;
    }
    state = mergeStates(state, sanitizeState(parsed));
    notifyChange();
  }

  if (typeof events?.addEventListener === 'function') events.addEventListener('storage', onStorage);

  function destroy() {
    destroyed = true;
    if (typeof events?.removeEventListener === 'function') events.removeEventListener('storage', onStorage);
  }

  return { getState, commit, patchLocal, sync, status, destroy };
}
