// Fælles hjælpere til e2e-scenarierne. CommonJS, fordi Playwright her kun kan hentes med require().
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const KEYS = {
  state: 'familielaeseraket-v2',
  outbox: 'familielaeseraket-outbox-v2',
  rejected: 'familielaeseraket-rejected-v2',
  backup: 'familielaeseraket-v2-backup-foer-boghylde'
};
const STORE_NAME = 'familie-laeseraket-v2';
const fmt = number => Math.round(number).toLocaleString('da-DK');

const importEsm = relative => import(pathToFileURL(path.join(ROOT, relative)).href);

async function startServer(port, options = {}) {
  const { startDevServer } = await importEsm('scripts/dev-server.mjs');
  return startDevServer({ port, ...options });
}

async function devPost(server, action, body) {
  const response = await fetch(`${server.url}/__dev/${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {})
  });
  assert.ok(response.ok, `/__dev/${action} svarede ${response.status}`);
  return response.json();
}

async function apiPost(server, operation) {
  const response = await fetch(`${server.url}/api/operations`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(operation)
  });
  assert.equal(response.status, 201, `operationen blev afvist: ${await response.text()}`);
}

// Alle operationer i serverens lager (uden de daterede snapshot-kopier).
function serverOperations(server) {
  const entries = server.blobs.dump()[STORE_NAME] || {};
  return Object.entries(entries)
    .filter(([key]) => key.startsWith('operations/'))
    .map(([, value]) => value);
}

/**
 * Ny browser-kontekst, hvor hver konsolfejl og pageerror registreres.
 * allow: regulære udtryk for fejl, som scenariet selv fremprovokerer (fx en 422 eller offline).
 */
async function openPage(browser, { allow = [], viewport = { width: 1280, height: 900 }, reducedMotion = 'reduce' } = {}) {
  const context = await browser.newContext({ serviceWorkers: 'block', locale: 'da-DK', viewport, reducedMotion });
  const page = await context.newPage();
  const errors = [];
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (allow.some(pattern => pattern.test(text))) return;
    errors.push(`console: ${text}`);
  });
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  const assertNoErrors = () => assert.deepEqual(errors, [], `uventede fejl i browseren:\n${errors.join('\n')}`);
  return { context, page, errors, assertNoErrors };
}

// Lægger værdier i localStorage før appen starter: et statisk billede på samme origin kører ingen app-kode.
async function primeStorage(page, url, entries) {
  await page.goto(`${url}/icons/icon.svg`);
  await page.evaluate(values => {
    localStorage.clear();
    for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
  }, entries);
}

const readStorage = (page, key) => page.evaluate(name => localStorage.getItem(name), key);

async function waitForText(page, selector, expected, timeout = 10_000) {
  try {
    await page.waitForFunction(
      ([sel, text]) => document.querySelector(sel)?.textContent.includes(text),
      [selector, expected],
      { timeout }
    );
  } catch {
    const actual = await page.evaluate(sel => document.querySelector(sel)?.textContent ?? '(findes ikke)', selector);
    throw new Error(`${selector} viste aldrig "${expected}" — den viser "${actual}"`);
  }
}

const waitForTotal = (page, pages) => page.waitForFunction(
  text => document.querySelector('#hero-total')?.textContent === text,
  fmt(pages),
  { timeout: 10_000 }
).catch(async () => {
  throw new Error(`tælleren nåede aldrig ${fmt(pages)} — den viser ${await page.textContent('#hero-total')}`);
});

async function waitForSynced(page, timeout = 10_000) {
  try {
    await page.waitForFunction(() => document.querySelector('#sync')?.classList.contains('ok'), null, { timeout });
  } catch {
    throw new Error(`appen blev aldrig synkroniseret — statuslinjen siger "${await page.textContent('#sync')}"`);
  }
}

async function waitUntil(check, message, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`Timeout: ${message}`);
}

async function addBook(page, { reader, title, pages }) {
  await page.click(`.readers button.reader[data-reader="${reader}"]`);
  await page.fill('#add-title', title);
  await page.fill('#add-pages', String(pages));
  await page.click('#add-form button.submit');
}

async function personCards(page) {
  return page.$$eval('.card.person', cards => cards.map(card => ({
    name: card.querySelector('.name').textContent,
    pages: card.querySelector('.pages').textContent,
    meta: card.querySelector('.meta').textContent
  })));
}

module.exports = {
  KEYS,
  ROOT,
  STORE_NAME,
  addBook,
  apiPost,
  devPost,
  fmt,
  importEsm,
  openPage,
  personCards,
  primeStorage,
  readStorage,
  serverOperations,
  startServer,
  waitForSynced,
  waitForText,
  waitForTotal,
  waitUntil
};
