// S40: Bogen, der runder 10.000, er sendt — og tabletten lukkes (eller siden genindlæses), før
// festen når at starte. Efter genindlæsningen kommer HALVVEJS, én gang. Næste genindlæsning: intet.
const assert = require('node:assert/strict');
const { fillBook, newsAfter, partyLog, prefsOf, stateOf, watchParty } = require('./party-watch.cjs');

module.exports = {
  name: 'S40 celebrate-owed-reload',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const { demoOperations } = await helpers.importEsm('dev/demo.mjs');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    await helpers.devPost(server, 'seed', demoOperations);

    const { context, page, assertNoErrors } = await helpers.openPage(browser, { reducedMotion: 'no-preference' });
    cleanup(context);
    await watchParty(context);
    await page.goto(`${server.url}/?journey=2d`);
    await helpers.waitForSynced(page);
    await helpers.waitForTotal(page, expected.total);
    await page.locator('.party-layer').waitFor({ state: 'attached' });

    // Send bogen og genindlæs i samme øjeblik: raketten er ikke engang fløjet endnu.
    await fillBook(page, { reader: 'alfred', title: 'Den store krokodille', pages: 350 });
    const reloaded = page.waitForEvent('framenavigated');
    const owed = await page.evaluate(() => {
      document.querySelector('.add__submit').click();
      setTimeout(() => location.reload());
      return JSON.parse(localStorage.getItem('familielaeseraket-ui-v1')).owed;
    });
    assert.equal(owed['milestone:50'], true, 'HALVVEJS huskes som skyldig, før siden lukkes');
    await reloaded;

    // Efter genindlæsningen: festen, som enheden skyldte.
    const total = expected.total + 350;
    await helpers.waitForTotal(page, total);
    const banner = page.locator('.party-banner[data-mark="50"]');
    await banner.waitFor();
    await banner.click({ force: true });
    await banner.waitFor({ state: 'detached', timeout: 5_000 });
    // Rangen og medaljen kommer bagefter; et tryk sender hver af dem videre.
    await helpers.waitUntil(async () => {
      await page.locator('.party-spotlight, .party-toast').first().click({ force: true, timeout: 500 }).catch(() => {});
      return Object.keys((await prefsOf(helpers, page)).owed).length === 0 && await page.locator('.party-spotlight, .party-toast').count() === 0;
    }, 'enheden skylder stadig fejringer');
    const shown = await partyLog(page);
    assert.deepEqual(shown.filter(entry => entry.life === 1), [], 'intet nåede at blive fejret før genindlæsningen');
    assert.deepEqual(shown.filter(entry => entry.what === 'milestone:50').map(entry => entry.life), [2], 'HALVVEJS én gang, efter genindlæsningen');
    assert.ok(shown.every(entry => entry.total >= 10_000));
    assert.ok((await stateOf(helpers, page)).celebrated.includes(50), 'milepælen er husket, nu hvor den er vist');

    // Genindlæs igen: intet at fejre. Nyheden fra en anden enhed kommer efter alt, der stod i kø.
    await page.reload();
    await helpers.waitForSynced(page);
    await page.locator('.party-layer').waitFor({ state: 'attached' });
    await newsAfter(helpers, server, page, 'Lille bog');
    assert.deepEqual((await partyLog(page)).filter(entry => entry.life === 3), [], 'ingen fejring efter næste genindlæsning');
    const local = await stateOf(helpers, page);
    assert.equal(local.books.filter(book => !book.deletedAt && book.title === 'Den store krokodille').length, 1, 'bogen findes præcis én gang');
    assertNoErrors();
  }
};
