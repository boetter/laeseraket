// S16: En ny udgave bliver lagt op, mens appen står åben i to faner, og ingen rører den. Appen
// opdager den, når nettet kommer tilbage; den nye service worker installeres, tager over, og begge
// faner skifter af sig selv til den nye udgave. Bøgerne er præcis de samme bagefter.
const assert = require('node:assert/strict');
const updates = require('./update-helpers.cjs');

module.exports = {
  name: 'S16 update-while-idle',
  async run({ browser, port, helpers, cleanup }) {
    const { expected, familyOperations } = await helpers.importEsm('fixtures/family.js');
    const server = cleanup(await helpers.startServer(port, { seed: true, marked: true }));
    const { context, page, errors, assertNoErrors } = await helpers.openPage(browser, { allow: helpers.NETWORK_DOWN, serviceWorkers: 'allow' });
    cleanup(context);
    await updates.countLoads(context);

    await page.goto(`${server.url}/`);
    await helpers.waitForSynced(page);
    await helpers.waitForTotal(page, expected.total);
    const first = await updates.waitForInstalled(page);
    await updates.assertOwnModules(page);

    // En fane mere med appen (fx et barn, der åbner den igen ved siden af).
    const other = await context.newPage();
    other.on('pageerror', error => errors.push(`pageerror (fane 2): ${error.message}`));
    await other.goto(`${server.url}/`);
    await helpers.waitForTotal(other, expected.total);
    // Fanen har stået åben lidt og er færdig med at hente sine egne dele.
    await updates.waitForWarm(other);
    assert.equal((await updates.pageInfo(other)).build, first);
    const books = await updates.storedBooks(page);
    assert.ok(books.length >= expected.bookCount);

    // Den nye udgave lægges op. Indtil appen kigger, sker der intet.
    const second = await updates.release(helpers, server);
    assert.notEqual(second, first);
    assert.equal((await updates.pageInfo(page)).build, first);

    await updates.checkForUpdate(page);
    // Begge faner står nu på den nye udgave, hver genindlæst én gang, og cachen er kun den nye.
    await updates.waitForInstalled(page, second, 'fane 1 kom aldrig over på den nye udgave');
    await updates.waitForInstalled(other, second, 'fane 2 kom aldrig over på den nye udgave');
    assert.equal(await updates.loads(page), 2);
    assert.equal(await updates.loads(other), 2);
    await updates.assertOwnModules(page, 'fane 1');
    await updates.assertOwnModules(other, 'fane 2');
    await helpers.waitForTotal(page, expected.total);
    await helpers.waitForTotal(other, expected.total);
    await helpers.waitForSynced(page);
    assert.deepEqual(await updates.storedBooks(page), books, 'bøgerne er præcis de samme');
    assert.equal(helpers.serverOperations(server).length, familyOperations.length, 'intet sendt to gange');
    assertNoErrors();
  }
};
