// S18: En ny udgave bliver lagt op, men forbindelsen knækker på én af dens filer, mens den
// installeres. Installationen er alt eller intet: den gamle udgave og dens cache står præcis som
// før og virker, også uden net. Næste forsøg med et godt net lykkes, og siden skifter af sig selv.
const assert = require('node:assert/strict');
const updates = require('./update-helpers.cjs');

const BROKEN_FILE = '/src/sync.js';

module.exports = {
  name: 'S18 interrupted-install',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const server = cleanup(await helpers.startServer(port, { seed: true, marked: true }));
    const { context, page, assertNoErrors } = await helpers.openPage(browser, { allow: helpers.NETWORK_DOWN, serviceWorkers: 'allow' });
    cleanup(context);
    await updates.countLoads(context);

    await page.goto(`${server.url}/`);
    await helpers.waitForSynced(page);
    await helpers.waitForTotal(page, expected.total);
    const first = await updates.waitForInstalled(page);
    const books = await updates.storedBooks(page);

    // Hvert forsøg på at installere en ny udgave logges i siden: hvordan endte det?
    await page.evaluate(async () => {
      window.__installs = [];
      const registration = await navigator.serviceWorker.getRegistration();
      registration.addEventListener('updatefound', () => {
        const worker = registration.installing;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' || worker.state === 'redundant') window.__installs.push(worker.state);
        });
      });
    });

    // 1) Den nye udgave lægges op, men én af dens filer kan ikke hentes.
    const second = await updates.release(helpers, server);
    await helpers.devPost(server, 'fail', { path: BROKEN_FILE, status: 'offline', count: 'always' });
    await updates.checkForUpdate(page);
    await helpers.waitFor(page, () => window.__installs.length > 0);
    assert.deepEqual(await page.evaluate(() => window.__installs), ['redundant'], 'installationen skulle fejle');
    const worker = await updates.workerInfo(page);
    assert.equal(worker.waiting, false);
    assert.equal(worker.caches.length, 1, `ingen halv ny cache: ${worker.caches}`);
    assert.ok(worker.caches[0].endsWith(`-${first}`));
    assert.equal(await updates.loads(page), 1, 'siden blev ikke genindlæst');
    assert.equal((await updates.pageInfo(page)).build, first);

    // 2) Den gamle udgave virker stadig, også uden net: alle dens filer er hele og fra samme udgave.
    await server.close();
    await page.reload();
    await helpers.waitForTotal(page, expected.total);
    await helpers.waitForText(page, '#sync', 'Offline');
    await updates.waitForInstalled(page, first);
    await updates.assertOwnModules(page, 'den gamle udgave uden net');
    for (const view of ['shelf', 'stats', 'admin', 'home']) {
      await page.click(`.tab[data-view="${view}"]`);
      await helpers.waitFor(page, id => {
        const root = document.getElementById(id);
        return root && !root.hidden && root.children.length > 0;
      }, view);
      assert.equal(await page.locator(`#${view} .empty-state`, { hasText: 'kunne ikke vises' }).count(), 0, `${view} uden net`);
    }

    // 3) Nettet kommer tilbage (samme udgave på serveren, nu uden fejl): næste forsøg lykkes.
    const back = cleanup(await helpers.startServer(port, { blobs: server.blobs, build: server.build() }));
    await updates.checkForUpdate(page);
    await updates.waitForInstalled(page, second, 'siden kom aldrig over på den nye udgave');
    await updates.assertOwnModules(page, 'den nye udgave');
    await helpers.waitForTotal(page, expected.total);
    await helpers.waitForSynced(page);
    assert.deepEqual(await updates.storedBooks(page), books, 'bøgerne er præcis de samme');
    assert.equal(helpers.serverOperations(back).length, helpers.serverOperations(server).length);
    assertNoErrors();
  }
};
