import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVATE_WAIT, ASK_BUILD, ASK_WAIT, CHECK_PAUSE, RETRY_EVERY, STALE_AFTER, TAKE_OVER,
  afterTakeOver, isSafe, nextStep, staleReload, watchUpdates
} from '../src/ui/update.js';

// Siden må først skifte til en ny udgave, når intet barn er midt i noget. Testene kører
// src/ui/update.js mod en falsk side, et falsk ur og en falsk service worker.

const field = (value, defaultValue = '', type = 'text') => ({ type, value, defaultValue });

// En falsk side: åbne ark, felter og fejringslag styres af testen.
function fakeDoc({ build = 'aaaaaaaaaa' } = {}) {
  const listeners = {};
  const doc = {
    documentElement: { dataset: build ? { build } : {} },
    hidden: false,
    warm: true,
    fetching: false,
    sheetOpen: false,
    party: false,
    riding: false,
    fields: [],
    querySelector(selector) {
      if (selector === ':root:not([data-warm])') return doc.warm ? null : {};
      if (selector === '[data-fetching]') return doc.fetching ? {} : null;
      if (selector === 'dialog[open]') return doc.sheetOpen ? {} : null;
      if (selector === '.party-layer > :not(.sr-only)') return doc.party ? {} : null;
      if (selector === '[data-riding]') return doc.riding ? {} : null;
      throw new Error(`uventet selector ${selector}`);
    },
    querySelectorAll: () => doc.fields,
    addEventListener: (type, listener) => (listeners[type] ||= []).push(listener),
    fire: type => (listeners[type] || []).forEach(listener => listener({ type }))
  };
  return doc;
}

// Et falsk ur: setTimeout og setInterval kører først, når testen skruer tiden frem.
function fakeClock(start = 1_000_000) {
  let now = start;
  let next = 0;
  const timers = new Map();
  const add = (callback, ms, every) => {
    next += 1;
    timers.set(next, { callback, at: now + ms, every });
    return next;
  };
  return {
    now: () => now,
    setTimeout: (callback, ms) => add(callback, ms, 0),
    setInterval: (callback, ms) => add(callback, ms, ms),
    clear: id => timers.delete(id),
    pending: () => timers.size,
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        const [id, timer] = due;
        now = timer.at;
        if (timer.every) timer.at += timer.every;
        else timers.delete(id);
        timer.callback();
        await settle();
      }
      now = end;
      await settle();
    }
  };
}

const settle = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  await new Promise(resolve => setImmediate(resolve));
};

// En falsk service worker. answer: den udgave, den svarer, når siden spørger (undefined: den svarer ikke).
function fakeWorker({ answer, state = 'installed' } = {}) {
  const listeners = {};
  const worker = {
    state,
    received: [],
    postMessage(message, ports = []) {
      worker.received.push(message);
      if (message.type === ASK_BUILD.type && answer !== undefined) ports[0].postMessage({ build: answer });
    },
    addEventListener: (type, listener) => (listeners[type] ||= []).push(listener),
    removeEventListener: (type, listener) => {
      listeners[type] = (listeners[type] || []).filter(entry => entry !== listener);
    },
    setState(next) {
      worker.state = next;
      (listeners.statechange || []).forEach(listener => listener());
    }
  };
  return worker;
}

// Navigatorens serviceWorker med én registrering. registration: false giver et tomt svar fra register().
function fakeContainer({ controller = null, registration = {}, rejects = false } = {}) {
  const listeners = {};
  const regListeners = {};
  const reg = registration === false ? undefined : {
    waiting: null,
    installing: null,
    updates: 0,
    update() {
      reg.updates += 1;
      return Promise.resolve(reg);
    },
    addEventListener: (type, listener) => (regListeners[type] ||= []).push(listener),
    ...registration
  };
  const container = {
    controller,
    registration: reg,
    register: () => (rejects ? Promise.reject(new Error('nej')) : Promise.resolve(reg)),
    addEventListener: (type, listener) => (listeners[type] ||= []).push(listener),
    // En ny service worker tager over (i den rækkefølge, browseren gør det: først skiftet, så oprydningen).
    switchTo(worker) {
      container.controller = worker;
      if (reg?.waiting === worker) reg.waiting = null;
      (listeners.controllerchange || []).forEach(listener => listener());
    },
    // En ny udgave er installeret og venter.
    install(worker) {
      reg.installing = worker;
      (regListeners.updatefound || []).forEach(listener => listener());
      reg.installing = null;
      reg.waiting = worker;
      worker.setState('installed');
    }
  };
  return container;
}

