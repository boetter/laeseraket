// S9: Sådan ser familiens enheder ud i dag: den gamle app ligger i service workerens cache,
// logbogen ligger i localStorage, og en bog venter i udbakken. Så kommer den nye udgave.
// Intet må gå tabt, den ventende bog skal frem, og den gamle cache skal være væk bagefter.
const assert = require('node:assert/strict');

// Serveren fejler og slukkes med vilje undervejs.
const ALLOW = [/ERR_CONNECTION_REFUSED/, /ERR_EMPTY_RESPONSE/, /ERR_FAILED/, /Failed to fetch/];
const OLD_CACHE = 'laeseraket-shell-v4';

module.exports = {
  name: 'S9 old-app-upgrade',
  async run({ browser, port, helpers, cleanup }) {
    const { KEYS, legacy } = helpers;
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const before = cleanup(await helpers.startServer(port, { seed: true, overlay: 'fixtures/v2-app' }));
    const { context, page, assertNoErrors } = await helpers.openPage(browser, { allow: ALLOW, serviceWorkers: 'allow' });
    cleanup(context);

    // 1) Den gamle app, med sin egen service worker.
    await page.goto(`${before.url}/`);
    assert.equal(await page.locator('#add-form button.submit').count(), 1, 'overlayet skal vise den gamle app');
    await legacy.waitForTotal(page, expected.total);
    await helpers.waitForSynced(page);
    await helpers.waitUntil(() => page.evaluate(async name => Boolean(navigator.serviceWorker.controller) && (await caches.keys()).includes(name), OLD_CACHE),
      'den gamle service worker kom aldrig i gang', 20_000);

    // 2) En bog tastes ind, mens serveren ikke svarer: den bliver liggende i den gamle udbakke.
    await helpers.devPost(before, 'fail', { target: 'operations', status: 'offline', count: 20 });
    const title = 'Den lille prins';
    await legacy.addBook(page, { reader: 'marie', title, pages: 96 });
    await legacy.waitForTotal(page, expected.total + 96);
    await helpers.waitUntil(async () => JSON.parse(await helpers.readStorage(page, KEYS.outbox) || '[]').length === 1, 'bogen skulle vente i udbakken');
    const rawState = await helpers.readStorage(page, KEYS.state);
    const rawOutbox = await helpers.readStorage(page, KEYS.outbox);
    assert.ok(!helpers.serverOperations(before).some(op => op.book?.title === title));

    // 3) Den nye udgave bliver lagt på samme adresse, med det samme fælles lager.
    await before.close();
    const after = cleanup(await helpers.startServer(port, { blobs: before.blobs }));
    await page.reload();
    await page.waitForSelector('.tab[data-view="shelf"]', { timeout: 15_000 });
    await helpers.waitForTotal(page, expected.total + 96);
    await helpers.waitForSynced(page);
    // Familien bliver budt velkommen til den nye udgave og kan gå direkte til boghylderne.
    const welcome = page.locator('dialog.sheet--welcome');
    await welcome.waitFor({ timeout: 10_000 });
    assert.match(await welcome.locator('.sheet__lead').textContent(), new RegExp(`${expected.bookCount + 1} bøger`));
    await welcome.getByRole('button', { name: /Se boghylderne/ }).click();
    await page.waitForSelector('#shelf:not([hidden])');
    await page.locator('.tab[data-view="home"]').click();
    await page.waitForSelector('#home:not([hidden])');

    // Den ventende bog er sendt, og udbakken er tom.
    await helpers.waitUntil(async () => (await helpers.readStorage(page, KEYS.outbox)) === '[]', 'udbakken blev aldrig tom');
    assert.equal(helpers.serverOperations(after).filter(op => op.book?.title === title).length, 1, 'serveren har bogen præcis én gang');
    // Enheden har gemt en ordret kopi af de gamle data, før den nye udgave rørte dem.
    const backup = JSON.parse(await helpers.readStorage(page, KEYS.backup));
    assert.equal(backup.state, rawState);
    assert.equal(backup.outbox, rawOutbox);
    // Tallene er dem, familien kender.
    const cards = await helpers.personCards(page);
    for (const [reader, { books, pages }] of Object.entries(expected.readers)) {
      const extra = reader === 'marie' ? 1 : 0;
      const card = cards.find(entry => entry.reader === reader);
      assert.equal(card.pages, pages + extra * 96, reader);
      assert.equal(card.books, books + extra, reader);
    }

    // 4) Den nye service worker tager over, og den gamle cache er væk.
    await helpers.waitUntil(() => page.evaluate(async old => {
      const names = await caches.keys();
      return Boolean(navigator.serviceWorker.controller) && names.length === 1 && names[0] !== old;
    }, OLD_CACHE), 'den nye service worker tog aldrig over', 30_000);

    // 5) Og den nye udgave virker uden net.
    await after.close();
    await page.reload();
    await page.waitForSelector('.tab[data-view="shelf"]', { timeout: 15_000 });
    await helpers.waitForTotal(page, expected.total + 96);
    await helpers.waitForText(page, '#sync', 'Offline');
    assertNoErrors();
  }
};
