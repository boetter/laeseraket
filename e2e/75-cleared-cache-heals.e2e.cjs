// S75: Browseren rydder service workerens cache, men lader registreringen stå (det må den, fx når
// der mangler plads). Med net virker appen som før og kører sin egen udgave, og cachen fyldes igen
// i baggrunden — så appen også virker, næste gang der ikke er net.
const assert = require('node:assert/strict');
const updates = require('./update-helpers.cjs');

// Antal filer i en cache med dette navn.
const entries = (page, name) => page.evaluate(async cacheName => (await caches.has(cacheName)
  ? (await (await caches.open(cacheName)).keys()).length
  : 0), name);

module.exports = {
  name: 'S75 cleared-cache-heals',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const { shellFiles } = await helpers.importEsm('scripts/shell.mjs');
    const server = cleanup(await helpers.startServer(port, { seed: true, marked: true }));
    const { context, page, assertNoErrors } = await helpers.openPage(browser, { allow: helpers.NETWORK_DOWN, serviceWorkers: 'allow' });
    cleanup(context);

    await page.goto(`${server.url}/`);
    await helpers.waitForSynced(page);
    await helpers.waitForTotal(page, expected.total);
    const build = await updates.waitForInstalled(page);
    const [name] = (await updates.workerInfo(page)).caches;
    const full = await entries(page, name);
    // Hele skallen og seglet, service workeren skriver sidst, når cachen er hel.
    assert.equal(full, shellFiles().length + 1, `cachen har ${full} filer`);
    const books = await updates.storedBooks(page);

    // 1) Cachen forsvinder; registreringen og service workeren bliver.
    await page.evaluate(async () => {
      for (const key of await caches.keys()) await caches.delete(key);
    });
    assert.deepEqual((await updates.workerInfo(page)).caches, []);

    // 2) Med net: appen starter, kører sin egen udgave, og cachen bliver hel igen af sig selv.
    await page.reload();
    await helpers.waitForTotal(page, expected.total);
    await helpers.waitForSynced(page);
    assert.equal((await updates.pageInfo(page)).build, build);
    await updates.assertOwnModules(page, 'med net');
    await helpers.waitUntil(async () => (await entries(page, name)) === full, 'cachen blev aldrig fyldt igen');
    await updates.waitForInstalled(page, build);

    // 3) Uden net: alt kommer fra den nye cache.
    await server.close();
    await page.reload();
    await helpers.waitForTotal(page, expected.total);
    await helpers.waitForText(page, '#sync', 'Offline');
    assert.equal((await updates.pageInfo(page)).build, build);
    await updates.assertOwnModules(page, 'uden net');
    for (const view of ['shelf', 'stats', 'admin', 'home']) {
      await page.click(`.tab[data-view="${view}"]`);
      await helpers.waitFor(page, id => {
        const root = document.getElementById(id);
        return root && !root.hidden && root.children.length > 0;
      }, view);
      assert.equal(await page.locator(`#${view} .empty-state`, { hasText: 'kunne ikke vises' }).count(), 0, `${view} uden net`);
    }
    assert.deepEqual(await updates.storedBooks(page), books, 'bøgerne er præcis de samme');
    assertNoErrors();
  }
};