// Hele miljøet. cacheNames: de cacher, browseren har lige nu.
function setup({ build, sw = fakeContainer(), cacheNames = [], onLine = true } = {}) {
  const clock = fakeClock();
  const doc = fakeDoc({ build });
  const winListeners = {};
  const reloads = [];
  const win = {
    navigator: { onLine },
    location: { reload: () => reloads.push(clock.now()) },
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clear,
    setInterval: clock.setInterval,
    clearInterval: clock.clear,
    addEventListener: (type, listener) => (winListeners[type] ||= []).push(listener),
    fire: type => (winListeners[type] || []).forEach(listener => listener({ type }))
  };
  const env = {
    win,
    doc,
    sw,
    cacheNames: async () => (typeof cacheNames === 'function' ? cacheNames() : cacheNames),
    channel: () => {
      const port1 = { onmessage: null };
      return { port1, port2: { postMessage: data => port1.onmessage?.({ data }) } };
    },
    now: clock.now
  };
  return { env, clock, doc, win, sw, reloads };
}

const OWN = 'aaaaaaaaaa';
const NEW = 'bbbbbbbbbb';
const cacheOf = build => `laeseraket-shell-v6-${build}`;

/* ---------- de rene regler ---------- */

test('isSafe: et åbent ark, et felt med tekst, en fejring på skærmen eller en tur med raketten holder siden', () => {
  const doc = fakeDoc();
  assert.equal(isSafe(doc), true);
  doc.warm = false;
  assert.equal(isSafe(doc), false, 'siden henter stadig sine egne dele');
  doc.warm = true;
  doc.fetching = true;
  assert.equal(isSafe(doc), false, '3D-scenens filer hentes');
  doc.fetching = false;
  doc.sheetOpen = true;
  assert.equal(isSafe(doc), false, 'et åbent ark');
  doc.sheetOpen = false;
  doc.fields = [field('Mio, min')];
  assert.equal(isSafe(doc), false, 'nogen skriver');
  doc.fields = [field('', ''), field('Pippi', 'Pippi')];
  assert.equal(isSafe(doc), true, 'felter, der står, som de stod, tæller ikke');
  doc.fields = [field('2026-12-09', '2026-12-08', 'date'), field('on', '', 'checkbox')];
  assert.equal(isSafe(doc), true, 'en dato, appen selv har sat frem, spærrer ikke for altid');
  doc.fields = [];
  doc.party = true;
  assert.equal(isSafe(doc), false, 'en fejring på skærmen');
  doc.party = false;
  doc.riding = true;
  assert.equal(isSafe(doc), false, 'et barn på tur med raketten');
});

test('afterTakeOver: samme udgave bliver, en anden genindlæses, den første installation aldrig', () => {
  assert.equal(afterTakeOver({ build: OWN, controlled: true, served: OWN }), 'stay');
  assert.equal(afterTakeOver({ build: OWN, controlled: true, served: NEW }), 'reload');
  // Uden svar afgør cacherne, efter at den nye service worker har ryddet op.
  assert.equal(afterTakeOver({ build: OWN, controlled: true, cacheNames: [cacheOf(OWN)] }), 'stay');
  assert.equal(afterTakeOver({ build: OWN, controlled: true, cacheNames: [cacheOf(NEW)] }), 'reload');
  assert.equal(afterTakeOver({ build: OWN, controlled: true, cacheNames: [] }), 'reload');
  // Den gamle apps service worker gav en nyindlæst ny side videre: samme udgave.
  assert.equal(afterTakeOver({ build: OWN, controlled: true, cacheNames: ['laeseraket-shell-v4', cacheOf(OWN)] }), 'stay');
  // Første installation (ingen service worker før) og en side uden aftryk bliver altid.
  assert.equal(afterTakeOver({ build: OWN, controlled: false, served: NEW }), 'stay');
  assert.equal(afterTakeOver({ build: '', controlled: true, served: NEW }), 'stay');
});

