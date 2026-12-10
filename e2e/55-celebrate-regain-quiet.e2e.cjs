// S55: Alfreds bog runder 10.000, og HALVVEJS, rangen og medaljen er vist til ende. Så slettes bogen
// ved et uheld og hentes tilbage med "Fortryd"; sidetallet rettes ned og op igen; bogen slettes og
// hentes fra papirkurven efter en genindlæsning. Intet af det er nyt: festen kommer ikke igen.
// Har bedriften været væk i mere end ti minutter, har familien nået den igen for alvor — så kommer den.
const assert = require('node:assert/strict');
const { partyLog, prefsOf, stateOf, watchParty } = require('./party-watch.cjs');
const { drain, editPages, nothingNew, shownSince, trashFromLog, undoInNotice } = require('./party-steps.cjs');

const TITLE = 'Den store krokodille';
const KEYS = ['milestone:50', 'rank:alfred:3', 'badge:alfred:big300'];
const visibleTotal = state => state.books.filter(book => !book.deletedAt).reduce((sum, book) => sum + book.pages, 0);

module.exports = {
  name: 'S55 celebrate-regain-quiet',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const { demoOperations } = await helpers.importEsm('dev/demo.mjs');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    await helpers.devPost(server, 'seed', demoOperations);

    // Rigtig bevægelse: ventetiden på raketten, rampelys og banner køres alle igennem.
    const { context, page, assertNoErrors } = await helpers.openPage(browser, { reducedMotion: 'no-preference' });
    cleanup(context);
    await watchParty(context);
    await page.goto(`${server.url}/?journey=2d`);
    await helpers.waitForSynced(page);
    await helpers.waitForTotal(page, expected.total);
    await page.locator('.party-layer').waitFor({ state: 'attached' });

    // Den rigtige krydsning: hele festen, til ende.
    let total = expected.total + 350;
    await helpers.addBook(page, { reader: 'alfred', title: TITLE, pages: 350 });
    await helpers.waitForTotal(page, total);
    await drain(helpers, page);
    assert.deepEqual(await shownSince(page, 0), ['milestone:50', 'rank', 'badge'], 'festen er vist');
    assert.ok((await stateOf(helpers, page)).celebrated.includes(50), 'den gamle udgave ved, at HALVVEJS er vist');

    /* ---------- slettet ved et uheld, hentet med "Fortryd" ---------- */
    let since = (await partyLog(page)).length;
    await trashFromLog(helpers, page, TITLE);
    await helpers.waitForTotal(page, total - 350);
    assert.deepEqual(Object.keys((await prefsOf(helpers, page)).lost).sort(), [...KEYS].sort(), 'enheden husker, hvad der forsvandt');
    await undoInNotice(page);
    await helpers.waitForText(page, '#notice', `“${TITLE}” er tilbage i logbogen.`);
    await helpers.waitForTotal(page, total);
    total += await nothingNew(helpers, server, page, since, 'Lille bog');
    assert.deepEqual((await prefsOf(helpers, page)).lost, {}, 'det huskede er brugt');

    /* ---------- sidetallet rettet ned og op igen ---------- */
    since = (await partyLog(page)).length;
    await editPages(page, TITLE, 35);
    await helpers.waitForTotal(page, total - 315);
    await editPages(page, TITLE, 350);
    await helpers.waitForTotal(page, total);
    total += await nothingNew(helpers, server, page, since, 'Lille bog to');

    /* ---------- slettet, siden genindlæst, hentet fra papirkurven ---------- */
    since = (await partyLog(page)).length;
    await trashFromLog(helpers, page, TITLE);
    await helpers.waitForTotal(page, total - 350);
    await page.reload();
    await helpers.waitForSynced(page);
    await page.locator('.party-layer').waitFor({ state: 'attached' });
    await restoreFromTrash(helpers, page);
    await helpers.waitUntil(async () => visibleTotal(await stateOf(helpers, page)) === total, 'bogen kom ikke tilbage');
    total += await nothingNew(helpers, server, page, since, 'Lille bog tre');

    /* ---------- væk i mere end ti minutter: så er det nyt ---------- */
    await page.evaluate(() => { location.hash = '#home'; });
    since = (await partyLog(page)).length;
    await trashFromLog(helpers, page, TITLE);
    await helpers.waitForTotal(page, total - 350);
    await helpers.waitUntil(async () => Object.keys((await prefsOf(helpers, page)).lost).length === KEYS.length, 'enheden huskede ikke, hvad der forsvandt');
    // Uret stilles frem ved at skrive de huskede tidspunkter elleve minutter tilbage.
    await page.evaluate(() => {
      const prefs = JSON.parse(localStorage.getItem('familielaeseraket-ui-v1'));
      for (const key of Object.keys(prefs.lost)) prefs.lost[key] -= 11 * 60_000;
      localStorage.setItem('familielaeseraket-ui-v1', JSON.stringify(prefs));
    });
    await page.reload();
    await helpers.waitForSynced(page);
    await page.locator('.party-layer').waitFor({ state: 'attached' });
    await restoreFromTrash(helpers, page);
    await page.locator('.party-banner[data-mark="50"]').waitFor();
    await drain(helpers, page);
    assert.deepEqual(await shownSince(page, since), ['milestone:50', 'rank', 'badge'], 'festen kom én gang');
    assert.deepEqual((await prefsOf(helpers, page)).lost, {});
    assert.equal(visibleTotal(await stateOf(helpers, page)), total);
    assertNoErrors();
  }
};

// Papirkurven under Data: bogen sættes tilbage.
async function restoreFromTrash(helpers, page) {
  const book = (await stateOf(helpers, page)).books.find(entry => entry.title === TITLE && entry.deletedAt);
  await page.evaluate(() => { location.hash = '#admin'; });
  await page.locator(`.admin-trash [data-id="${book.id}"]`).getByRole('button').click();
  await helpers.waitForText(page, '#notice', `“${TITLE}” er tilbage i logbogen.`);
}
