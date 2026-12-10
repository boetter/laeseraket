// S29: "Fortryd" lige efter "Færdig!". Bogen må ikke forsvinde i et hul mellem hylden og logbogen:
// den skal stå på hylden igen med bogmærket, hvor det stod, siderne tælles ikke længere med,
// og bogen kan læses færdig én gang til — stadig som præcis én bog med hyldebogens id.
const assert = require('node:assert/strict');
const { waitFor } = require('./helpers.cjs');
const { tools } = require('./25-shelf-add-and-progress.e2e.cjs');

const TITLE = 'Vildheks: Ildprøven';

async function finish(page) {
  const card = page.locator('.reading', { hasText: TITLE });
  await card.waitFor();
  await card.getByRole('button', { name: 'Færdig! 🚀' }).click();
  await tools.sheet(page).getByRole('button', { name: 'Send siderne afsted 🚀' }).click();
  await tools.closed(page);
  await waitFor(page, () => location.hash === '#home');
}

module.exports = {
  name: 'S29 shelf-finish-undo',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const server = await tools.start({ port, helpers, cleanup });
    const { page, assertNoErrors } = await tools.open({ browser, helpers, cleanup, server, hash: '#shelf/hugo' });
    const id = await page.locator('.reading', { hasText: TITLE }).getAttribute('data-id');
    const before = (await tools.state(page, helpers)).shelf.find(item => item.id === id);
    assert.equal(before.progress, 121);

    await finish(page);
    await helpers.waitForTotal(page, expected.total + 160);
    await helpers.waitForText(page, '#notice', `“${TITLE}” er sendt afsted.`);

    // Fortryd: siderne trækkes fra igen, og bogen står på hylden som før.
    await page.locator('#notice button', { hasText: 'Fortryd' }).click();
    await helpers.waitForTotal(page, expected.total);
    await helpers.waitForText(page, '#notice', `“${TITLE}” står på hylden igen.`);
    let state = await tools.state(page, helpers);
    const reopened = state.shelf.find(item => item.id === id);
    assert.equal(reopened.finishedAt, null);
    assert.equal(reopened.deletedAt, null);
    assert.equal(reopened.progress, 121, 'bogmærket står, hvor det stod');
    assert.equal(reopened.pages, 160);
    const trashed = state.books.filter(book => book.id === id);
    assert.equal(trashed.length, 1);
    assert.ok(trashed[0].deletedAt, 'den læste bog ligger i papirkurven');
    assert.equal(tools.total(state), expected.total);
    assert.equal(await page.locator('#book-log .entry', { hasText: TITLE }).count(), 0, 'bogen står ikke længere i logbogen');
    await tools.onServer(helpers, server, op => op.type === 'shelf' && op.item.id === id && !op.item.finishedAt && op.item.updatedAt === reopened.updatedAt, 'den genåbnede hyldebog nåede ikke serveren');
    await tools.onServer(helpers, server, op => op.type === 'upsert' && op.book.id === id && op.book.deletedAt, 'sletningen af den læste bog nåede ikke serveren');

    // På hylden står den under "Læser nu" igen.
    await page.evaluate(() => { location.hash = '#shelf/hugo'; });
    const card = page.locator(`.reading[data-id="${id}"]`);
    await card.waitFor();
    assert.match(await card.locator('.reading__progress').textContent(), /Side 121\s*af 160/);
    assert.equal(await page.locator(`.spine[data-id="${id}"]`).count(), 0, 'bogen står ikke på "Har læst"-reolen');

    // Og den kan læses færdig igen: stadig én bog, og siderne tæller én gang.
    await finish(page);
    await helpers.waitForTotal(page, expected.total + 160);
    state = await tools.state(page, helpers);
    const books = state.books.filter(book => book.id === id);
    assert.equal(books.length, 1, 'præcis én læst bog med hyldebogens id');
    assert.equal(books[0].deletedAt, null);
    assert.ok(state.shelf.find(item => item.id === id).finishedAt);
    assert.equal(tools.total(state), expected.total + 160);
    assert.equal(await page.locator('#book-log .entry', { hasText: TITLE }).count(), 1);

    // En anden enhed ser det samme.
    await helpers.waitForSynced(page);
    const other = await tools.open({ browser, helpers, cleanup, server, hash: '' });
    await helpers.waitForTotal(other.page, expected.total + 160);
    assert.equal(await other.page.locator('#book-log .entry', { hasText: TITLE }).count(), 1);
    assertNoErrors();
    other.assertNoErrors();
  }
};
