// S5: En operation serveren afviser for altid, blokerer ikke de næste (W2).
const assert = require('node:assert/strict');

module.exports = {
  name: 'S5 poison-pill',
  async run({ browser, port, helpers, cleanup }) {
    const { KEYS } = helpers;
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    // Browseren logger selv 422-svaret i konsollen; det er netop det, scenariet fremprovokerer.
    const { context, page, assertNoErrors } = await helpers.openPage(browser, { allow: [/status of 422/] });
    cleanup(context);
    await page.goto(`${server.url}/`);
    await helpers.waitForSynced(page);

    await helpers.devPost(server, 'fail', { target: 'operations', status: 422, count: 1 });
    await helpers.addBook(page, { reader: 'hugo', title: 'Afvist bog', pages: 50 });
    await helpers.waitUntil(async () => {
      const rejected = JSON.parse((await helpers.readStorage(page, KEYS.rejected)) || '[]');
      return rejected.some(entry => entry.operation?.book?.title === 'Afvist bog' && entry.status === 422);
    }, 'den afviste operation skal ligge i karantænelisten');
    await helpers.waitForSynced(page);

    await helpers.addBook(page, { reader: 'hugo', title: 'Næste bog', pages: 60 });
    await helpers.waitUntil(() => helpers.serverOperations(server).some(op => op.book?.title === 'Næste bog'), 'den næste bog skal nå serveren');
    await helpers.waitForSynced(page);
    assert.equal(await helpers.readStorage(page, KEYS.outbox), '[]');
    assert.ok(!helpers.serverOperations(server).some(op => op.book?.title === 'Afvist bog'));
    await helpers.waitForTotal(page, expected.total + 110);

    // En ny runde må ikke prøve at hele den afviste bog op igen.
    await page.reload();
    await helpers.waitForSynced(page);
    assert.ok(!helpers.serverOperations(server).some(op => op.book?.title === 'Afvist bog'));
    assertNoErrors();
  }
};
