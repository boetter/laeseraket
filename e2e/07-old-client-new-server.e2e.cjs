// S7: Den frosne gamle klient virker mod den nye server — også når lageret har hylde- og profildata.
const assert = require('node:assert/strict');

module.exports = {
  name: 'S7 old-client-new-server',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const { createShelfItem } = await helpers.importEsm('src/state.js');
    const oldServer = cleanup(await helpers.startServer(port, { seed: true, overlay: 'fixtures/v2-app' }));

    const reading = createShelfItem({ reader: 'hugo', status: 'reading', title: 'Ringenes Herre', author: 'J.R.R. Tolkien', pages: 500, progress: 120 },
      '2026-12-08T19:00:00.000Z', '50000000-0000-4000-8000-000000000001');
    const wish = createShelfItem({ reader: 'alfred', status: 'wish', title: 'Dragens øje' }, '2026-12-08T19:05:00.000Z', '50000000-0000-4000-8000-000000000002');
    const extra = [
      { operationId: '50000000-0000-4000-8000-0000000000a1', type: 'shelf', createdAt: reading.createdAt, item: reading },
      { operationId: '50000000-0000-4000-8000-0000000000a2', type: 'shelf', createdAt: wish.createdAt, item: wish },
      { operationId: '50000000-0000-4000-8000-0000000000a3', type: 'profile', createdAt: '2026-12-08T19:10:00.000Z', updatedAt: '2026-12-08T19:10:00.000Z', reader: 'hugo', avatar: '🦖' }
    ];
    for (const operation of extra) await helpers.apiPost(oldServer, operation);

    const old = await helpers.openPage(browser);
    cleanup(old.context);
    await old.page.goto(`${oldServer.url}/`);
    const servedApp = await old.page.evaluate(() => fetch('/app.js').then(response => response.text()));
    assert.ok(!servedApp.includes('createStore'), 'overlayet skal servere den gamle klient');
    await helpers.legacy.waitForTotal(old.page, expected.total);
    await helpers.waitForSynced(old.page);
    const title = 'Gammel klient-bog';
    await helpers.legacy.addBook(old.page, { reader: 'marie', title, pages: 75 });
    await helpers.legacy.waitForTotal(old.page, expected.total + 75);
    await helpers.waitUntil(() => helpers.serverOperations(oldServer).some(op => op.book?.title === title), 'den gamle klients bog skal nå serveren');
    await helpers.waitForSynced(old.page);
    old.assertNoErrors();

    // Den nye klient på samme lager.
    const newServer = cleanup(await helpers.startServer(port + 1, { blobs: oldServer.blobs }));
    const fresh = await helpers.openPage(browser);
    cleanup(fresh.context);
    await fresh.page.goto(`${newServer.url}/`);
    await helpers.waitForTotal(fresh.page, expected.total + 75);
    await helpers.waitForSynced(fresh.page);
    await helpers.waitForText(fresh.page, '#book-log', title);
    const stored = JSON.parse(await helpers.readStorage(fresh.page, helpers.KEYS.state));
    assert.deepEqual(stored.shelf.map(item => item.title).sort(), ['Dragens øje', 'Ringenes Herre']);
    assert.equal(stored.profiles.hugo.avatar, '🦖');
    // Den nye klient må ikke "hele" noget her: alt kom fra serveren.
    assert.equal(helpers.serverOperations(newServer).length, helpers.serverOperations(oldServer).length);
    fresh.assertNoErrors();
  }
};
