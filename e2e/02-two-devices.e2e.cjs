// S2: To enheder ser hinandens bøger og rettelser.
const assert = require('node:assert/strict');

module.exports = {
  name: 'S2 two-devices',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    const title = 'Brødrene Løvehjerte';

    const a = await helpers.openPage(browser);
    cleanup(a.context);
    await a.page.goto(`${server.url}/`);
    await helpers.waitForSynced(a.page);
    await helpers.addBook(a.page, { reader: 'hugo', title, pages: 250 });
    await helpers.waitForTotal(a.page, expected.total + 250);
    await helpers.waitUntil(() => helpers.serverOperations(server).some(op => op.book?.title === title), 'bogen nåede ikke serveren');
    await helpers.waitForSynced(a.page);

    const b = await helpers.openPage(browser);
    cleanup(b.context);
    await b.page.goto(`${server.url}/`);
    await helpers.waitForTotal(b.page, expected.total + 250);
    await helpers.waitForSynced(b.page);

    await b.page.locator('#book-log .entry', { hasText: title }).click();
    await b.page.locator('dialog.sheet').getByRole('button', { name: 'Redigér' }).click();
    await b.page.fill('dialog.sheet [name="pages"]', '260');
    await b.page.locator('dialog.sheet').getByRole('button', { name: 'Gem bog' }).click();
    await helpers.waitForTotal(b.page, expected.total + 260);
    await helpers.waitUntil(() => helpers.serverOperations(server).some(op => op.book?.title === title && op.book.pages === 260), 'rettelsen nåede ikke serveren');
    await helpers.waitForSynced(b.page);

    await a.page.reload();
    await helpers.waitForTotal(a.page, expected.total + 260);
    await helpers.waitForSynced(a.page);
    await helpers.waitForText(a.page, '#book-log', '+260');
    assert.equal(await a.page.locator('#book-log .entry', { hasText: title }).count(), 1, 'bogen må kun stå der én gang');
    a.assertNoErrors();
    b.assertNoErrors();
  }
};
