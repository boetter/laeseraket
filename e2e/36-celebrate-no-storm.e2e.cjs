// S36: Ingen fejrings-storm. En helt ny enhed, der henter familiens 9.673 sider, og en enhed,
// der opgraderes fra den gamle app, viser hverken banner, toast, kort eller præmie.
const assert = require('node:assert/strict');

const PARTY = '.party-banner, .party-toast, .party-spotlight, .party-card, .party-headline, dialog.party-prize';
const visibleTotal = state => state.books.filter(book => !book.deletedAt).reduce((sum, book) => sum + book.pages, 0);

// Holder øje fra første øjeblik: selv en fejring, der kom og gik igen, tæller.
async function watchForParty(context) {
  await context.addInitScript(selector => {
    window.__partySeen = [];
    new MutationObserver(() => {
      for (const node of document.querySelectorAll(selector)) window.__partySeen.push(node.className);
    }).observe(document, { childList: true, subtree: true });
  }, PARTY);
}

async function assertCalm(page, label) {
  // Fejringerne skal være indlæst — ellers ville "ingen fejring" være en tom sejr.
  await page.locator('.party-layer').waitFor({ state: 'attached', timeout: 5_000 });
  await page.waitForTimeout(5_000);
  assert.deepEqual(await page.evaluate(() => window.__partySeen), [], `${label}: ingen fejring ved opstart`);
  assert.equal(await page.locator(PARTY).count(), 0, label);
  assert.equal(await page.locator('.party-layer [role="status"]').textContent(), '', `${label}: intet læst op`);
}

module.exports = {
  name: 'S36 celebrate-no-storm',
  async run({ browser, port, helpers, cleanup }) {
    const { KEYS } = helpers;
    const { expected, familyState } = await helpers.importEsm('fixtures/family.js');
    const { demoOperations } = await helpers.importEsm('dev/demo.mjs');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    await helpers.devPost(server, 'seed', demoOperations);
    const before = helpers.serverOperations(server).map(op => op.operationId).sort();

    // 1) En helt ny enhed med tomt lager.
    const fresh = await helpers.openPage(browser, { reducedMotion: 'no-preference' });
    cleanup(fresh.context);
    await watchForParty(fresh.context);
    await fresh.page.goto(`${server.url}/?journey=2d`);
    await helpers.waitForSynced(fresh.page);
    await assertCalm(fresh.page, 'ny enhed');
    const freshState = JSON.parse(await helpers.readStorage(fresh.page, KEYS.state));
    assert.equal(visibleTotal(freshState), expected.total, 'ny enhed har hentet hele familiens logbog');
    assert.equal(freshState.books.filter(book => !book.deletedAt).length, expected.bookCount);

    // 2) En enhed med familiens data, sådan som den gamle app gemte dem.
    const upgraded = await helpers.openPage(browser, { reducedMotion: 'no-preference' });
    cleanup(upgraded.context);
    await watchForParty(upgraded.context);
    const rawState = JSON.stringify(familyState);
    await helpers.primeStorage(upgraded.page, server.url, { [KEYS.state]: rawState });
    await upgraded.page.goto(`${server.url}/?journey=2d`);
    await helpers.waitForSynced(upgraded.page);
    await assertCalm(upgraded.page, 'opgraderet enhed');
    const upgradedState = JSON.parse(await helpers.readStorage(upgraded.page, KEYS.state));
    assert.equal(visibleTotal(upgradedState), expected.total, 'den opgraderede enhed har stadig alle sider');
    for (const book of familyState.books) {
      assert.ok(upgradedState.books.some(saved => saved.id === book.id), `bogen ${book.title} er bevaret`);
    }
    assert.ok(upgradedState.celebrated.includes(25), 'den gamle milepæl er husket');

    // Serveren har mistet intet.
    const after = new Set(helpers.serverOperations(server).map(op => op.operationId));
    for (const id of before) assert.ok(after.has(id), `serveren mangler operationen ${id}`);
    fresh.assertNoErrors();
    upgraded.assertNoErrors();
  }
};
