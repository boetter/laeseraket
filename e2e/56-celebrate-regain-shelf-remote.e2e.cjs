// S56: Ting, der allerede er fejret, kommer ikke igen — heller ikke når de kommer fra en anden enhed.
// 1) Jacobs bog runder 10.000 på tabletten; festen vises her til ende. Tabletten sletter bogen (én
//    synk) og henter den tilbage (næste synk) — og så det hele i én synk: ingen fest igen.
// 2) Marie sætter en tredje bog på hylden og får "Stjernekigger". Bogen fjernes og hentes tilbage
//    med "Fortryd": ingen medalje igen.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { partyLog, watchParty } = require('./party-watch.cjs');
const { drain, nothingNew, shownSince, undoInNotice } = require('./party-steps.cjs');

// Samme bog i en ny version fra "tabletten": stemplet er altid nyere end det forrige.
function version(book, fields) {
  const at = new Date(Date.now() + version.tick++).toISOString();
  const next = { ...book, ...fields, updatedAt: at };
  return { book: next, operation: { operationId: randomUUID(), type: 'upsert', createdAt: at, book: next } };
}
version.tick = 0;

module.exports = {
  name: 'S56 celebrate-regain-shelf-remote',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const { demoOperations } = await helpers.importEsm('dev/demo.mjs');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    await helpers.devPost(server, 'seed', demoOperations);

    const { context, page, assertNoErrors } = await helpers.openPage(browser, { reducedMotion: 'no-preference' });
    cleanup(context);
    await watchParty(context);
    await page.goto(`${server.url}/?journey=2d`);
    await helpers.waitForSynced(page);
    await helpers.waitForTotal(page, expected.total);
    await page.locator('.party-layer').waitFor({ state: 'attached' });
    const sync = () => page.evaluate(() => dispatchEvent(new Event('online')));

    /* ---------- fra en anden enhed ---------- */
    const at = new Date().toISOString();
    let { book, operation } = version({ id: randomUUID(), title: 'Ringenes Herre', author: '', pages: 400, reader: 'jacob', emoji: '🤩', comment: '', date: at.slice(0, 10), createdAt: at, deletedAt: null }, {});
    await helpers.apiPost(server, operation);
    await sync();
    let total = expected.total + 400;
    await helpers.waitForTotal(page, total);
    await page.locator('.party-banner[data-mark="50"]').waitFor();
    await drain(helpers, page);
    assert.ok((await shownSince(page, 0)).includes('milestone:50'), 'HALVVEJS er vist');

    // Sletningen i én synk, fortrydelsen i den næste.
    let since = (await partyLog(page)).length;
    ({ book, operation } = version(book, { deletedAt: new Date().toISOString() }));
    await helpers.apiPost(server, operation);
    await sync();
    await helpers.waitForTotal(page, total - 400);
    ({ book, operation } = version(book, { deletedAt: null }));
    await helpers.apiPost(server, operation);
    await sync();
    await helpers.waitForTotal(page, total);
    total += await nothingNew(helpers, server, page, since, 'Lille bog');

    // Begge i samme synk.
    since = (await partyLog(page)).length;
    for (const deletedAt of [new Date().toISOString(), null]) {
      ({ book, operation } = version(book, { deletedAt }));
      await helpers.apiPost(server, operation);
    }
    total += await nothingNew(helpers, server, page, since, 'Lille bog to');
    await helpers.waitForTotal(page, total);

    /* ---------- hylden: "Stjernekigger" ---------- */
    await page.evaluate(() => { location.hash = '#shelf/marie'; });
    await helpers.waitForText(page, '.profile__name', 'Marie');
    since = (await partyLog(page)).length;
    const title = 'Momo';
    await page.click('.shelf-head > .btn');
    await page.locator('dialog[open] [name="title"]').fill(title);
    await page.locator('dialog[open]').getByRole('button', { name: 'Sæt på hylden' }).click();
    await helpers.waitForText(page, '#notice', `“${title}” står nu på Maries hylde.`);
    await drain(helpers, page);
    const medal = (await partyLog(page)).slice(since);
    assert.deepEqual(medal.map(entry => entry.what), ['badge']);
    assert.match(medal[0].text, /Stjernekigger/);

    since = (await partyLog(page)).length;
    await page.getByRole('button', { name: `Mere om ${title}` }).click();
    await page.locator('dialog[open]').getByRole('button', { name: '🗑️ Fjern fra hylden' }).click();
    await helpers.waitForText(page, '#notice', `“${title}” er fjernet fra hylden.`);
    await undoInNotice(page);
    await helpers.waitForText(page, '#notice', `“${title}” står på hylden igen.`);
    await nothingNew(helpers, server, page, since, 'Lille bog tre');
    assertNoErrors();
  }
};
