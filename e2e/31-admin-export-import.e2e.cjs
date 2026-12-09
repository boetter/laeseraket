// S31: En kopi hentet med den rigtige knap kan læses ind på en helt ny enhed mod en tom server —
// én gang. Anden gang er der intet nyt, en gammel fil virker, og en ødelagt fil ændrer intet.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { tools } = require('./30-stats-numbers.e2e.cjs');

const upserts = operations => operations.filter(op => op.type === 'upsert');

async function choose(page, file) {
  await page.setInputFiles('input[type=file][name="import"]', file);
}

async function previewLines(page) {
  await page.waitForSelector('dialog.admin-import-sheet[open]');
  return page.$$eval('dialog.admin-import-sheet .admin-import__lines li', items => items.map(item => item.textContent));
}

async function syncNow(page, helpers) {
  await page.click('#admin [data-action="sync-now"]');
  await helpers.waitForText(page, '#notice', 'Alt er synkroniseret');
}

module.exports = {
  name: 'S31 admin-export-import',
  async run({ browser, port, helpers, cleanup }) {
    const { KEYS } = helpers;
    const { createBook } = await helpers.importEsm('src/state.js');
    const { demoOperations } = await helpers.importEsm('dev/demo.mjs');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laeseraket-s31-'));
    cleanup({ close: () => fs.rmSync(dir, { recursive: true, force: true }) });

    /* ---------- 1. hent kopien med knappen ---------- */
    const source = cleanup(await helpers.startServer(port, { seed: true }));
    await helpers.devPost(source, 'seed', demoOperations);
    const a = await tools.open(browser);
    cleanup(a.context);
    await a.page.goto(`${source.url}/next.html#admin`);
    await helpers.waitForSynced(a.page);
    const [download] = await Promise.all([a.page.waitForEvent('download'), a.page.click('#admin [data-action="export-json"]')]);
    assert.match(download.suggestedFilename(), /^laeseraket-backup-\d{4}-\d\d-\d\d\.json$/);
    const file = path.join(dir, 'kopi.json');
    await download.saveAs(file);
    const exported = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(exported.books.filter(book => !book.deletedAt).length, 28);
    assert.equal(tools.visiblePages(exported), 9673);
    a.assertNoErrors();

    /* ---------- 2. ny enhed, tom server: læs kopien ind ---------- */
    const target = cleanup(await helpers.startServer(port + 1, { seed: false }));
    const b = await tools.open(browser);
    cleanup(b.context);
    await b.page.goto(`${target.url}/next.html#admin`);
    await helpers.waitForSynced(b.page);
    assert.equal(helpers.serverOperations(target).length, 0, 'serveren starter tom');
    await choose(b.page, file);
    const lines = await previewLines(b.page);
    assert.match(lines[0], new RegExp(`^Filen indeholder ${exported.books.length} bøger\\. ${exported.books.length} af dem er nye`));
    assert.ok(lines.includes(`Hyldebøger: ${exported.shelf.length}, heraf ${exported.shelf.length} nye.`), lines.join(' | '));
    assert.ok(lines.includes('Figurer: 3 nye.'), lines.join(' | '));
    // Intet er ændret, før man trykker "Læs ind".
    assert.equal(JSON.parse(await helpers.readStorage(b.page, KEYS.state)).books.length, 0);
    await b.page.click('dialog.admin-import-sheet [data-action="import-confirm"]');
    await helpers.waitForText(b.page, '#notice', 'poster er læst ind');
    const imported = JSON.parse(await helpers.readStorage(b.page, KEYS.state));
    assert.equal(tools.visiblePages(imported), 9673);
    assert.equal(imported.books.length, exported.books.length);
    await helpers.waitUntil(() => upserts(helpers.serverOperations(target)).length === exported.books.length, 'bøgerne nåede ikke serveren');
    const serverIds = new Set(helpers.serverOperations(target).filter(op => op.book).map(op => op.book.id));
    for (const book of exported.books) assert.ok(serverIds.has(book.id), `serveren mangler ${book.title}`);
    await b.page.click('.tab[data-view="stats"]');
    await b.page.waitForFunction(() => document.querySelector('.stats-tile[data-key="pages"]')?.textContent.includes('9.673'));
    await b.page.click('.tab[data-view="admin"]');

    /* ---------- 3. samme fil igen: intet nyt ---------- */
    await syncNow(b.page, helpers);
    const countBefore = helpers.serverOperations(target).length;
    await choose(b.page, file);
    const again = await previewLines(b.page);
    assert.equal(again.at(-1), 'Alt i filen findes allerede her. Der er intet at læse ind.');
    assert.equal(await b.page.locator('dialog.admin-import-sheet [data-action="import-confirm"]').count(), 0, 'ingen "Læs ind"-knap');
    await b.page.keyboard.press('Escape');
    await syncNow(b.page, helpers);
    assert.equal(helpers.serverOperations(target).length, countBefore, 'serveren fik intet nyt');

    /* ---------- 4. en gammel fil uden hylde og figurer ---------- */
    const stamp = new Date().toISOString();
    const old = createBook({ title: 'Den gamle fil', author: '', pages: 77, reader: 'marie', emoji: '🤩', comment: '', date: '2026-09-01' }, stamp, '31000000-0000-4000-8000-000000000001');
    const oldFile = path.join(dir, 'gammel.json');
    fs.writeFileSync(oldFile, JSON.stringify({ books: [...exported.books, old], prize: '', prizeUpdatedAt: '' }));
    await choose(b.page, oldFile);
    const oldLines = await previewLines(b.page);
    assert.match(oldLines[0], /1 af dem er nye/);
    await b.page.click('dialog.admin-import-sheet [data-action="import-confirm"]');
    await helpers.waitForText(b.page, '#notice', '1 post er læst ind');
    assert.equal(tools.visiblePages(JSON.parse(await helpers.readStorage(b.page, KEYS.state))), 9673 + 77);
    await helpers.waitUntil(() => helpers.serverOperations(target).some(op => op.book?.id === old.id), 'den gamle fils bog nåede ikke serveren');

    /* ---------- 5. en ødelagt fil ---------- */
    await syncNow(b.page, helpers);
    const garbage = path.join(dir, 'skrald.json');
    fs.writeFileSync(garbage, '{ det her er ikke json');
    const stateBefore = await helpers.readStorage(b.page, KEYS.state);
    const opsBefore = helpers.serverOperations(target).length;
    await choose(b.page, garbage);
    await helpers.waitForText(b.page, '#notice', 'Filen kunne ikke læses. Er det en kopi fra Læseraketten?');
    assert.equal(await b.page.locator('dialog.admin-import-sheet').count(), 0, 'intet ark for en ødelagt fil');
    assert.equal(await helpers.readStorage(b.page, KEYS.state), stateBefore, 'lageret er uændret');
    assert.equal(await helpers.readStorage(b.page, KEYS.outbox), '[]', 'intet venter på at blive sendt');
    assert.equal(helpers.serverOperations(target).length, opsBefore, 'serveren er uændret');
    b.assertNoErrors();
  }
};
