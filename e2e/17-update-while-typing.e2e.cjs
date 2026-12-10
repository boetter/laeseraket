// S17: En ny udgave kommer, mens et barn er ved at taste en bog ind. Siden må ikke trækkes væk:
// den nye udgave venter, til feltet er tomt igen, eller bogen er sendt — og så skifter siden selv.
// Også når en anden fane får den nye udgave til at tage over, venter den fane, hvor der skrives.
const assert = require('node:assert/strict');
const updates = require('./update-helpers.cjs');

const TITLE = '#add-form [name="title"]';

// Siden holder igen: den nye udgave venter på et sikkert øjeblik, og der er spurgt mindst to gange.
const waitUntilHeld = (helpers, page) => helpers.waitFor(page, () => document.documentElement.dataset.update === 'held'
  && Number(document.documentElement.dataset.updateHeld) >= 2);

module.exports = {
  name: 'S17 update-while-typing',
  async run({ browser, port, helpers: h, cleanup }) {
    const { expected } = await h.importEsm('fixtures/family.js');
    const server = cleanup(await h.startServer(port, { seed: true }));
    const { context, page, errors, assertNoErrors } = await h.openPage(browser, { allow: h.NETWORK_DOWN, serviceWorkers: 'allow' });
    cleanup(context);
    await updates.countLoads(context);

    await page.goto(`${server.url}/`);
    await h.waitForSynced(page);
    await h.waitForTotal(page, expected.total);
    const first = await updates.waitForInstalled(page);
    const books = await updates.storedBooks(page);

    // 1) Et barn er i gang med en titel, da den nye udgave kommer.
    await page.fill(TITLE, 'Ronja Røverdat');
    const second = await updates.release(h, server);
    await updates.checkForUpdate(page);
    await h.waitUntil(async () => (await updates.workerInfo(page))?.waiting, 'den nye udgave blev aldrig installeret');
    await waitUntilHeld(h, page);
    assert.equal(await updates.loads(page), 1, 'siden blev ikke genindlæst');
    assert.equal(await page.inputValue(TITLE), 'Ronja Røverdat', 'teksten står der endnu');
    assert.equal((await updates.pageInfo(page)).build, first);
    assert.equal((await updates.workerInfo(page)).waiting, true, 'den nye udgave har ikke taget over');

    // Feltet tømmes igen: nu skifter siden af sig selv.
    await page.fill(TITLE, '');
    await updates.waitForInstalled(page, second, 'siden kom aldrig over på den nye udgave');
    assert.equal(await updates.loads(page), 2);
    await h.waitForTotal(page, expected.total);
    assert.deepEqual(await updates.storedBooks(page), books);

    // 2) To faner. I den ene tastes en bog ind; den anden står bare fremme og får den næste
    // udgave til at tage over. Fanen med bogen venter, til bogen er sendt.
    const other = await context.newPage();
    other.on('pageerror', error => errors.push(`pageerror (fane 2): ${error.message}`));
    await other.goto(`${server.url}/`);
    await h.waitForTotal(other, expected.total);
    await page.click('.add [data-value="hugo"]');
    await page.fill(TITLE, 'Mesterdetektiven Blomkvist');
    await page.fill('#add-form [name="pages"]', '40');
    const third = await updates.release(h, server);
    await updates.checkForUpdate(other);
    await updates.waitForInstalled(other, third, 'den anden fane kom aldrig over på den nye udgave');
    await waitUntilHeld(h, page);
    assert.equal(await updates.loads(page), 2, 'fanen med bogen blev ikke genindlæst');
    assert.equal((await updates.pageInfo(page)).build, second);
    assert.equal(await page.inputValue(TITLE), 'Mesterdetektiven Blomkvist');

    // Bogen sendes: den gemmes, og så skifter fanen til den nye udgave.
    await page.click('.add__submit');
    await updates.waitForInstalled(page, third, 'fanen kom aldrig over på den nye udgave, efter at bogen var sendt');
    assert.equal(await updates.loads(page), 3);
    await h.waitForTotal(page, expected.total + 40);
    await h.waitForSynced(page);
    const after = await updates.storedBooks(page);
    assert.equal(after.filter(book => book.title === 'Mesterdetektiven Blomkvist').length, 1, 'bogen er der præcis én gang');
    assert.deepEqual(after.filter(book => book.title !== 'Mesterdetektiven Blomkvist'), books, 'de andre bøger er uændrede');
    await h.waitUntil(() => h.serverOperations(server).some(op => op.book?.title === 'Mesterdetektiven Blomkvist'), 'bogen nåede aldrig serveren');
    assert.equal(h.serverOperations(server).filter(op => op.book?.title === 'Mesterdetektiven Blomkvist').length, 1, 'serveren har bogen én gang');
    assertNoErrors();
  }
};
