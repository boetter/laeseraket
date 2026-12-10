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

// Så længe venter et scenarie på, at noget sker. Det er en øvre grænse og ikke en pause: et scenarie,
// der består, bliver ikke langsommere af den. Uden grafikkort (som på CI) bruger især WebKit mange
// sekunder på 3D-scenens første billeder, og imens svarer siden trægt.
const PATIENCE = 30_000;
// Der spørges med faste mellemrum og ikke i takt med sidens billeder: mens scenen oversætter sine
// shaders, kan der gå mange sekunder mellem to billeder, selv om tallene for længst står i siden.
const POLLING = 100;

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

// Browserens egne konsolbeskeder, når nettet eller serveren er væk. De lyder forskelligt i
// Chromium og WebKit, så scenarier, der selv slukker for nettet, tillader dem alle. Et kald, der
// rammer en forbindelse, serveren netop har lukket, hedder i Chromium ERR_CONNECTION_RESET,
// ERR_CONNECTION_CLOSED, ERR_CONNECTION_ABORTED eller ERR_SOCKET_NOT_CONNECTED — alt efter hvor
// langt lukningen er nået.
const NETWORK_DOWN = [
  /ERR_INTERNET_DISCONNECTED/, /ERR_CONNECTION_REFUSED/, /ERR_EMPTY_RESPONSE/, /ERR_FAILED/, /Failed to fetch/,
  /ERR_CONNECTION_RESET/, /ERR_CONNECTION_CLOSED/, /ERR_CONNECTION_ABORTED/, /ERR_SOCKET_NOT_CONNECTED/,
  /WebKit encountered an internal error/, /Could not connect to/, /Connection terminated unexpectedly/, /Connection reset/, /Load failed/
];

// Hvad siderne har set, siden løberen (run.cjs) sidst spurgte: fejl i konsollen, fejl i siden og
// kald, der ikke kom igennem. Løberen viser det, når et scenarie fejler — så en fejl, der kun kommer
// én gang ud af mange, forklarer sig selv.
const SEEN_LIMIT = 400;
const seen = [];
let pagesOpened = 0;
const note = line => {
  seen.push(line);
  if (seen.length > SEEN_LIMIT) seen.shift();
};
const takeSeen = () => {
  pagesOpened = 0;
  return seen.splice(0);
};
const pathOf = url => {
  try {
    const { pathname, search } = new URL(url);
    return pathname + search;
  } catch {
    return url;
  }
};

// Er siden færdig med at hente sine egne dele? Appen henter de tunge dele lidt efter, at siden er
// kommet op: 3D-scenen, netop når forsiden har fået sit første billede med tal — altså dér, hvor et
// scenarie har ventet på "synkroniseret" og nu genindlæser — og de øvrige visninger kort efter.
// Rammer en genindlæsning sådan en bølge af hentninger, går netværksprocessen i Playwrights WebKit
// (WPE på Linux) af og til ned, og med den forsvinder testkontekstens localStorage: siden kommer op
// uden sine filer, eller slet ikke ("WebKit encountered an internal error"). Målt på S6 med en ny
// browser hver gang: 8 af 50 runder fejlede; ingen af 100, når genindlæsningen venter her.
// Målet er appens eget (isSafe i src/ui/update.js): de øvrige visninger er hentet (data-warm), og
// 3D-scenens filer er ikke på vej (data-fetching) — heller ikke lige om lidt: så længe rejsen viser
// "Raketten gør klar" uden at have sat scenens lag ind, er filerne ikke hentet endnu. En side, der
// ikke er appen, eller hvor appen aldrig kom i gang, har intet at vente på.
const SETTLE_LIMIT = 20_000;
function isSettled() {
  const root = document.documentElement;
  if (!root.hasAttribute('data-started')) return true;
  const journey = document.querySelector('#journey');
  const sceneOnItsWay = Boolean(journey && journey.querySelector('.journey-loading') && !journey.querySelector('.journey-layer'));
  return root.hasAttribute('data-warm') && !document.querySelector('[data-fetching]') && !sceneOnItsWay;
}

async function settle(page, name) {
  try {
    await page.waitForFunction(isSettled, null, { timeout: SETTLE_LIMIT, polling: POLLING });
  } catch (error) {
    // En side, der er lukket, på vej et andet sted hen eller aldrig bliver færdig, holder ikke
    // scenariet tilbage; det står blot blandt det, siden har set.
    if (/Timeout/i.test(String(error?.message))) note(`${name}: siden blev ikke færdig med at hente sine dele inden for ${SETTLE_LIMIT / 1000} s`);
  }
}

