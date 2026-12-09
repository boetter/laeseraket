// S3: Uden net gemmes bogen lokalt; når nettet kommer igen, sendes den op.
const assert = require('node:assert/strict');

module.exports = {
  name: 'S3 offline-then-online',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    // Offline-forsøget giver en netværksfejl i konsollen; den er fremprovokeret.
    const { context, page, assertNoErrors } = await helpers.openPage(browser, { allow: [/ERR_INTERNET_DISCONNECTED/] });
    cleanup(context);
    await page.goto(`${server.url}/`);
    await helpers.waitForSynced(page);

    await context.setOffline(true);
    const title = 'Pippi Langstrømpe';
    await helpers.addBook(page, { reader: 'alfred', title, pages: 140 });
    await helpers.waitForTotal(page, expected.total + 140);
    await helpers.waitForText(page, '#sync', 'Offline');
    await helpers.waitForText(page, '#sync', '1 ændring afventer');
    assert.ok(!helpers.serverOperations(server).some(op => op.book?.title === title));

    await context.setOffline(false);
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await helpers.waitForSynced(page);
    assert.ok(helpers.serverOperations(server).some(op => op.book?.title === title), 'serveren har bogen');
    assert.equal(await helpers.readStorage(page, helpers.KEYS.outbox), '[]');
    assertNoErrors();
  }
};
