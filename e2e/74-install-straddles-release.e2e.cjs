// S74: En ny udgave lægges op, mens den forrige endnu installeres (et langsomt net, og nogen
// udgiver to gange lige efter hinanden). Den første installation har så fået nogle filer fra sin
// egen udgave og andre fra den næste. Den må ikke ende i cachen: installationen opgives, intet
// skrives, og siden kører sin egen udgave som før, også uden net. Næste forsøg installerer den
// nyeste udgave helt, og siden skifter til den med hvert modul fra den.
const assert = require('node:assert/strict');
const updates = require('./update-helpers.cjs');

// Filerne, der er længe undervejs: de besvares først, når den næste udgave er lagt op.
const SLOW = ['/src/ui/main.js', '/src/sync.js'];

module.exports = {
  name: 'S74 install-straddles-release',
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
    await updates.assertOwnModules(page);
    const books = await updates.storedBooks(page);
    const cachesBefore = (await updates.workerInfo(page)).caches;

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

    // 1) Udgave 2 lægges op og installeres, men to af dens filer er længe undervejs …
    const second = await updates.release(helpers, server);
    for (const file of SLOW) await helpers.devPost(server, 'fail', { path: file, status: 'hold' });
    await updates.checkForUpdate(page);
    await updates.waitForHeldFiles(server, SLOW, 'installationen bad aldrig om de langsomme filer');

    // … og imens lægges udgave 3 op. Først derefter kommer de sidste filer — fra udgave 3.
    const third = await updates.release(helpers, server);
    assert.notEqual(third, second);
    await helpers.devPost(server, 'answer');
    await helpers.waitFor(page, () => window.__installs.length > 0);
    assert.deepEqual(await page.evaluate(() => window.__installs), ['redundant'], 'en installation med filer fra to udgaver skal opgives');
    const worker = await updates.workerInfo(page);
    assert.equal(worker.waiting, false);
    assert.deepEqual(worker.caches, cachesBefore, 'cacherne er præcis som før');
    assert.equal(await updates.loads(page), 1, 'siden blev ikke genindlæst');
    assert.equal((await updates.pageInfo(page)).build, first);
    await updates.assertOwnModules(page, 'den gamle udgave');

    // 2) Den gamle udgave virker stadig, også uden net.
    await server.close();
    await page.reload();
    await helpers.waitForTotal(page, expected.total);
    await helpers.waitForText(page, '#sync', 'Offline');
    await updates.waitForInstalled(page, first, 'den gamle udgave startede ikke uden net');
    await updates.assertOwnModules(page, 'den gamle udgave uden net');
    for (const view of ['shelf', 'stats', 'admin', 'home']) {
      await page.click(`.tab[data-view="${view}"]`);
      await helpers.waitFor(page, id => {
        const root = document.getElementById(id);
        return root && !root.hidden && root.children.length > 0;
      }, view);
      assert.equal(await page.locator(`#${view} .empty-state`, { hasText: 'kunne ikke vises' }).count(), 0, `${view} uden net`);
    }

    // 3) Nettet kommer tilbage med udgave 3: næste forsøg installerer den helt, og siden skifter.
    const back = cleanup(await helpers.startServer(port, { blobs: server.blobs, build: server.build() }));
    await updates.checkForUpdate(page);
    await updates.waitForInstalled(page, third, 'siden kom aldrig over på den nyeste udgave');
    assert.equal(await updates.loads(page), 3, 'én genindlæsning uden net og én ved skiftet');
    const modules = await updates.assertOwnModules(page, 'den nyeste udgave');
    assert.ok(modules > 10, `kun ${modules} moduler bar en udgave`);
    await helpers.waitForTotal(page, expected.total);
    await helpers.waitForSynced(page);
    assert.deepEqual(await updates.storedBooks(page), books, 'bøgerne er præcis de samme');
    assert.equal(helpers.serverOperations(back).length, helpers.serverOperations(server).length, 'intet sendt to gange');
    assertNoErrors();
  }
};