test('nextStep: intet at gøre, vent, sig til eller genindlæs', () => {
  assert.equal(nextStep({ reloadDue: false, waiting: false, safe: true }), 'idle');
  assert.equal(nextStep({ reloadDue: false, waiting: false, safe: false }), 'idle');
  assert.equal(nextStep({ reloadDue: false, waiting: true, safe: false }), 'wait');
  assert.equal(nextStep({ reloadDue: true, waiting: false, safe: false }), 'wait');
  assert.equal(nextStep({ reloadDue: false, waiting: true, safe: true }), 'take-over');
  assert.equal(nextStep({ reloadDue: true, waiting: true, safe: true }), 'reload');
});

test('staleReload: først efter 12 timer, kun med net og kun, når det er sikkert', () => {
  const loadedAt = 0;
  assert.equal(staleReload({ loadedAt, now: STALE_AFTER - 1, onLine: true, safe: true }), false);
  assert.equal(staleReload({ loadedAt, now: STALE_AFTER, onLine: true, safe: true }), true);
  assert.equal(staleReload({ loadedAt, now: STALE_AFTER, onLine: false, safe: true }), false);
  assert.equal(staleReload({ loadedAt, now: STALE_AFTER, onLine: true, safe: false }), false);
});

/* ---------- uden service worker: den gamle regel ---------- */

for (const [label, sw] of [
  ['ingen service worker i browseren', null],
  ['register() svarer tomt (service workers spærret, som i de fleste browserscenarier)', fakeContainer({ registration: false })],
  ['register() fejler', fakeContainer({ rejects: true })]
]) {
  test(`uden service worker (${label}): siden kaster ikke og genindlæses efter 12 timer, når det er sikkert`, async () => {
    const { env, clock, doc, reloads } = setup({ build: OWN, sw });
    let updates;
    assert.doesNotThrow(() => { updates = watchUpdates(env); });
    await settle();
    assert.equal(updates.reloadIfStale(), false, 'lige efter start');
    await clock.advance(STALE_AFTER);
    doc.fields = [field('Halvt skrevet titel')];
    assert.equal(updates.reloadIfStale(), false, 'aldrig midt i en indtastning');
    doc.fields = [];
    doc.sheetOpen = true;
    assert.equal(updates.reloadIfStale(), false, 'aldrig med et åbent ark');
    doc.sheetOpen = false;
    assert.equal(updates.reloadIfStale(), true);
    assert.equal(reloads.length, 1);
    assert.equal(updates.reloadIfStale(), true, 'genindlæsningen er i gang');
    assert.equal(reloads.length, 1, 'kun én gang');
  });
}

test('uden service worker og uden net: ingen genindlæsning', async () => {
  const { env, clock, reloads } = setup({ build: OWN, sw: null, onLine: false });
  const updates = watchUpdates(env);
  await clock.advance(STALE_AFTER + 1);
  assert.equal(updates.reloadIfStale(), false);
  assert.equal(reloads.length, 0);
});

/* ---------- med service worker ---------- */

test('med service worker genindlæser 12-timers-reglen aldrig: cachen ville give samme udgave', async () => {
  const sw = fakeContainer({ controller: fakeWorker({ state: 'activated' }) });
  const { env, clock, reloads } = setup({ build: OWN, sw });
  const updates = watchUpdates(env);
  await settle();
  await clock.advance(STALE_AFTER * 2);
  assert.equal(updates.reloadIfStale(), false);
  assert.equal(reloads.length, 0);
});

test('en ny udgave venter, og siden er i ro: den spørges om udgaven, tager over, og siden genindlæses med det samme', async () => {
  const sw = fakeContainer({ controller: fakeWorker({ state: 'activated' }) });
  const { env, doc, reloads } = setup({ build: OWN, sw, cacheNames: [cacheOf(OWN), cacheOf(NEW)] });
  watchUpdates(env);
  await settle();
  const next = fakeWorker({ answer: NEW, state: 'installing' });
  sw.install(next);
  await settle();
  assert.deepEqual(next.received, [ASK_BUILD, TAKE_OVER], 'først spørgsmålet, så besked om at tage over');
  assert.equal(doc.documentElement.dataset.update, 'taking-over');
  next.setState('activating');
  sw.switchTo(next);
  await settle();
  // Siden ventede ikke på oprydningen: den vidste allerede, at udgaven er en anden.
  assert.equal(reloads.length, 1);
  assert.equal(doc.documentElement.dataset.update, 'reloading');
});

