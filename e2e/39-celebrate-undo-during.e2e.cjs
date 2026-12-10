// S39: HALVVEJS står på skærmen, da barnet opdager tastefejlen og trykker "Fortryd": banneret går
// med det samme, rangen og medaljen, der stod i kø, kommer aldrig, og den gamle udgave af appen får
// ikke at vide, at HALVVEJS er fejret — og når bogen kommer igen, kommer HALVVEJS igen. Åbner barnet
// en bog midt i festen, venter festen, til arket er lukket.
const assert = require('node:assert/strict');
const { newsAfter, partyLog, prefsOf, stateOf, watchParty } = require('./party-watch.cjs');

module.exports = {
  name: 'S39 celebrate-undo-during',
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

    await helpers.addBook(page, { reader: 'alfred', title: 'Den store krokodille', pages: 350 });
    const banner = page.locator('.party-banner[data-mark="50"]');
    await banner.waitFor();
    // Banneret står i 7 sekunder af sig selv; et "Fortryd" skal fjerne det med det samme.
    await page.locator('#notice button', { hasText: 'Fortryd' }).click();
    await banner.waitFor({ state: 'detached', timeout: 3_000 });
    await helpers.waitForTotal(page, expected.total);
    // Musen flyttes væk fra beskeden: mens den hviler på den, bliver beskeden stående.
    await page.mouse.move(5, 5);

    // Rangen og medaljen stod i kø bag banneret. Nyheden fra en anden enhed kommer efter dem i køen.
    const extra = await newsAfter(helpers, server, page, 'Lille bog');
    const first = await partyLog(page);
    assert.deepEqual(first.map(entry => entry.what), ['milestone:50'], `kun banneret, der blev trukket tilbage: ${JSON.stringify(first)}`);
    assert.deepEqual((await prefsOf(helpers, page)).owed, {}, 'intet at skylde');
    // Et banner, der blev trukket tilbage, er ikke vist: den gamle udgave må ikke springe HALVVEJS over.
    assert.equal((await stateOf(helpers, page)).celebrated.includes(50), false, 'milepælen er ikke husket som fejret');

    // Bogen for alvor: HALVVEJS igen.
    await helpers.addBook(page, { reader: 'alfred', title: 'Den store krokodille', pages: 350 });
    await helpers.waitForTotal(page, expected.total + extra + 350);
    await banner.waitFor();
    const log = await partyLog(page);
    assert.equal(log.filter(entry => entry.what === 'milestone:50').length, 2);
    assert.ok(log.at(-1).total >= 10_000);

    // Et tryk på en bog i logbogen midt i festen: banneret går af scenen, mens arket er åbent,
    // og kommer igen, når arket lukkes. (Klikket sendes direkte: banneret ligger over siden.)
    await page.evaluate(() => document.querySelector('#book-log .entry').click());
    const sheet = page.locator('dialog.sheet[open]');
    await sheet.waitFor();
    await banner.waitFor({ state: 'detached', timeout: 3_000 });
    await page.keyboard.press('Escape');
    await sheet.waitFor({ state: 'detached' });
    await banner.waitFor();
    const after = await partyLog(page);
    assert.equal(after.filter(entry => entry.what === 'milestone:50').length, 3, 'HALVVEJS vises forfra efter arket');
    assert.deepEqual(after.filter(entry => entry.sheet), [], 'ingen fejring startede bag et åbent ark');
    // Først når banneret er vist til ende (her: lukket med et tryk), husker den gamle udgave HALVVEJS.
    await banner.click({ force: true });
    await banner.waitFor({ state: 'detached', timeout: 5_000 });
    await helpers.waitUntil(async () => (await stateOf(helpers, page)).celebrated.includes(50), 'milepælen blev ikke husket, da den var vist');
    assertNoErrors();
  }
};
