// S30: Statistikkens nøgletal og månedssøjler er præcis det, derive.js regner ud — også efter en ny bog.
// Filen deler også et par små hjælpere med de andre 3x-scenarier (module.exports.tools).
const assert = require('node:assert/strict');

// Den manglende journey.css (bygges af en anden del) er den eneste fejl, vi tåler — kendt på sin adresse.
const KNOWN = [/\/css\/journey\.css/];

async function open(browser, { viewport = { width: 1280, height: 900 }, hasTouch = false } = {}) {
  const context = await browser.newContext({ serviceWorkers: 'block', locale: 'da-DK', timezoneId: 'Europe/Copenhagen', viewport, hasTouch, reducedMotion: 'reduce', acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = `${message.text()} @ ${message.location().url}`;
    if (!KNOWN.some(pattern => pattern.test(text))) errors.push(`console: ${text}`);
  });
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  return { context, page, assertNoErrors: () => assert.deepEqual(errors, [], `uventede fejl i browseren:\n${errors.join('\n')}`) };
}

const localDay = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Copenhagen' });

async function storedState(page, helpers) {
  return JSON.parse(await helpers.readStorage(page, helpers.KEYS.state));
}

const visiblePages = state => state.books.filter(book => !book.deletedAt).reduce((sum, book) => sum + book.pages, 0);

async function tileValues(page) {
  // Alle tekststykker i klodsen med mellemrum imellem — uden den lille overskrift.
  return page.$$eval('.stats-tile[data-key]', tiles => Object.fromEntries(tiles.map(tile => {
    const walker = document.createTreeWalker(tile, NodeFilter.SHOW_TEXT);
    const parts = [];
    while (walker.nextNode()) if (!walker.currentNode.parentElement.closest('.eyebrow, .sr-only')) parts.push(walker.currentNode.textContent.trim());
    return [tile.dataset.key, parts.filter(Boolean).join(' ')];
  })));
}

async function monthTotals(page) {
  return page.$$eval('.stats-month[data-month]', months => months.map(month => [month.dataset.month, month.querySelector('.stats-month__full').textContent]));
}

async function expectNumbers(page, helpers, derive) {
  const state = await storedState(page, helpers);
  const family = derive.familyStats(state);
  const tiles = await tileValues(page);
  assert.equal(tiles.books, helpers.fmt(family.bookCount));
  assert.equal(tiles.pages, helpers.fmt(family.total));
  assert.equal(tiles.average, `${helpers.fmt(family.average)} sider`);
  assert.ok(tiles.biggest.includes(family.biggest.title) && tiles.biggest.endsWith(`${helpers.fmt(family.biggest.pages)} sider`), tiles.biggest);
  assert.ok(tiles.top.includes(family.topReader.reader.name) && tiles.top.endsWith(`${helpers.fmt(family.topReader.pages)} sider`), tiles.top);
  const now = localDay().slice(0, 7);
  const expected = derive.monthlyPages(state).map(month => [month.key, month.key <= now ? helpers.fmt(month.pages) : '']);
  assert.deepEqual(await monthTotals(page), expected);
  return family;
}

module.exports = {
  name: 'S30 stats-numbers',
  tools: { open, storedState, visiblePages, tileValues, monthTotals, localDay, KNOWN },
  async run({ browser, port, helpers, cleanup }) {
    const derive = await helpers.importEsm('src/derive.js');
    const { createBook } = await helpers.importEsm('src/state.js');
    const { demoOperations } = await helpers.importEsm('dev/demo.mjs');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    await helpers.devPost(server, 'seed', demoOperations);

    const { context, page, assertNoErrors } = await open(browser);
    cleanup(context);
    await page.goto(`${server.url}/next.html#stats`);
    await helpers.waitForSynced(page);
    await page.waitForSelector('.stats-month[data-month="2026-08"]');
    const before = await expectNumbers(page, helpers, derive);
    assert.equal(before.bookCount, 28);
    assert.equal(before.total, 9673);
    assert.equal(await page.locator('.stats-race [data-reader]').count(), 4);
    assert.equal(await page.getAttribute('.stats-race [data-reader]:first-child', 'data-reader'), 'hugo');

    // En anden enhed sender en bog direkte til serveren; efter genindlæsning er alt talt med.
    const stamp = new Date().toISOString();
    const book = createBook({ title: 'Mio, min Mio', author: 'Astrid Lindgren', pages: 900, reader: 'alfred', emoji: '😍', comment: '', date: localDay() }, stamp, '30000000-0000-4000-8000-000000000001');
    await helpers.apiPost(server, { operationId: '30000000-0000-4000-8000-0000000000a1', type: 'upsert', createdAt: stamp, book });
    await page.reload();
    await helpers.waitForSynced(page);
    await page.waitForFunction(() => document.querySelector('.stats-tile[data-key="books"]')?.textContent.includes('29'));
    const after = await expectNumbers(page, helpers, derive);
    assert.equal(after.bookCount, 29);
    assert.equal(after.total, 9673 + 900);
    assert.equal(after.biggest.title, 'Mio, min Mio', 'den nye bog er den tykkeste');
    const stored = await storedState(page, helpers);
    assert.ok(stored.books.some(entry => entry.id === book.id), 'bogen ligger i enhedens lager');
    assert.ok(helpers.serverOperations(server).some(op => op.book?.id === book.id), 'bogen ligger på serveren');
    assertNoErrors();
  }
};
