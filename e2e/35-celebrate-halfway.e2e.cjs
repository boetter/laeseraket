// S35: Familien runder 10.000 sider fra en anden enhed: nyheden og HALVVEJS-banneret kommer
// på denne enhed — og kun én gang, også efter en genindlæsning.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

const PARTY = '.party-banner, .party-toast, .party-spotlight, .party-card, .party-headline, dialog.party-prize';

function remoteBook(fields) {
  const at = new Date().toISOString();
  const book = { id: randomUUID(), author: '', emoji: '🤩', comment: '', date: at.slice(0, 10), createdAt: at, updatedAt: at, deletedAt: null, ...fields };
  return { operationId: randomUUID(), type: 'upsert', createdAt: at, book };
}

async function openNext(helpers, browser, server) {
  // Rigtig bevægelse, så ventetiden på raketten også bliver kørt igennem.
  const opened = await helpers.openPage(browser, { reducedMotion: 'no-preference' });
  await opened.page.goto(`${server.url}/?journey=2d`);
  await helpers.waitForSynced(opened.page);
  return opened;
}

const visibleTotal = state => state.books.filter(book => !book.deletedAt).reduce((sum, book) => sum + book.pages, 0);

module.exports = {
  name: 'S35 celebrate-halfway',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const { demoOperations } = await helpers.importEsm('dev/demo.mjs');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    await helpers.devPost(server, 'seed', demoOperations);

    const { context, page, assertNoErrors } = await openNext(helpers, browser, server);
    cleanup(context);
    const stored = JSON.parse(await helpers.readStorage(page, helpers.KEYS.state));
    assert.equal(visibleTotal(stored), expected.total, 'enheden starter ved 9.673 sider');
    assert.equal(await page.locator(PARTY).count(), 0, 'intet at fejre ved opstart');

    // En anden enhed (fx tabletten) gemmer en bog på 400 sider: 10.073 sider.
    const operation = remoteBook({ title: 'Ringenes Herre', pages: 400, reader: 'jacob' });
    await helpers.apiPost(server, operation);
    await page.evaluate(() => dispatchEvent(new Event('online')));

    await helpers.waitForText(page, '#notice', '🚀 Jacob har læst “Ringenes Herre” · +400 sider');
    const banner = page.locator('.party-banner[data-mark="50"]');
    await banner.waitFor();
    assert.match(await banner.textContent(), /HALVVEJS!/);
    assert.match(await banner.textContent(), /10\.000 sider — halvdelen af rejsen er fløjet\./);
    assert.equal(await page.locator('.party-layer [role="status"]').textContent(), 'HALVVEJS! 10.000 sider — halvdelen af rejsen er fløjet.');
    // Banneret er pynt for øjnene; skærmlæsere får teksten i live-området.
    assert.equal(await banner.locator('.party-banner__inner').getAttribute('aria-hidden'), 'true');

    // Et tryk fjerner banneret. force: banneret bevæger sig og står kun kort, så der ventes ikke på ro.
    await banner.click({ force: true });
    await banner.waitFor({ state: 'detached', timeout: 5_000 });

    // Data hele vejen ned: bogen er gemt lokalt, milepælen huskes (nu hvor den er vist), og
    // serveren har operationen.
    await helpers.waitUntil(async () => {
      const state = JSON.parse(await helpers.readStorage(page, helpers.KEYS.state));
      return visibleTotal(state) === expected.total + 400 && state.celebrated.includes(50);
    }, 'bogen og milepælen blev ikke gemt lokalt');
    const local = JSON.parse(await helpers.readStorage(page, helpers.KEYS.state));
    assert.equal(local.books.filter(book => book.id === operation.book.id).length, 1);
    assert.ok(helpers.serverOperations(server).some(op => op.operationId === operation.operationId), 'serveren har bogen');

    // Genindlæs: intet fejres igen.
    await page.reload();
    await helpers.waitForSynced(page);
    await page.waitForTimeout(5_000);
    assert.equal(await page.locator(PARTY).count(), 0, 'HALVVEJS må kun fejres én gang');
    assert.equal(visibleTotal(JSON.parse(await helpers.readStorage(page, helpers.KEYS.state))), expected.total + 400);
    assertNoErrors();
  }
};
