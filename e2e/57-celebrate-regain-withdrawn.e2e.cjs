// S57: HALVVEJS står på skærmen, da barnet opdager tastefejlen og trykker "Fortryd". Festen er
// trukket tilbage, ikke vist: enheden husker intet om den, og den gamle udgave af appen får ikke
// at vide, at HALVVEJS er fejret. Bogen tastes igen lige bagefter: festen kommer — én gang, hele vejen.
const assert = require('node:assert/strict');
const { partyLog, prefsOf, stateOf, watchParty } = require('./party-watch.cjs');
const { drain, nothingNew, shownSince, undoInNotice } = require('./party-steps.cjs');

const TITLE = 'Den store krokodille';

module.exports = {
  name: 'S57 celebrate-regain-withdrawn',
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

    await helpers.addBook(page, { reader: 'alfred', title: TITLE, pages: 350 });
    const banner = page.locator('.party-banner[data-mark="50"]');
    await banner.waitFor();
    await undoInNotice(page);
    await banner.waitFor({ state: 'detached', timeout: 3_000 });
    await helpers.waitForTotal(page, expected.total);
    // Rangen og medaljen stod i kø bag banneret: de kommer aldrig. Nyheden bagefter beviser det.
    const extra = await nothingNew(helpers, server, page, 1, 'Lille bog');
    assert.deepEqual((await prefsOf(helpers, page)).lost ?? {}, {}, 'en tilbagetrukket fest huskes ikke som vist');
    assert.equal((await stateOf(helpers, page)).celebrated.includes(50), false, 'den gamle udgave får ikke at vide, at HALVVEJS er vist');

    // Samme bog igen, lige bagefter: det er den rigtige krydsning, og festen kommer hele vejen.
    const since = (await partyLog(page)).length;
    // Hvad stod der i state.celebrated, i samme øjeblik banneret kom frem?
    await page.evaluate(() => {
      const observer = new MutationObserver(() => {
        if (!document.querySelector('.party-banner[data-mark="50"]')) return;
        window.__celebratedAtBanner = JSON.parse(localStorage.getItem('familielaeseraket-v2')).celebrated;
        observer.disconnect();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    await helpers.addBook(page, { reader: 'alfred', title: TITLE, pages: 350 });
    await helpers.waitForTotal(page, expected.total + extra + 350);
    await banner.waitFor();
    assert.equal((await page.evaluate(() => window.__celebratedAtBanner)).includes(50), false, 'først når banneret er vist til ende');
    await drain(helpers, page);
    assert.deepEqual(await shownSince(page, since), ['milestone:50', 'rank', 'badge'], 'festen én gang');
    assert.ok((await stateOf(helpers, page)).celebrated.includes(50), 'nu ved den gamle udgave, at HALVVEJS er vist');
    assertNoErrors();
  }
};
