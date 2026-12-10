// S59: Far retter sidetallet på en bog, mens mor sletter den samme bog på sin telefon. Da far trykker
// "Gem bog", er bogen allerede i papirkurven: intet gemmes, og arket siger, hvor bogen er blevet af —
// ikke "Bogen er opdateret.".
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

const visibleTotal = state => state.books.filter(book => !book.deletedAt).reduce((sum, book) => sum + book.pages, 0);

module.exports = {
  name: 'S59 edit-deleted-elsewhere',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const { demoOperations } = await helpers.importEsm('dev/demo.mjs');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    await helpers.devPost(server, 'seed', demoOperations);

    const { context, page, assertNoErrors } = await helpers.openPage(browser);
    cleanup(context);
    await page.goto(`${server.url}/?journey=2d`);
    await helpers.waitForSynced(page);
    await helpers.waitForTotal(page, expected.total);

    // Far åbner "Redigér" på den nyeste bog i logbogen og retter sidetallet.
    await page.locator('#book-log .entry').first().click();
    const title = await page.locator('dialog.sheet[open] h2').textContent();
    await page.locator('dialog.sheet[open]').getByRole('button', { name: 'Redigér' }).click();
    const pages = page.locator('dialog.sheet[open] [name="pages"]');
    await pages.waitFor();
    const before = JSON.parse(await helpers.readStorage(page, helpers.KEYS.state)).books.find(book => book.title === title && !book.deletedAt);
    await pages.fill(String(before.pages + 1));

    // Imens sletter mor bogen på sin telefon, og fars enhed henter ændringen.
    const at = new Date().toISOString();
    const deleted = { ...before, deletedAt: at, updatedAt: at };
    await helpers.apiPost(server, { operationId: randomUUID(), type: 'upsert', createdAt: at, book: deleted });
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await helpers.waitForTotal(page, expected.total - before.pages);
    const outboxBefore = await helpers.readStorage(page, helpers.KEYS.outbox);

    await page.locator('dialog.sheet[open]').getByRole('button', { name: 'Gem bog' }).click();
    await helpers.waitForText(page, 'dialog.sheet[open] .sheet__error', 'Bogen er slettet på en anden enhed. Den ligger i papirkurven under Data.');
    assert.doesNotMatch(await page.textContent('#notice'), /Bogen er opdateret/);
    const after = JSON.parse(await helpers.readStorage(page, helpers.KEYS.state));
    assert.deepEqual(after.books.find(book => book.id === before.id), deleted, 'intet er gemt oven i sletningen');
    assert.equal(visibleTotal(after), expected.total - before.pages);
    assert.equal(await helpers.readStorage(page, helpers.KEYS.outbox), outboxBefore, 'intet venter på at blive sendt');
    await page.keyboard.press('Escape');
    await page.locator('dialog.sheet[open]').waitFor({ state: 'detached' });
    assertNoErrors();
  }
};
