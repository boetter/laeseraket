// S24: Rumrejsen i 3D, når enheden kan — og banen i 2D, når WebGL mangler. Siden virker begge veje,
// og på en telefon (390 px) kan man aldrig rulle sidelæns. "Flyv med" siger "Flyver…" under turen og
// beholder fokus, og på telefonen viser rejsekortet hele turen under scenen.
const assert = require('node:assert/strict');

// Ingen konsolfejl er forventet på forsiden.
const ALLOW = [];
const waitValue = (page, value) => page.waitForFunction(v => document.querySelector('#hero-total')?.dataset.value === String(v), value, { timeout: 10_000 });

// Ingen ændringer af data i dette scenarie: localStorage og serveren skal være præcis som før.
async function assertDataUntouched(helpers, page, server, expected, operations) {
  const stored = JSON.parse(await helpers.readStorage(page, helpers.KEYS.state));
  const live = stored.books.filter(book => !book.deletedAt);
  assert.equal(live.length, expected.bookCount);
  assert.equal(live.reduce((sum, book) => sum + book.pages, 0), expected.total);
  assert.equal(helpers.serverOperations(server).length, operations);
}

module.exports = {
  name: 'S24 home-3d-and-fallback',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    const operations = helpers.serverOperations(server).length;

    // 1) Standard: 3D-scenen tegner et lærred i #journey (med bevægelse, så flyveturen tager tid).
    const a = await helpers.openPage(browser, { allow: ALLOW, reducedMotion: 'no-preference' });
    cleanup(a.context);
    await a.page.goto(`${server.url}/`);
    await helpers.waitForSynced(a.page);
    await waitValue(a.page, expected.total);
    await a.page.waitForSelector('#journey canvas', { timeout: 20_000 });
    await a.page.waitForFunction(() => !document.querySelector('#journey .journey-loading'), null, { timeout: 20_000 });
    assert.equal(await a.page.locator('#journey .track-rocket').count(), 0, 'ingen 2D-bane, når 3D virker');
    // "Flyv med" vises kun, når scenen kan tage én med på turen.
    const ride = a.page.locator('.journey__ride');
    await a.page.locator('.journey__actions button', { hasText: 'Flyv med' }).waitFor({ state: 'visible', timeout: 10_000 });
    // På en bred skærm viser scenen selv hele vejen: intet rejsekort.
    assert.equal(await a.page.locator('.journey__map').isHidden(), true, 'rejsekortet kun på smalle skærme');
    // Under turen: "Flyver…", slået fra — men fokus bliver på knappen, også når turen er slut.
    await ride.focus();
    await a.page.keyboard.press('Enter');
    await helpers.waitForText(a.page, '.journey__ride', 'Flyver');
    assert.equal(await ride.getAttribute('aria-disabled'), 'true');
    assert.equal(await ride.evaluate(node => node === document.activeElement), true, 'fokus bliver på "Flyv med" under turen');
    // Et tryk på rummet afbryder turen; kameraet glider hjem, og knappen kommer tilbage.
    await a.page.locator('#journey canvas').click({ position: { x: 40, y: 40 } });
    await helpers.waitForText(a.page, '.journey__ride', 'Flyv med');
    assert.equal(await ride.getAttribute('aria-disabled'), null);
    await assertDataUntouched(helpers, a.page, server, expected, operations);
    a.assertNoErrors();

    // 2) Uden WebGL: banen i 2D, og siden virker stadig — også på en telefon.
    const b = await helpers.openPage(browser, { allow: ALLOW, viewport: { width: 390, height: 844 } });
    cleanup(b.context);
    await b.context.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function getContext(kind, ...rest) {
        if (kind === 'webgl' || kind === 'webgl2') return null;
        return original.call(this, kind, ...rest);
      };
    });
    await b.page.goto(`${server.url}/`);
    await helpers.waitForSynced(b.page);
    await waitValue(b.page, expected.total);
    await b.page.waitForSelector('#journey .track-rocket', { timeout: 15_000 });
    assert.equal(await b.page.locator('#journey canvas').count(), 0);
    assert.equal(await b.page.locator('.journey__actions button', { hasText: 'Flyv med' }).isHidden(), true, '"Flyv med" kun i 3D');
    // Rejsekortet under scenen: hele turen fra start til præmien, pynt for skærmlæsere.
    const map = b.page.locator('.journey__map');
    await map.waitFor({ state: 'visible' });
    assert.equal(await map.getAttribute('aria-hidden'), 'true');
    assert.deepEqual(await map.locator('.journey-map__stop small').allTextContents(), ['Start', '5.000', '10.000', '15.000', 'Præmien']);
    assert.deepEqual(await map.locator('.journey-map__stop.is-done small').allTextContents(), ['5.000']);
    // Raketten er en rigtig knap: også tastaturet kan give den fart og få et lille heppe-råb.
    const rocket = b.page.locator('#journey .track-rocket');
    assert.equal(await rocket.getAttribute('aria-label'), 'Giv raketten fart');
    await rocket.focus();
    await b.page.keyboard.press('Enter');
    await b.page.waitForSelector('#journey .track-flyer');
    await helpers.waitForText(b.page, '#remaining', 'tilbage til præmien');
    const widths = await b.page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    assert.ok(widths[0] <= widths[1], `vandret rulning på telefon: ${widths}`);
    await assertDataUntouched(helpers, b.page, server, expected, operations);
    b.assertNoErrors();
  }
};
