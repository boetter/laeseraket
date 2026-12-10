// S68: Familien runder 20.000 sider, og et barn trykker Esc, mens "MÅLET ER NÅET!" står: Esc springer
// frem til præmiekortet — og kortet bliver stående. Det samme tryk lukker det ikke igen (før lukkede
// tastens egen standardhandling den nye dialog efter et par millisekunder, og præmien var tabt).
// Heller ikke et dobbelttryk, eller et tryk lige når kortet har rejst sig, lukker det: først når
// gaven er pakket ud, lukker Esc kortet som enhver anden dialog.
// Først når familien lukker kortet, er præmien fejret: 100 i state.celebrated, intet skyldes, og en
// genindlæsning viser intet. Med og uden bevægelse.
const assert = require('node:assert/strict');
const { partyLog, prizeEvents, stateOf, watchParty, watchPrize } = require('./party-watch.cjs');
const { nothingNew, prizeFamily, prizeStillOwed } = require('./party-steps.cjs');

async function escapeToPrize({ browser, helpers, cleanup, port, reducedMotion }) {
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
  await page.locator('.party-headline').waitFor();
  assert.deepEqual(await prizeEvents(page), [], `${reducedMotion}: intet kort, mens overskriften står`);
  // Det, resten af siden hører af tasterne (lyttes til sidst, på vinduet).
  await page.evaluate(() => {
    window.__keys = [];
    addEventListener('keydown', event => window.__keys.push(event.key));
  });
  // Et barn trykker to gange lige efter hinanden …
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  // Kortet åbner — og står stadig, når familien trykker på det bagefter (og med bevægelse: når
  // låget er sprunget af gaven, lang tid efter tastetrykket).
  const card = page.locator('dialog.party-prize[open]');
  await card.waitFor();
  // … og en gang til, lige når kortet står der: gaven er ikke pakket ud endnu.
  await page.keyboard.press('Escape');
  await page.locator('.party-headline').waitFor({ state: 'detached' });
  if (reducedMotion !== 'reduce') await helpers.waitFor(page, () => window.__prizeEvents.includes('lid'));
  await card.getByRole('button', { name: 'Fejr videre 🎉' }).click();
  assert.deepEqual((await prizeEvents(page)).filter(event => event !== 'lid'), ['open'], `${reducedMotion}: kortet åbnede én gang og lukkede ikke`);
  assert.equal(await card.count(), 1, 'kortet står åbent');
  // Fejringen tog tasten: den nåede intet andet på siden.
  assert.deepEqual(await page.evaluate(() => window.__keys), [], `${reducedMotion}: Esc gjorde intet andet`);
  // Så længe kortet står, er præmien ikke fejret.
  await prizeStillOwed(helpers, page, reducedMotion);

  // Når gaven er pakket ud, lukker et nyt tryk på Esc kortet som enhver anden dialog: nu er præmien fejret.
  await page.locator('dialog.party-prize[open]:not(.party-fresh)').waitFor();
  await page.keyboard.press('Escape');
  await card.waitFor({ state: 'detached' });
  assert.deepEqual(await page.evaluate(() => window.__keys), ['Escape'], 'dialogens Esc er en almindelig tast');
  await helpers.waitUntil(async () => (await stateOf(helpers, page)).celebrated.includes(100), 'præmien blev aldrig husket som fejret');
  const { owed } = JSON.parse(await helpers.readStorage(page, 'familielaeseraket-ui-v1'));
  assert.deepEqual(owed, {}, `${reducedMotion}: intet skyldes`);
  assert.deepEqual((await partyLog(page)).map(entry => entry.what.split(' ')[0]), ['party-headline', 'party-prize']);

  // Genindlæs: intet at fejre — en nyhed fra en anden enhed kommer, og intet før den.
  await page.reload();
  await helpers.waitForSynced(page);
  await page.locator('.party-layer').waitFor({ state: 'attached' });
  total += await nothingNew(helpers, server, page, 2, 'Lille bog');
  assert.deepEqual(await prizeEvents(page), [], 'kortet kom ikke igen');
  assertNoErrors();
}

module.exports = {
  name: 'S68 celebrate-prize-escape',
  async run({ browser, port, helpers, cleanup }) {
    await escapeToPrize({ browser, helpers, cleanup, port, reducedMotion: 'reduce' });
    await escapeToPrize({ browser, helpers, cleanup, port: port + 1, reducedMotion: 'no-preference' });
  }
};
