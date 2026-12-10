// S38: Alfred taster en bog på 350 sider, der runder 10.000, og trykker "Fortryd" med det samme.
// Hverken HALVVEJS, rangen eller medaljen må komme — og enheden må ikke tro, de er fejret:
// når bogen kommer igen for alvor, kommer HALVVEJS.
const assert = require('node:assert/strict');
const { fillBook, newsAfter, partyLog, prefsOf, stateOf, watchParty } = require('./party-watch.cjs');

const visibleTotal = state => state.books.filter(book => !book.deletedAt).reduce((sum, book) => sum + book.pages, 0);

module.exports = {
  name: 'S38 celebrate-undo-before',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const { demoOperations } = await helpers.importEsm('dev/demo.mjs');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    await helpers.devPost(server, 'seed', demoOperations);

    // Rigtig bevægelse: rampelys, banner og ventetiden på raketten køres alle igennem.
    const { context, page, assertNoErrors } = await helpers.openPage(browser, { reducedMotion: 'no-preference' });
    cleanup(context);
    await watchParty(context);
    await page.goto(`${server.url}/?journey=2d`);
    await helpers.waitForSynced(page);
    await helpers.waitForTotal(page, expected.total);
    await page.locator('.party-layer').waitFor({ state: 'attached' });

    // Send og "Fortryd" i samme øjeblik: længe før raketten er fløjet, og festen skulle starte.
    await fillBook(page, { reader: 'alfred', title: 'Den store krokodille', pages: 350 });
    const owedThen = await page.evaluate(() => {
      document.querySelector('.add__submit').click();
      const owed = JSON.parse(localStorage.getItem('familielaeseraket-ui-v1')).owed;
      [...document.querySelectorAll('#notice button')].find(node => node.textContent === 'Fortryd').click();
      return owed;
    });
    assert.equal(owedThen['milestone:50'], true, 'HALVVEJS stod i kø, før der blev trykket Fortryd');
    await helpers.waitForTotal(page, expected.total);

    // En nyhed fra en anden enhed går gennem samme kø: når den er vist, var der intet foran den.
    const extra = await newsAfter(helpers, server, page, 'Lille bog');
    assert.deepEqual(await partyLog(page), [], 'ingen fejring efter Fortryd');
    assert.equal((await stateOf(helpers, page)).celebrated.includes(50), false, 'milepælen er ikke husket som fejret');
    assert.deepEqual((await prefsOf(helpers, page)).owed, {}, 'intet at skylde');

    // Nu læser Alfred bogen for alvor: HALVVEJS kommer — én gang, og først nu, hvor tallet er over 10.000.
    const total = expected.total + extra + 350;
    await helpers.addBook(page, { reader: 'alfred', title: 'Den store krokodille', pages: 350 });
    await helpers.waitForTotal(page, total);
    await page.locator('.party-banner[data-mark="50"]').waitFor();
    const log = await partyLog(page);
    assert.deepEqual(log.filter(entry => entry.what === 'milestone:50').length, 1, 'HALVVEJS én gang');
    assert.ok(log.every(entry => entry.total >= 10_000), `alt blev fejret over 10.000 sider: ${JSON.stringify(log)}`);
    await helpers.waitUntil(async () => (await stateOf(helpers, page)).celebrated.includes(50), 'milepælen blev ikke husket, da den blev vist');
    assert.equal(visibleTotal(await stateOf(helpers, page)), total);
    assertNoErrors();
  }
};
