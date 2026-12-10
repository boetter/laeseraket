// Fælles for scenarierne om nye udgaver (08, 09 og 16-19): hvilken udgave en side kører, om service
// workeren har den i sin cache, og hvor mange gange en fane er blevet indlæst. Dev-serveren lægger
// en "ny udgave" op med /__dev/release (nyt aftryk i /sw.js og på forsiden, samme kildetræ).
const assert = require('node:assert/strict');
const { waitUntil, readStorage, KEYS } = require('./helpers.cjs');

// Tæller hver indlæsning af en fane (sessionStorage overlever en genindlæsning, ikke en ny fane):
// så kan et scenarie se, at en side IKKE blev genindlæst, uden at gætte på timing.
async function countLoads(context) {
  await context.addInitScript(() => {
    sessionStorage.setItem('__loads', String(Number(sessionStorage.getItem('__loads') || 0) + 1));
  });
}

// Siden kan være midt i en genindlæsning: så er svaret null, og der spørges igen.
const ask = (page, fn, arg) => page.evaluate(fn, arg).catch(() => null);

const loads = page => ask(page, () => Number(sessionStorage.getItem('__loads') || 0));

// Sidens udgave, om appen er startet (src/boot.js' signal), og om siden er færdig med at hente sine
// egne dele: de øvrige visninger (data-warm fra main.js) og 3D-scenen (data-fetching fra rumrejsen).
const pageInfo = page => ask(page, () => ({
  build: document.documentElement.dataset.build || '',
  started: document.documentElement.hasAttribute('data-started'),
  update: document.documentElement.dataset.update || '',
  warm: document.documentElement.hasAttribute('data-warm') && !document.querySelector('[data-fetching]')
}));

// Venter, til siden er færdig med at hente sine egne dele. En side, der henter en fil, netop som en
// ny udgave tager over i en anden fane, kan få Chromium til at lade den nye udgave vente i op til
// fem minutter (se isSafe i src/ui/update.js). Siden selv beder aldrig om skiftet, før den er
// færdig; scenarier med flere faner venter her, før de lægger en ny udgave op.
async function waitForWarm(page, message = 'siden blev aldrig færdig med at hente sine egne dele') {
  let last = null;
  await waitUntil(async () => {
    last = await pageInfo(page);
    return Boolean(last?.started && last.warm);
  }, message, 45_000).catch(error => {
    throw new Error(`${error.message} ${JSON.stringify(last)}`);
  });
}

// Service workerens tilstand set fra siden.
const workerInfo = page => ask(page, async () => {
  const registration = await navigator.serviceWorker.getRegistration();
  return {
    controlled: Boolean(navigator.serviceWorker.controller),
    waiting: Boolean(registration?.waiting),
    installing: Boolean(registration?.installing),
    caches: await caches.keys()
  };
});

// Venter, til siden kører udgaven build, er startet og færdig med at hente sine egne dele, styres
// af en service worker med netop den udgave i cachen (og ingen anden), og intet skift venter.
// Svarer med udgaven.
async function waitForInstalled(page, build = null, message = 'service workeren fik aldrig udgaven i cachen') {
  let last = null;
  await waitUntil(async () => {
    const info = await pageInfo(page);
    const worker = await workerInfo(page);
    last = { ...info, ...worker };
    if (!info || !worker || !info.started || !info.warm || !info.build || info.update) return false;
    if (build && info.build !== build) return false;
    return worker.controlled && !worker.waiting && !worker.installing
      && worker.caches.length === 1 && worker.caches[0].endsWith(`-${info.build}`);
  }, `${message}: ${JSON.stringify(last)}`, 45_000).catch(error => {
    throw new Error(`${error.message} ${JSON.stringify(last)}`);
  });
  return last.build;
}

// Siden holder igen: en ny udgave venter på et sikkert øjeblik, og der er set efter mindst to gange.
const waitForHeld = (helpers, page) => helpers.waitFor(page, () => document.documentElement.dataset.update === 'held'
  && Number(document.documentElement.dataset.updateHeld) >= 2);

// Lader appen kigge efter en ny udgave, som den gør, når nettet kommer tilbage.
const checkForUpdate = page => page.evaluate(() => dispatchEvent(new Event('online')));

// Familiens bøger, som de ligger på enheden.
const storedBooks = async page => JSON.parse(await readStorage(page, KEYS.state)).books;

// En ny udgave på serveren. broken: filer, der kaster, så snart de køres.
async function release(helpers, server, broken) {
  const result = await helpers.devPost(server, 'release', broken ? { broken } : {});
  assert.match(result.build, /^[0-9a-f]{10}$/);
  return result.build;
}

module.exports = { checkForUpdate, countLoads, loads, pageInfo, release, storedBooks, waitForHeld, waitForInstalled, waitForWarm, workerInfo };
