// S26: Hugo læser "Vildheks: Ildprøven" færdig fra hylden. Det skal blive præcis én læst bog
// med SAMME id som hyldebogen, siderne skal tælle med, og appen skal flyve til forsiden.
const assert = require('node:assert/strict');
const { tools } = require('./25-shelf-add-and-progress.e2e.cjs');

const TITLE = 'Vildheks: Ildprøven';

async function check(page, helpers, expectedTotal, id) {
  const state = await tools.state(page, helpers);
  const books = state.books.filter(book => book.id === id);
  assert.equal(books.length, 1, 'præcis én læst bog med hyldebogens id');
  assert.equal(books[0].title, TITLE);
  assert.equal(books[0].pages, 160);
  assert.equal(books[0].reader, 'hugo');
  assert.equal(books[0].emoji, '😍');
  assert.equal(books[0].comment, 'Spændende!');
  assert.equal(books[0].deletedAt, null);
  assert.equal(tools.total(state), expectedTotal);
  const item = state.shelf.find(entry => entry.id === id);
  assert.ok(item.finishedAt, 'hyldebogen er afsluttet');
  assert.equal(item.progress, 160);
}

module.exports = {
  name: 'S26 shelf-finish',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const server = await tools.start({ port, helpers, cleanup });
    const { page, assertNoErrors } = await tools.open({ browser, helpers, cleanup, server, hash: '#shelf/hugo' });

    const card = page.locator('.reading', { hasText: TITLE });
    await card.waitFor();
    const id = await card.getAttribute('data-id');
    await card.getByRole('button', { name: 'Færdig! 🚀' }).click();
    const sheet = tools.sheet(page);
    assert.equal(await sheet.locator('[name="pages"]').inputValue(), '160', 'sidetallet er udfyldt');
    assert.match(await sheet.locator('[name="date"]').inputValue(), /^\d{4}-\d\d-\d\d$/);
    await sheet.getByRole('button', { name: 'Vælg reaktionen 😍' }).click();
    await sheet.locator('[name="comment"]').fill('Spændende!');
    // Et dobbelttryk må ikke sende to gange.
    await sheet.getByRole('button', { name: 'Send siderne afsted 🚀' }).dblclick();
    await tools.closed(page);
    await helpers.waitFor(page, () => location.hash === '#home');

    const total = expected.total + 160;
    assert.equal(total, 9833);
    await check(page, helpers, total, id);
    await tools.onServer(helpers, server, op => op.type === 'upsert' && op.book.id === id, 'den læste bog nåede ikke serveren');
    await tools.onServer(helpers, server, op => op.type === 'shelf' && op.item.id === id && op.item.finishedAt, 'den afsluttede hyldebog nåede ikke serveren');
    assert.equal(helpers.serverOperations(server).filter(op => op.type === 'upsert' && op.book.id === id).length, 1, 'kun én bog-operation');

    // Tilbage på hylden står bogen ikke længere under "Læser nu" — men på reolen.
    await page.evaluate(() => { location.hash = '#shelf/hugo'; });
    await page.locator('.reading', { hasText: 'Harry Potter og Dødsregalierne' }).waitFor();
    assert.equal(await page.locator(`.reading[data-id="${id}"]`).count(), 0);
    assert.equal(await page.locator(`.spine[data-id="${id}"]`).count(), 1);
    assert.match(await page.textContent('.section-title small'), /^1 bog$/);

    // Og det hele holder efter en genindlæsning.
    await page.reload();
    await helpers.waitForSynced(page);
    await page.locator(`.spine[data-id="${id}"]`).waitFor();
    assert.equal(await page.locator(`.reading[data-id="${id}"]`).count(), 0);
    await check(page, helpers, total, id);
    assertNoErrors();
  }
};
