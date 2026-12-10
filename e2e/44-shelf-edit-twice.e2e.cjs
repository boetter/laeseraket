// S44: Hugo retter en læst bog to gange gennem reolen: først kommentaren, så sidetallet.
// Ryggen må ikke huske en gammel kopi af bogen — begge rettelser skal stå på serveren bagefter.
const assert = require('node:assert/strict');
const { tools } = require('./25-shelf-add-and-progress.e2e.cjs');

const ID = '10000000-0000-4000-8000-000000000001';   // "Harry Potter og De Vises Sten", 303 sider
const TITLE = 'Harry Potter og De Vises Sten';

module.exports = {
  name: 'S44 shelf-edit-twice',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const server = await tools.start({ port, helpers, cleanup });
    const { page, assertNoErrors } = await tools.open({ browser, helpers, cleanup, server, hash: '#shelf/hugo' });
    const spine = page.locator(`#shelf .spine[data-id="${ID}"]`);
    await spine.waitFor();

    // 1. Kommentaren rettes.
    await spine.click();
    const sheet = tools.sheet(page);
    await helpers.waitForText(page, 'dialog[open] .book-detail__comment', 'Vildt god!');
    await sheet.getByRole('button', { name: 'Redigér' }).click();
    await sheet.locator('textarea[name="comment"]').fill('Den bedste i serien');
    await sheet.getByRole('button', { name: 'Gem bog' }).click();
    await tools.closed(page);
    await tools.onServer(helpers, server, op => op.book?.id === ID && op.book.comment === 'Den bedste i serien', 'kommentaren nåede ikke serveren');

    // 2. Den samme ryg igen: arket viser den nye kommentar, og sidetallet rettes.
    await spine.click();
    await helpers.waitForText(page, 'dialog[open] .book-detail__comment', 'Den bedste i serien');
    await sheet.getByRole('button', { name: 'Redigér' }).click();
    assert.equal(await sheet.locator('textarea[name="comment"]').inputValue(), 'Den bedste i serien');
    await sheet.locator('[name="pages"]').fill('310');
    await sheet.getByRole('button', { name: 'Gem bog' }).click();
    await tools.closed(page);
    // Ryggen følger med: skærmlæseren hører hylden og det nye sidetal.
    await helpers.waitFor(page, id => document.querySelector(`#shelf .spine[data-id="${id}"]`)?.getAttribute('aria-label').endsWith('310 sider'), ID);
    assert.equal(await spine.getAttribute('aria-label'), `Har læst: ${TITLE}, 310 sider`);

    // Begge rettelser står i den nyeste version på serveren — og familiens sider er steget med 7.
    await tools.onServer(helpers, server, op => op.book?.id === ID && op.book.pages === 310, 'sidetallet nåede ikke serveren');
    const latest = helpers.serverOperations(server).filter(op => op.book?.id === ID).map(op => op.book).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)).at(-1);
    assert.equal(latest.comment, 'Den bedste i serien', 'kommentaren må ikke være skrevet over af en gammel kopi');
    assert.equal(latest.pages, 310);
    const state = await tools.state(page, helpers);
    assert.equal(tools.total(state), expected.total + 7);
    await helpers.waitForSynced(page);
    assertNoErrors();
  }
};
