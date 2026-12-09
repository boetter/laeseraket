// S11: Kopien, enheden gemte lige før opdateringen ("Hent sikkerhedskopien"), kan læses ind igen
// med "Læs en kopi ind" — familiens bøger plus det, der dengang ventede i udbakken. Først vises
// forhåndsarket, så flettes der efter id, og anden gang er der intet nyt.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { tools } = require('./30-stats-numbers.e2e.cjs');

async function previewLines(page) {
  await page.waitForSelector('dialog.admin-import-sheet[open]');
  return page.$$eval('dialog.admin-import-sheet .admin-import__lines li', items => items.map(item => item.textContent));
}

module.exports = {
  name: 'S11 backup-before-update',
  async run({ browser, port, helpers, cleanup }) {
    const { KEYS } = helpers;
    const { familyState, expected } = await helpers.importEsm('fixtures/family.js');
    const { createBook } = await helpers.importEsm('src/state.js');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laeseraket-s11-'));
    cleanup({ close: () => fs.rmSync(dir, { recursive: true, force: true }) });

    /* ---------- 1. en opgraderet enhed: den gamle apps data og en bog, der ventede ---------- */
    const stamp = '2026-12-05T10:00:00.000Z';
    const waiting = createBook({ title: 'Ventede i udbakken', author: '', pages: 44, reader: 'alfred', emoji: '😂', comment: '', date: '2026-12-05' }, stamp, '11000000-0000-4000-8000-000000000001');
    const outbox = [{ operationId: '11000000-0000-4000-8000-0000000000a1', type: 'upsert', createdAt: stamp, book: waiting }];
    const source = cleanup(await helpers.startServer(port, { seed: true }));
    const a = await tools.open(browser);
    cleanup(a.context);
    await helpers.primeStorage(a.page, source.url, { [KEYS.state]: JSON.stringify(familyState), [KEYS.outbox]: JSON.stringify(outbox) });
    await a.page.goto(`${source.url}/#admin`);
    await helpers.waitForSynced(a.page);
    // En opgraderet enhed bliver først budt velkommen til den nye udgave.
    const welcome = a.page.locator('dialog.sheet--welcome');
    await welcome.waitFor();
    await a.page.keyboard.press('Escape');
    await welcome.waitFor({ state: 'detached' });
    const button = a.page.locator('#admin [data-action="backup-download"]');
    await button.waitFor();
    const [download] = await Promise.all([a.page.waitForEvent('download'), button.click()]);
    assert.equal(download.suggestedFilename(), 'laeseraket-foer-opdatering.json');
    const file = path.join(dir, 'foer-opdatering.json');
    await download.saveAs(file);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(Object.keys(saved), ['savedAt', 'state', 'outbox']);
    assert.equal(typeof saved.state, 'string');
    a.assertNoErrors();

    /* ---------- 2. en ny enhed mod en tom server læser kopien ind ---------- */
    const target = cleanup(await helpers.startServer(port + 1, { seed: false }));
    const b = await tools.open(browser);
    cleanup(b.context);
    await b.page.goto(`${target.url}/#admin`);
    await helpers.waitForSynced(b.page);
    await b.page.setInputFiles('input[type=file][name="import"]', file);
    const lines = await previewLines(b.page);
    const total = familyState.books.length + 1;
    assert.match(lines[0], new RegExp(`^Filen indeholder ${total} bøger\\. ${total} af dem er nye`), lines.join(' | '));
    // Intet er ændret, før man trykker "Læs ind".
    assert.equal(JSON.parse(await helpers.readStorage(b.page, KEYS.state)).books.length, 0);
    await b.page.click('dialog.admin-import-sheet [data-action="import-confirm"]');
    await helpers.waitForText(b.page, '#notice', 'poster er læst ind');
    const imported = await tools.storedState(b.page, helpers);
    assert.equal(tools.visiblePages(imported), expected.total + 44);
    assert.ok(imported.books.some(entry => entry.id === waiting.id), 'bogen fra udbakken kom med');
    await helpers.waitUntil(() => helpers.serverOperations(target).filter(op => op.book).length === total, 'bøgerne nåede ikke serveren');

    /* ---------- 3. samme kopi igen: intet nyt ---------- */
    await b.page.setInputFiles('input[type=file][name="import"]', file);
    const again = await previewLines(b.page);
    assert.equal(again.at(-1), 'Alt i filen findes allerede her. Der er intet at læse ind.');
    b.assertNoErrors();
  }
};
