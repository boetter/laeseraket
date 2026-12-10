// Fælles for scenarierne om nye udgaver (08, 09, 16-19, 67 og 74-79): hvilken udgave en side kører,
// om service workeren har den i sin cache, og hvor mange gange en fane er blevet indlæst. Dev-serveren
// lægger en "ny udgave" op med /__dev/release (nyt aftryk i /sw.js og på forsiden, samme kildetræ).
// Startes serveren med marked: true, bærer hvert modul sin udgave (se MARK i scripts/dev-server.mjs),
// og assertOwnModules kan se, om en side kører moduler fra to udgaver.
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

// Alt, der skal til for at forstå en opdatering, der gik i stå, ud fra en CI-log alene: sidens
// udgave og tilstand, service workerne i registreringen, og hver cache med antal filer.
const diagnose = page => ask(page, async () => {
  const html = document.documentElement;
  const registration = await navigator.serviceWorker?.getRegistration();
  const sizes = {};
  for (const name of await caches.keys()) sizes[name] = (await (await caches.open(name)).keys()).length;
  return {
    build: html.dataset.build || '',
    started: html.hasAttribute('data-started'),
    warm: html.hasAttribute('data-warm'),
    fetching: Boolean(document.querySelector('[data-fetching]')),
    update: html.dataset.update || '',
    held: html.dataset.updateHeld || '',
    controller: navigator.serviceWorker?.controller?.state ?? null,
    installing: registration?.installing?.state ?? null,
    waiting: registration?.waiting?.state ?? null,
    active: registration?.active?.state ?? null,
    caches: sizes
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
  }, message, 45_000).catch(async error => {
    const state = await diagnose(page);
    throw new Error(`${error.message} (ventede på ${build || 'en hvilken som helst udgave'}) ${JSON.stringify(state)}`);
  });
  return last.build;
}

// Hvert modul, siden har kørt, er fra sidens egen udgave (kræver en server startet med marked: true).
// Svarer med antallet af moduler.
async function assertOwnModules(page, label = 'siden') {
  const { build, marks } = await page.evaluate(name => ({
    build: document.documentElement.dataset.build || '',
    marks: { ...(globalThis[name] || {}) }
  }), '__laeseraketBuilds');
  assert.match(build, /^[0-9a-f]{10}$/, `${label}: siden har en udgave`);
  assert.ok(marks['/src/ui/main.js'], `${label}: modulerne bærer ingen udgave — er serveren startet med marked: true?`);
  const foreign = Object.entries(marks).filter(([, from]) => from !== build);
  assert.deepEqual(foreign, [], `${label} kører udgave ${build}, men disse moduler er fra en anden: ${JSON.stringify(foreign)}`);
  return Object.keys(marks).length;
}

// Venter, til serveren holder netop disse filer tilbage (/__dev/fail med status 'hold').
async function waitForHeldFiles(server, paths, message = 'filerne blev aldrig bedt om') {
  let last = [];
  await waitUntil(async () => {
    last = (await (await fetch(`${server.url}/__dev/held`)).json()).held;
    return paths.every(file => last.includes(file));
  }, message).catch(error => {
    throw new Error(`${error.message}: serveren holder ${JSON.stringify(last)} tilbage, ventede på ${JSON.stringify(paths)}`);
  });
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

module.exports = {
  assertOwnModules, checkForUpdate, countLoads, diagnose, loads, pageInfo, release, storedBooks,
  waitForHeld, waitForHeldFiles, waitForInstalled, waitForWarm, workerInfo
};
