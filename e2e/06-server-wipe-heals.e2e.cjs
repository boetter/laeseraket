// S6: Hvis serverens lager tømmes, sender enheden alt op igen (W3).
const assert = require('node:assert/strict');

module.exports = {
  name: 'S6 server-wipe-heals',
  async run({ browser, port, helpers, cleanup }) {
    const { expected, familyBooks } = await helpers.importEsm('fixtures/family.js');
    const { mergeOperations } = await helpers.importEsm('src/state.js');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    const device = await helpers.openPage(browser);
    cleanup(device.context);
    await device.page.goto(`${server.url}/`);
    await helpers.waitForTotal(device.page, expected.total);
    await helpers.waitForSynced(device.page);

    await helpers.devPost(server, 'reset');
    assert.equal(helpers.serverOperations(server).length, 0, 'lageret skal være tomt');

    await device.page.reload();
    await helpers.waitForText(device.page, '#notice', `${familyBooks.length + 1} ændringer fra denne enhed manglede i familiens fælles logbog og er nu sendt op.`);
    await helpers.waitForSynced(device.page);
    const folded = mergeOperations(helpers.serverOperations(server));
    assert.equal(folded.books.length, familyBooks.length);
    for (const book of familyBooks) assert.deepEqual(folded.books.find(entry => entry.id === book.id), book, book.title);
    assert.equal(folded.prize, 'Jubiii!');

    const fresh = await helpers.openPage(browser);
    cleanup(fresh.context);
    await fresh.page.goto(`${server.url}/`);
    await helpers.waitForTotal(fresh.page, expected.total);
    await helpers.waitForSynced(fresh.page);

    // Næste runde har intet at hele: ingen nye operationer.
    const count = helpers.serverOperations(server).length;
    await device.page.reload();
    await helpers.waitForSynced(device.page);
    assert.equal(helpers.serverOperations(server).length, count);
    device.assertNoErrors();
    fresh.assertNoErrors();
  }
};
