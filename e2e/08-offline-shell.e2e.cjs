// S8: Efter ét besøg med net virker hele appen uden: alle fire faner, 3D-scenen og en ny bog
// kommer fra service workerens cache. Når serveren er tilbage, sendes bogen op.
const assert = require('node:assert/strict');

// Serveren slukkes med vilje undervejs: netværksfejlene i konsollen er fremprovokerede.
const ALLOW = [/ERR_CONNECTION_REFUSED/, /ERR_EMPTY_RESPONSE/, /ERR_FAILED/, /Failed to fetch/];
const VIEWS = ['shelf', 'stats', 'admin', 'home'];

module.exports = {
  name: 'S8 offline-shell',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const { shellFiles } = await helpers.importEsm('scripts/shell.mjs');
    const online = cleanup(await helpers.startServer(port, { seed: true }));
    // Uden reduceret bevægelse, så 3D-scenen (og dermed three.js) er en del af det, der skal virke uden net.
    const { context, page, assertNoErrors } = await helpers.openPage(browser, { allow: ALLOW, serviceWorkers: 'allow', reducedMotion: 'no-preference' });
    cleanup(context);
    await page.goto(`${online.url}/`);
    await helpers.waitForSynced(page);
    await helpers.waitForTotal(page, expected.total);

    // Service workeren styrer siden og har hentet hele skallen på forhånd.
    const wanted = shellFiles().length;
    await helpers.waitUntil(() => page.evaluate(async count => {
      if (!navigator.serviceWorker.controller) return false;
      const names = await caches.keys();
      if (names.length !== 1) return false;
      const cache = await caches.open(names[0]);
      return (await cache.keys()).length >= count;
    }, wanted), 'service workeren fik aldrig hele appen i cachen', 30_000);

    // Nettet forsvinder helt: serveren slukkes, og siden indlæses på ny.
    await online.close();
    await page.reload();
    await helpers.waitForTotal(page, expected.total);
    await helpers.waitForText(page, '#sync', 'Offline');
    await page.waitForSelector('#journey canvas', { timeout: 20_000 });

    for (const view of VIEWS) {
      await page.click(`.tab[data-view="${view}"]`);
      await page.waitForFunction(id => {
        const root = document.getElementById(id);
        return root && !root.hidden && root.children.length > 0;
      }, view, { timeout: 10_000 });
      assert.equal(await page.locator(`#${view} .empty-state`, { hasText: 'kunne ikke vises' }).count(), 0, `${view} skal kunne vises uden net`);
    }

    // En bog tastes ind uden net: den gemmes på enheden og venter.
    const title = 'Mio, min Mio';
    await helpers.addBook(page, { reader: 'alfred', title, pages: 180 });
    await helpers.waitForTotal(page, expected.total + 180);
    await helpers.waitForText(page, '#sync', '1 ændring afventer');
    const stored = JSON.parse(await helpers.readStorage(page, helpers.KEYS.state));
    assert.ok(stored.books.some(book => book.title === title), 'bogen ligger i localStorage');

    // Serveren kommer tilbage med det samme lager: bogen sendes op af sig selv.
    const back = cleanup(await helpers.startServer(port, { blobs: online.blobs }));
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await helpers.waitForSynced(page);
    assert.ok(helpers.serverOperations(back).some(op => op.book?.title === title), 'serveren har bogen');
    assert.equal(await helpers.readStorage(page, helpers.KEYS.outbox), '[]');
    assertNoErrors();
  }
};