test('samme udgave (den gamle apps service worker gav siden videre): den nye tager over, siden bliver', async () => {
  const sw = fakeContainer({ controller: fakeWorker({ state: 'activated' }) });
  const { env, clock, reloads, doc } = setup({ build: OWN, sw, cacheNames: ['laeseraket-shell-v4', cacheOf(OWN)] });
  watchUpdates(env);
  await settle();
  const next = fakeWorker({ answer: OWN });
  sw.install(next);
  await settle();
  assert.deepEqual(next.received, [ASK_BUILD, TAKE_OVER]);
  sw.switchTo(next);
  next.setState('activated');
  await clock.advance(RETRY_EVERY * 3);
  assert.equal(reloads.length, 0);
  assert.equal(doc.documentElement.dataset.update, undefined, 'intet venter længere');
  assert.equal(clock.pending(), 0, 'uret står stille');
});

test('nogen skriver: den nye udgave venter, til feltet er tomt igen', async () => {
  const sw = fakeContainer({ controller: fakeWorker({ state: 'activated' }) });
  const { env, clock, doc, reloads } = setup({ build: OWN, sw });
  watchUpdates(env);
  await settle();
  doc.fields = [field('Ronja Røverdat')];
  const next = fakeWorker({ answer: NEW });
  sw.install(next);
  await settle();
  assert.deepEqual(next.received, [], 'intet skift, mens der skrives');
  assert.equal(doc.documentElement.dataset.update, 'held');
  await clock.advance(RETRY_EVERY * 5);
  assert.deepEqual(next.received, []);
  assert.ok(Number(doc.documentElement.dataset.updateHeld) >= 5, 'der kigges igen med faste mellemrum');
  // Bogen er sendt, og formularen er tom igen.
  doc.fields = [field('')];
  await clock.advance(RETRY_EVERY);
  assert.deepEqual(next.received, [ASK_BUILD, TAKE_OVER]);
  sw.switchTo(next);
  await settle();
  assert.equal(reloads.length, 1);
});

test('siden henter stadig sine egne dele: den nye udgave venter, til den er færdig', async () => {
  const sw = fakeContainer({ controller: fakeWorker({ state: 'activated' }) });
  const { env, clock, doc, reloads } = setup({ build: OWN, sw });
  watchUpdates(env);
  await settle();
  // Lige åbnet: de øvrige visninger hentes endnu i baggrunden.
  doc.warm = false;
  const next = fakeWorker({ answer: NEW });
  sw.install(next);
  await settle();
  assert.deepEqual(next.received, [], 'intet skift, mens siden selv henter filer');
  assert.equal(doc.documentElement.dataset.update, 'held');
  await clock.advance(RETRY_EVERY * 3);
  assert.deepEqual(next.received, []);
  // Visningerne er hentet, men nu henter rumrejsen 3D-scenens filer: stadig intet skift.
  doc.warm = true;
  doc.fetching = true;
  await clock.advance(RETRY_EVERY);
  assert.deepEqual(next.received, []);
  // Alt er hentet: nu bedes den nye udgave tage over.
  doc.fetching = false;
  await clock.advance(RETRY_EVERY);
  assert.deepEqual(next.received, [ASK_BUILD, TAKE_OVER]);
  sw.switchTo(next);
  await settle();
  assert.equal(reloads.length, 1);
});

test('et ark lukkes: siden prøver igen med det samme', async () => {
  const sw = fakeContainer({ controller: fakeWorker({ state: 'activated' }) });
  const { env, doc } = setup({ build: OWN, sw });
  watchUpdates(env);
  await settle();
  doc.sheetOpen = true;
  const next = fakeWorker({ answer: NEW });
  sw.install(next);
  await settle();
  assert.deepEqual(next.received, []);
  doc.sheetOpen = false;
  doc.fire('close');
  await settle();
  assert.deepEqual(next.received, [ASK_BUILD, TAKE_OVER]);
});

