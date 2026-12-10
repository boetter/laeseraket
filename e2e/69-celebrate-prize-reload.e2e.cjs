// S69: Præmien skyldes, til familien har lukket præmiekortet. Siden genindlæses (en iPad smider
// baggrundssider væk på samme måde) a) mens raketten flyver, b) mens "MÅLET ER NÅET!" står,
// c) mens kortet rejser sig (før låget er sprunget af gaven) og d) mens kortet står åbent. Hver gang
// spiller præmien igen fra overskriften, én gang, og først når kortet lukkes, får den gamle udgave
// 100 i state.celebrated. Genindlæses siden derefter, kommer intet.
const assert = require('node:assert/strict');
const { partyLog, prizeEvents, watchParty, watchPrize } = require('./party-watch.cjs');
const { closePrize, nothingNew, prizeFamily, prizeStillOwed } = require('./party-steps.cjs');

const MOMENTS = {
  async rocket(page) {
    assert.equal(await page.locator('.party-headline').count(), 0, 'raketten flyver stadig');
  },
  async headline(page) {
    await page.locator('.party-headline').waitFor();
  },
  async raising(page, helpers) {
    await page.locator('dialog.party-prize[open]').waitFor();
    assert.ok(!(await prizeEvents(page)).includes('lid'), 'kortet rejser sig stadig');
    await helpers.waitFor(page, () => !document.querySelector('.party-headline'));
  },
  async open(page, helpers) {
    await page.locator('dialog.party-prize[open]').waitFor();
    await helpers.waitFor(page, () => window.__prizeEvents.includes('lid'));
  }
};

async function reloadAt({ browser, helpers, cleanup, port, reducedMotion, moment }) {
  const { expected } = await helpers.importEsm('fixtures/family.js');
  const server = cleanup(await prizeFamily(helpers, port));
  const { context, page, assertNoErrors } = await helpers.openPage(browser, { reducedMotion });
  cleanup(context);
  await watchParty(context);
  await watchPrize(context);
  await page.goto(`${server.url}/?journey=2d`);
  await helpers.waitForSynced(page);
  let total = expected.total + 10_000;
  await helpers.waitForTotal(page, total);
  await page.locator('.party-layer').waitFor({ state: 'attached' });

  await helpers.addBook(page, { reader: 'jacob', title: 'Den sidste bog', pages: 400 });
  total += 400;
  await helpers.waitForTotal(page, total);
  await MOMENTS[moment](page, helpers);
  await prizeStillOwed(helpers, page, moment);
  await page.reload();
  await helpers.waitForSynced(page);
  await helpers.waitForTotal(page, total);

  // Efter genindlæsningen: overskriften, så kortet — og præmien skyldes, til kortet er lukket.
  await page.locator('.party-headline').waitFor();
  await page.locator('dialog.party-prize[open]').waitFor();
  await prizeStillOwed(helpers, page, `${moment}: kortet står igen`);
  await closePrize(helpers, page);
  const again = (await partyLog(page)).filter(entry => entry.life === 2).map(entry => entry.what.split(' ')[0]);
  assert.deepEqual(again, ['party-headline', 'party-prize'], `${moment}: præmien én gang efter genindlæsningen`);

  // Lukket af familien: næste genindlæsning viser intet.
  const since = (await partyLog(page)).length;
  await page.reload();
  await helpers.waitForSynced(page);
  await page.locator('.party-layer').waitFor({ state: 'attached' });
  await nothingNew(helpers, server, page, since, 'Lille bog');
  assert.deepEqual(await prizeEvents(page), [], `${moment}: kortet kom ikke igen`);
  assertNoErrors();
}

module.exports = {
  name: 'S69 celebrate-prize-reload',
  async run({ browser, port, helpers, cleanup }) {
    await reloadAt({ browser, helpers, cleanup, port, reducedMotion: 'reduce', moment: 'rocket' });
    await reloadAt({ browser, helpers, cleanup, port: port + 1, reducedMotion: 'reduce', moment: 'headline' });
    await reloadAt({ browser, helpers, cleanup, port: port + 2, reducedMotion: 'no-preference', moment: 'raising' });
    await reloadAt({ browser, helpers, cleanup, port: port + 3, reducedMotion: 'no-preference', moment: 'open' });
  }
};
