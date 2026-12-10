// S12: Et versionsstempel, som ingen rigtig klient skriver (år 9999), kommer ikke ind ad hoveddøren —
// serveren afviser det. Ligger en sådan post alligevel i lageret fra før, siger appen ærligt, at
// sletningen ikke kunne gemmes, i stedet for at melde "flyttet til papirkurven", mens bogen bliver.
const assert = require('node:assert/strict');

module.exports = {
  name: 'S12 odd-stamp-honest',
  async run({ browser, port, helpers, cleanup }) {
    const { KEYS } = helpers;
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const { createBook } = await helpers.importEsm('src/state.js');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    const odd = '9999-12-31T23:59:59.999Z';
    const spam = { ...createBook({ title: 'Fremtidsbogen', author: '', pages: 999, reader: 'hugo', emoji: '🤩', comment: '', date: '2026-12-01' }, '2026-12-01T10:00:00.000Z', '12000000-0000-4000-8000-000000000001'), updatedAt: odd };
    const operation = { operationId: '12000000-0000-4000-8000-0000000000a1', type: 'upsert', createdAt: '2026-12-01T10:00:00.000Z', book: spam };

    // Hoveddøren: serveren tager ikke imod stemplet.
    const response = await fetch(`${server.url}/api/operations`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(operation) });
    assert.equal(response.status, 422);
    assert.equal(helpers.serverOperations(server).some(op => op.book?.id === spam.id), false);

    // Men den kan ligge i lageret fra før reglen kom (lagt direkte ind her).
    await helpers.devPost(server, 'seed', [operation]);
    const { context, page, assertNoErrors } = await helpers.openPage(browser);
    cleanup(context);
    await page.goto(`${server.url}/?journey=2d`);
    await helpers.waitForSynced(page);
    await helpers.waitForTotal(page, expected.total + 999);

    await page.locator(`#book-log .entry[data-id="${spam.id}"]`).click();
    await page.locator('dialog.sheet').getByRole('button', { name: 'Slet' }).click();
    await helpers.waitForText(page, '#notice', 'forkert dato');
    assert.doesNotMatch(await page.textContent('#notice'), /papirkurven/);
    // Intet er ændret: bogen og tallet står, og der venter intet på at blive sendt.
    await helpers.waitForTotal(page, expected.total + 999);
    const stored = JSON.parse(await helpers.readStorage(page, KEYS.state)).books.find(book => book.id === spam.id);
    assert.equal(stored.deletedAt, null);
    assert.equal(stored.updatedAt, odd);
    assert.equal(await helpers.readStorage(page, KEYS.outbox) ?? '[]', '[]');
    assertNoErrors();
  }
};