// Hver side i et scenarie: det, den ser, skrives ned, og den genindlæses og sendes først videre,
// når den er faldet til ro.
function tend(page) {
  pagesOpened += 1;
  const name = `side ${pagesOpened}`;
  page.on('console', message => {
    if (message.type() === 'error') note(`${name}: konsol: ${message.text()}`);
  });
  page.on('pageerror', error => note(`${name}: fejl i siden: ${error.message}`));
  page.on('requestfailed', request => note(`${name}: ${request.method()} ${pathOf(request.url())} kom ikke igennem: ${request.failure()?.errorText || 'ukendt årsag'}`));
  const { reload, goto } = page;
  page.reload = async (...args) => {
    await settle(page, name);
    return reload.apply(page, args);
  };
  page.goto = async (...args) => {
    await settle(page, name);
    return goto.apply(page, args);
  };
}

/**
 * Ny browser-kontekst, hvor hver konsolfejl og pageerror registreres.
 * allow: regulære udtryk for fejl, som scenariet selv fremprovokerer (fx en 422 eller offline).
 * serviceWorkers: 'allow' i de scenarier, der handler om offline-cachen; ellers er den slået fra,
 * så hvert scenarie altid får filerne direkte fra sin egen server.
 */
async function openPage(browser, { allow = [], viewport = { width: 1280, height: 900 }, reducedMotion = 'reduce', serviceWorkers = 'block' } = {}) {
  const context = await browser.newContext({ serviceWorkers, locale: 'da-DK', viewport, reducedMotion });
  // Også de faner, et scenarie selv åbner i samme kontekst.
  context.on('page', tend);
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

// Venter på, at en betingelse i siden bliver sand: waitFor(page, () => location.hash === '#home').
const waitFor = (page, check, arg, timeout = PATIENCE) => page.waitForFunction(check, arg, { timeout, polling: POLLING });

async function waitForText(page, selector, expected, timeout = PATIENCE) {
  try {
    await waitFor(page, ([sel, text]) => document.querySelector(sel)?.textContent.includes(text), [selector, expected], timeout);
  } catch {
    const actual = await page.evaluate(sel => document.querySelector(sel)?.textContent ?? '(findes ikke)', selector);
    throw new Error(`${selector} viste aldrig "${expected}" — den viser "${actual}"`);
  }
}

// Forsidens store tæller. Tallet står i data-value, så snart ændringen er gemt — også mens cifrene ruller.
const waitForTotal = (page, pages, timeout = PATIENCE) => waitFor(
  page,
  value => document.querySelector('#hero-total')?.dataset.value === value,
  String(pages),
  timeout
).catch(async () => {
  const shown = await page.getAttribute('#hero-total', 'data-value').catch(() => '(findes ikke)');
  throw new Error(`tælleren nåede aldrig ${fmt(pages)} — den viser ${shown}`);
});

async function waitForSynced(page, timeout = PATIENCE) {
  try {
    await waitFor(page, () => document.querySelector('#sync')?.classList.contains('ok'), null, timeout);
  } catch {
    throw new Error(`appen blev aldrig synkroniseret — statuslinjen siger "${await page.textContent('#sync')}"`);
  }
}

async function waitUntil(check, message, timeout = PATIENCE) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`Timeout: ${message}`);
}

// "Ny bog læst?" på forsiden.
async function addBook(page, { reader, title, pages }) {
  await page.click(`.add [data-value="${reader}"]`);
  await page.fill('#add-form [name="title"]', title);
  await page.fill('#add-form [name="pages"]', String(pages));
  await page.click('.add__submit');
}

// Familiens fire kort på forsiden som tal: [{ reader, pages, books }].
async function personCards(page) {
  return page.$$eval('.person[data-reader]', cards => cards.map(card => ({
    reader: card.dataset.reader,
    pages: Number(card.querySelector('.person__pages').firstChild.textContent.replace(/\D/g, '')),
    books: Number.parseInt(card.querySelector('.person__count').textContent, 10)
  })));
}

// Den frosne gamle klient (fixtures/v2-app) har sin egen brugerflade. Den bruges i de scenarier,
// der viser, at gamle enheder stadig virker, og at en opgradering ikke mister noget.
const legacy = {
  waitForTotal: (page, pages) => waitFor(
    page,
    text => document.querySelector('#hero-total')?.textContent === text,
    fmt(pages)
  ).catch(async () => {
    throw new Error(`den gamle tæller nåede aldrig ${fmt(pages)} — den viser ${await page.textContent('#hero-total')}`);
  }),
  async addBook(page, { reader, title, pages }) {
    await page.click(`.readers button.reader[data-reader="${reader}"]`);
    await page.fill('#add-title', title);
    await page.fill('#add-pages', String(pages));
    await page.click('#add-form button.submit');
  }
};

module.exports = {
  KEYS,
  NETWORK_DOWN,
  ROOT,
  STORE_NAME,
  addBook,
  apiPost,
  devPost,
  fmt,
  importEsm,
  legacy,
  openPage,
  personCards,
  primeStorage,
  readStorage,
  serverOperations,
  startServer,
  takeSeen,
  waitFor,
  waitForSynced,
  waitForText,
  waitForTotal,
  waitUntil
};
