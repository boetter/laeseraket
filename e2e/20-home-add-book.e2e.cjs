// S20: Forsiden — en bog tastes ind, raketten letter, og Fortryd tager den væk igen.
// Tjekker hele vejen ned: tæller, logbog, Hugos kort, localStorage og serveren.
const assert = require('node:assert/strict');

// Ingen konsolfejl er forventet på forsiden.
const ALLOW = [];
const total = page => page.getAttribute('#hero-total', 'data-value').then(Number);
const waitValue = (page, value) => page.waitForFunction(v => document.querySelector('#hero-total')?.dataset.value === String(v), value, { timeout: 10_000 });

module.exports = {
  name: 'S20 home-add-book',
  async run({ browser, port, helpers, cleanup }) {
    const { KEYS, fmt } = helpers;
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    const { context, page, assertNoErrors } = await helpers.openPage(browser, { allow: ALLOW });
    cleanup(context);
    await page.goto(`${server.url}/next.html?journey=2d`);
    await helpers.waitForSynced(page);
    await waitValue(page, expected.total);
    const before = helpers.serverOperations(server).length;
    const title = 'Brødrene Løvehjerte';

    // Ingen læser er valgt på forhånd, så knappen er slået fra.
    assert.equal(await page.isDisabled('.add__submit'), true);
    await page.click('.add [data-value="hugo"]');
    await page.fill('#add-form [name="title"]', title);
    await page.fill('#add-form [name="pages"]', '250');
    assert.equal(await page.isDisabled('.add__submit'), false);
    await page.click('.add__submit');

    await waitValue(page, expected.total + 250);
    await helpers.waitForText(page, '#hero-sub', `${fmt(expected.total + 250)} af 20.000 sider`);
    await helpers.waitForText(page, '#log-count', `${expected.bookCount + 1} bøger`);
    assert.equal(await page.locator('#book-log .entry', { hasText: title }).count(), 1, 'bogen skal stå én gang i logbogen');
    const hugo = page.locator('.person[data-reader="hugo"]');
    assert.equal(await hugo.locator('.person__pages').evaluate(node => node.firstChild.textContent), fmt(expected.readers.hugo.pages + 250));
    assert.equal(await hugo.locator('.person__count').textContent(), `${expected.readers.hugo.books + 1} bøger`);
    // Formularen er tømt, men Hugo er stadig valgt.
    assert.equal(await page.inputValue('#add-form [name="title"]'), '');
    assert.equal(await page.getAttribute('.add [data-value="hugo"]', 'aria-pressed'), 'true');

    const stored = JSON.parse(await helpers.readStorage(page, KEYS.state));
    const book = stored.books.find(entry => entry.title === title);
    assert.ok(book, 'bogen skal ligge i localStorage');
    assert.equal(book.pages, 250);
    assert.equal(book.reader, 'hugo');
    assert.equal(book.deletedAt, null);
    await helpers.waitUntil(() => helpers.serverOperations(server).some(op => op.book?.id === book.id), 'bogen nåede ikke serveren');
    const ups = helpers.serverOperations(server).filter(op => op.book?.id === book.id);
    assert.equal(ups.length, 1, 'præcis én upsert');
    assert.equal(ups[0].type, 'upsert');
    assert.equal(helpers.serverOperations(server).length, before + 1);

    // Fortryd i beskeden nederst.
    await page.locator('#notice button', { hasText: 'Fortryd' }).click();
    await waitValue(page, expected.total);
    assert.equal(await page.locator('#book-log .entry', { hasText: title }).count(), 0);
    const after = JSON.parse(await helpers.readStorage(page, KEYS.state)).books.find(entry => entry.id === book.id);
    assert.ok(after.deletedAt, 'bogen skal ligge i papirkurven, ikke være væk');
    await helpers.waitUntil(() => helpers.serverOperations(server).some(op => op.book?.id === book.id && op.book.deletedAt), 'sletningen nåede ikke serveren');
    assert.equal(await total(page), expected.total);
    await helpers.waitForSynced(page);
    assertNoErrors();
  }
};
