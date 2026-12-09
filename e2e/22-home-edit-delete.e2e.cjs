// S22: En bog i logbogen rettes (96 → 104 sider), slettes og hentes tilbage med Fortryd.
// Tælleren følger hvert skridt, og serveren har alle versioner.
const assert = require('node:assert/strict');

// Ingen konsolfejl er forventet på forsiden.
const ALLOW = [];
const waitValue = (page, value) => page.waitForFunction(v => document.querySelector('#hero-total')?.dataset.value === String(v), value, { timeout: 10_000 });

module.exports = {
  name: 'S22 home-edit-delete',
  async run({ browser, port, helpers, cleanup }) {
    const { KEYS } = helpers;
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    const { context, page, assertNoErrors } = await helpers.openPage(browser, { allow: ALLOW });
    cleanup(context);
    await page.goto(`${server.url}/next.html?journey=2d`);
    await helpers.waitForSynced(page);
    await waitValue(page, expected.total);
    const title = 'Gummi-Tarzan';

    await page.click('.add [data-value="alfred"]');
    await page.fill('#add-form [name="title"]', title);
    await page.fill('#add-form [name="pages"]', '96');
    await page.click('.add__submit');
    await waitValue(page, expected.total + 96);
    const id = JSON.parse(await helpers.readStorage(page, KEYS.state)).books.find(book => book.title === title).id;
    const entry = page.locator(`#book-log .entry[data-id="${id}"]`);
    assert.match(await entry.getAttribute('aria-label'), /^Gummi-Tarzan, 96 sider, Alfred, /);

    // Redigér: 96 → 104 sider.
    await entry.click();
    await page.locator('dialog.sheet').getByRole('button', { name: 'Redigér' }).click();
    await page.fill('dialog.sheet [name="pages"]', '104');
    await page.locator('dialog.sheet').getByRole('button', { name: 'Gem bog' }).click();
    await waitValue(page, expected.total + 104);
    await helpers.waitForText(page, `#book-log .entry[data-id="${id}"]`, '+104');
    assert.equal(await page.locator('#book-log .entry', { hasText: title }).count(), 1);
    let stored = JSON.parse(await helpers.readStorage(page, KEYS.state)).books.find(book => book.id === id);
    assert.equal(stored.pages, 104);

    // Slet: tælleren falder, Fortryd giver bogen tilbage.
    await page.locator(`#book-log .entry[data-id="${id}"]`).click();
    await page.locator('dialog.sheet').getByRole('button', { name: 'Slet' }).click();
    await waitValue(page, expected.total);
    assert.equal(await page.locator(`#book-log .entry[data-id="${id}"]`).count(), 0);
    stored = JSON.parse(await helpers.readStorage(page, KEYS.state)).books.find(book => book.id === id);
    assert.ok(stored.deletedAt, 'bogen skal ligge i papirkurven');
    await page.locator('#notice button', { hasText: 'Fortryd' }).click();
    await waitValue(page, expected.total + 104);
    await helpers.waitForText(page, '#book-log', title);
    stored = JSON.parse(await helpers.readStorage(page, KEYS.state)).books.find(book => book.id === id);
    assert.equal(stored.deletedAt, null);
    assert.equal(stored.pages, 104);

    // Serveren har alle fire versioner: oprettet, rettet, slettet, gendannet.
    await helpers.waitUntil(() => helpers.serverOperations(server).filter(op => op.book?.id === id).length === 4, 'serveren fik ikke alle versioner');
    const versions = helpers.serverOperations(server).filter(op => op.book?.id === id).map(op => op.book).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
    assert.deepEqual(versions.map(book => [book.pages, Boolean(book.deletedAt)]), [[96, false], [104, false], [104, true], [104, false]]);
    await helpers.waitForSynced(page);
    assertNoErrors();
  }
};
