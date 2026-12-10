// S70: Fanen lukkes, mens "MÅLET ER NÅET!" står. 1) Åbnes appen igen, kommer præmien — én gang.
// 2) Slettes bogen fra en anden enhed, før appen åbnes igen, holder målet ikke længere: ingen
// præmie, intet skyldes, og præmien er ikke husket som vist — så den kommer, når målet nås igen.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { partyLog, prefsOf, prizeEvents, stateOf, watchParty, watchPrize } = require('./party-watch.cjs');
const { closePrize, nothingNew, prizeFamily, prizeStillOwed } = require('./party-steps.cjs');

const TITLE = 'Den sidste bog';

// En ny fane i samme browser: samme lager, egne fejl.
async function openTab(context, helpers, server, total) {
  const page = await context.newPage();
  const errors = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  await page.goto(`${server.url}/?journey=2d`);
  await helpers.waitForSynced(page);
  await helpers.waitForTotal(page, total);
  await page.locator('.party-layer').waitFor({ state: 'attached' });
  return { page, assertNoErrors: () => assert.deepEqual(errors, [], `uventede fejl i browseren:\n${errors.join('\n')}`) };
}

// Bogen tager familien over 20.000; fanen lukkes, mens overskriften står. Bogen er nået frem til serveren.
async function closeDuringHeadline({ browser, helpers, cleanup, port }) {
  const { expected } = await helpers.importEsm('fixtures/family.js');
  const server = cleanup(await prizeFamily(helpers, port));
  const { context, page, assertNoErrors } = await helpers.openPage(browser);
  cleanup(context);
  await watchParty(context);
  await watchPrize(context);
  await page.goto(`${server.url}/?journey=2d`);
  await helpers.waitForSynced(page);
  const before = expected.total + 10_000;
  await helpers.waitForTotal(page, before);
  await page.locator('.party-layer').waitFor({ state: 'attached' });
  await helpers.addBook(page, { reader: 'jacob', title: TITLE, pages: 400 });
  await helpers.waitForTotal(page, before + 400);
  await helpers.waitUntil(() => helpers.serverOperations(server).some(operation => operation.book?.title === TITLE), 'bogen nåede aldrig serveren');
  await page.locator('.party-headline').waitFor();
  await prizeStillOwed(helpers, page, 'overskriften står');
  assertNoErrors();
  await page.close();
  return { server, context, before };
}

module.exports = {
  name: 'S70 celebrate-prize-closed-tab',
  async run({ browser, port, helpers, cleanup }) {
    /* ---------- 1) fanen åbnes igen: præmien kommer ---------- */
    {
      const { server, context, before } = await closeDuringHeadline({ browser, helpers, cleanup, port });
      const { page, assertNoErrors } = await openTab(context, helpers, server, before + 400);
      await page.locator('.party-headline').waitFor();
      await page.locator('dialog.party-prize[open]').waitFor();
      await closePrize(helpers, page);
      assert.deepEqual((await partyLog(page)).map(entry => entry.what.split(' ')[0]), ['party-headline', 'party-prize'], 'præmien én gang');
      await page.close();
      const next = await openTab(context, helpers, server, before + 400);
      await nothingNew(helpers, server, next.page, 0, 'Lille bog');
      assertNoErrors();
      next.assertNoErrors();
    }

    /* ---------- 2) bogen slettes fra en anden enhed, før fanen åbnes igen ---------- */
    {
      const { server, context, before } = await closeDuringHeadline({ browser, helpers, cleanup, port: port + 1 });
      const stored = helpers.serverOperations(server).filter(operation => operation.book?.title === TITLE).at(-1).book;
      const at = new Date(Math.max(Date.now(), Date.parse(stored.updatedAt) + 1)).toISOString();
      const book = { ...stored, deletedAt: at, updatedAt: at };
      await helpers.apiPost(server, { operationId: randomUUID(), type: 'upsert', createdAt: at, book });

      const { page, assertNoErrors } = await openTab(context, helpers, server, before);
      const extra = await nothingNew(helpers, server, page, 0, 'Lille bog');
      assert.deepEqual(await prizeEvents(page), [], 'ingen præmie');
      const prefs = await prefsOf(helpers, page);
      assert.deepEqual(prefs.owed, {}, 'intet skyldes');
      assert.equal(Object.hasOwn(prefs.lost || {}, 'milestone:100'), false, 'præmien er ikke husket som vist');
      assert.equal((await stateOf(helpers, page)).celebrated.includes(100), false);

      // Når målet nås for alvor, kommer præmien.
      await helpers.addBook(page, { reader: 'jacob', title: 'Den rigtige sidste bog', pages: 400 });
      await helpers.waitForTotal(page, before + extra + 400);
      await page.locator('dialog.party-prize[open]').waitFor();
      await closePrize(helpers, page);
      assertNoErrors();
    }
  }
};