test('en anden fane fik den nye udgave til at tage over: siden venter på oprydningen, ser i cacherne og genindlæses, når den er i ro', async () => {
  const sw = fakeContainer({ controller: fakeWorker({ state: 'activated' }) });
  let names = [cacheOf(OWN), cacheOf(NEW)];
  const { env, clock, doc, reloads } = setup({ build: OWN, sw, cacheNames: () => names });
  watchUpdates(env);
  await settle();
  doc.fields = [field('Brødrene Løvehjerte')];
  const next = fakeWorker({ state: 'activating' });
  sw.switchTo(next);
  await clock.advance(100);
  // Den gamle cache er der endnu: oprydningen er ikke færdig, så der må ikke konkluderes noget.
  assert.equal(reloads.length, 0);
  names = [cacheOf(NEW)];
  next.setState('activated');
  await settle();
  assert.equal(reloads.length, 0, 'ikke midt i en indtastning');
  assert.equal(doc.documentElement.dataset.update, 'held');
  doc.fields = [field('')];
  await clock.advance(RETRY_EVERY);
  assert.equal(reloads.length, 1);
});

test('den første installation genindlæser aldrig siden', async () => {
  const sw = fakeContainer({ controller: null });
  const { env, clock, reloads } = setup({ build: OWN, sw, cacheNames: [] });
  watchUpdates(env);
  await settle();
  sw.switchTo(fakeWorker({ state: 'activated' }));
  await clock.advance(ACTIVATE_WAIT + RETRY_EVERY);
  assert.equal(reloads.length, 0);
});

test('svarer den ventende service worker ikke, tager den alligevel over, og cacherne afgør sagen', async () => {
  const sw = fakeContainer({ controller: fakeWorker({ state: 'activated' }) });
  const { env, clock, reloads } = setup({ build: OWN, sw, cacheNames: [cacheOf(NEW)] });
  watchUpdates(env);
  await settle();
  const next = fakeWorker({ answer: undefined });
  sw.install(next);
  await settle();
  assert.deepEqual(next.received, [ASK_BUILD]);
  await clock.advance(ASK_WAIT);
  assert.deepEqual(next.received, [ASK_BUILD, TAKE_OVER]);
  sw.switchTo(next);
  next.setState('activated');
  await settle();
  assert.equal(reloads.length, 1);
});

test('appen kigger efter en ny udgave, når den kommer frem (højst hver halve time) og når nettet kommer tilbage', async () => {
  const sw = fakeContainer({ controller: fakeWorker({ state: 'activated' }) });
  const { env, clock, doc, win } = setup({ build: OWN, sw });
  watchUpdates(env);
  await settle();
  doc.fire('visibilitychange');
  assert.equal(sw.registration.updates, 0, 'lige efter start har browseren selv kigget');
  await clock.advance(CHECK_PAUSE);
  doc.hidden = true;
  doc.fire('visibilitychange');
  assert.equal(sw.registration.updates, 0, 'ikke når appen gemmes væk');
  doc.hidden = false;
  doc.fire('visibilitychange');
  assert.equal(sw.registration.updates, 1);
  await clock.advance(60_000);
  doc.fire('visibilitychange');
  assert.equal(sw.registration.updates, 1, 'højst hver halve time');
  win.fire('online');
  assert.equal(sw.registration.updates, 2, 'nettet kom tilbage');
});

test('en side uden aftryk (kildetræet serveret råt) genindlæses aldrig af et skift', async () => {
  const sw = fakeContainer({ controller: fakeWorker({ state: 'activated' }) });
  const { env, clock, reloads } = setup({ build: '', sw, cacheNames: [] });
  watchUpdates(env);
  await settle();
  const next = fakeWorker({ answer: '' });
  sw.install(next);
  await settle();
  sw.switchTo(next);
  next.setState('activated');
  await clock.advance(RETRY_EVERY * 2);
  assert.equal(reloads.length, 0);
});
