// S1: En enhed med data i det gamle format og en ventende gammel operation opgraderes uden tab.
const assert = require('node:assert/strict');

module.exports = {
  name: 'S1 upgrade-keeps-data',
  async run({ browser, port, helpers, cleanup }) {
    const { KEYS } = helpers;
    const { familyState, expected } = await helpers.importEsm('fixtures/family.js');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    // Dev-serveren skal sende præcis produktionens CSP, ellers tester vi mod en anden browserpolitik.
    const toml = require('node:fs').readFileSync(require('node:path').join(helpers.ROOT, 'netlify.toml'), 'utf8');
    const productionCsp = toml.match(/^\s*Content-Security-Policy = "(.*)"\s*$/m)[1];
    for (const file of ['/', '/src/ui/main.js', '/src/store.js', '/vendor/three/three.module.min.js']) {
      const response = await fetch(`${server.url}${file}`);
      assert.equal(response.headers.get('content-security-policy'), productionCsp, file);
    }
    const book = {
      id: '40000000-0000-4000-8000-000000000001', title: 'Ronja Røverdatter', author: 'Astrid Lindgren', pages: 123,
      reader: 'alfred', emoji: '😍', comment: '', date: '2026-12-08',
      createdAt: '2026-12-08T17:00:00.000Z', updatedAt: '2026-12-08T17:00:00.000Z', deletedAt: null
    };
    const pending = { operationId: '40000000-0000-4000-8000-0000000000a1', type: 'upsert', createdAt: book.createdAt, book };
    const rawState = JSON.stringify(familyState);
    const rawOutbox = JSON.stringify([pending]);

    // Uden reduceret bevægelse, så tælleren ruller og 3D-rejsen starter, mens de gamle data læses ind.
    const { context, page, assertNoErrors } = await helpers.openPage(browser, { reducedMotion: 'no-preference' });
    cleanup(context);
    await helpers.primeStorage(page, server.url, { [KEYS.state]: rawState, [KEYS.outbox]: rawOutbox });
    await page.goto(`${server.url}/`);
    await helpers.waitForTotal(page, expected.total + book.pages);
    await helpers.waitForSynced(page);

    // Enheden kender den gamle udgave: den får én gang at vide, hvad der er nyt — og at alt er fulgt med.
    const welcome = page.locator('dialog.sheet--welcome');
    await welcome.waitFor({ timeout: 10_000 });
    const carried = `${expected.bookCount + 1} bøger og ${(expected.total + book.pages).toLocaleString('da-DK')} sider`;
    assert.equal(await welcome.locator('.sheet__lead').textContent(), `Alle jeres bøger er fløjet med: ${carried}.`);
    await welcome.getByRole('button', { name: /Flyv videre/ }).click();
    await welcome.waitFor({ state: 'detached' });

    const cards = await helpers.personCards(page);
    assert.equal(cards.length, 4);
    for (const [reader, { books, pages }] of Object.entries(expected.readers)) {
      const extra = reader === book.reader ? 1 : 0;
      const card = cards.find(entry => entry.reader === reader);
      assert.equal(card.pages, pages + extra * book.pages, reader);
      assert.equal(card.books, books + extra, reader);
    }

    await helpers.waitUntil(async () => (await helpers.readStorage(page, KEYS.outbox)) === '[]', 'udbakken blev aldrig tom');
    assert.ok(helpers.serverOperations(server).some(op => op.operationId === pending.operationId), 'serveren har den ventende operation');

    const backup = JSON.parse(await helpers.readStorage(page, KEYS.backup));
    assert.equal(backup.state, rawState);
    assert.equal(backup.outbox, rawOutbox);
    assert.ok(!Number.isNaN(Date.parse(backup.savedAt)));

    // En genindlæsning må hverken ændre backuppen eller tallene.
    await page.reload();
    await helpers.waitForTotal(page, expected.total + book.pages);
    await helpers.waitForSynced(page);
    assert.equal(JSON.parse(await helpers.readStorage(page, KEYS.backup)).state, rawState);
    assert.equal(await page.locator('dialog.sheet--welcome').count(), 0, 'hilsenen om den nye udgave vises kun én gang');
    assertNoErrors();
  }
};
