// S49: Hugo har syv bøger på sin hylde, men kun seks vises som forslag over "Ny bog læst?". Skriver han
// titlen på den syvende, kobles den alligevel til hyldebogen: "Læg bogen på din boghylde" laver ingen
// kopi, og "Send" sender selve hyldebogen afsted (samme id), så den ikke bliver stående på hylden.
const assert = require('node:assert/strict');
const { tools } = require('./25-shelf-add-and-progress.e2e.cjs');

module.exports = {
  name: 'S49 seventh-shelf-book',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const { demoOperations } = await helpers.importEsm('dev/demo.mjs');
    const server = await tools.start({ port, helpers, cleanup });
    const { page, assertNoErrors } = await tools.open({ browser, helpers, cleanup, server, hash: '?journey=2d#home' });
    await helpers.waitForTotal(page, expected.total);

    await page.click('.add [data-value="hugo"]');
    await page.locator('.add__shelf .shelf-chip').first().waitFor();
    const shown = await page.$$eval('.add__shelf .shelf-chip', chips => chips.map(chip => chip.dataset.id));
    const hugos = demoOperations.filter(op => op.item?.reader === 'hugo').map(op => op.item);
    assert.equal(hugos.length, 7);
    assert.equal(shown.length, 6);
    const hidden = hugos.find(item => !shown.includes(item.id));
    const shelfCount = async () => (await tools.state(page, helpers)).shelf.filter(item => item.reader === 'hugo' && !item.deletedAt && !item.finishedAt).length;

    // "Læg bogen på din boghylde" med den syvende titel: den står der allerede — ingen kopi.
    await page.fill('#add-form [name="title"]', ` ${hidden.title.toUpperCase()} `);
    await page.click('.home-add__later');
    await helpers.waitForText(page, '#notice', 'står allerede på Hugos boghylde.');
    assert.equal(await shelfCount(), 7);

    // "Send": hyldebogen sendes afsted med sit eget id.
    await page.fill('#add-form [name="pages"]', '300');
    await page.click('.add__submit');
    await helpers.waitForTotal(page, expected.total + 300);
    const state = await tools.state(page, helpers);
    assert.deepEqual(state.books.filter(book => book.id === hidden.id).map(book => book.pages), [300], 'én læst bog med hyldebogens id');
    assert.ok(state.shelf.find(item => item.id === hidden.id).finishedAt, 'hyldebogen er afsluttet');
    assert.equal(await shelfCount(), 6);
    await tools.onServer(helpers, server, op => op.type === 'shelf' && op.item.id === hidden.id && op.item.finishedAt, 'den afsluttede hyldebog nåede ikke serveren');
    await helpers.waitForSynced(page);
    assertNoErrors();
  }
};
