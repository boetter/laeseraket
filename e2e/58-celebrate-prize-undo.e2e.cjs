// S58: Familien står ved 19.673 sider, og Marie taster en bog, der tager dem over 20.000 — en
// tastefejl. Med og uden bevægelse får hun samme tid til "Fortryd", før præmiekortet lægger sig
// over siden: først venter festen på raketten, så står overskriften alene (uden bevægelse helt
// stille). "Fortryd" kan trykkes imens, og kortet kommer aldrig. Den rigtige bog åbner kortet én gang.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PARTY, fillBook, partyLog, stateOf, watchParty } = require('./party-watch.cjs');
const { nothingNew, undoInNotice } = require('./party-steps.cjs');

const visibleTotal = state => state.books.filter(book => !book.deletedAt).reduce((sum, book) => sum + book.pages, 0);
const cards = log => log.filter(entry => entry.what.startsWith('party-prize'));

async function family(helpers, port) {
  const { demoOperations } = await helpers.importEsm('dev/demo.mjs');
  const server = await helpers.startServer(port, { seed: true });
  // To store bøger, før enheden åbner: 19.673 sider, og ingen fest ved opstart.
  const big = ['hugo', 'jacob'].map(reader => {
    const at = '2026-12-01T10:00:00.000Z';
    const book = { id: randomUUID(), title: `Stor bog til ${reader}`, author: '', pages: 5000, reader, emoji: '🤩', comment: '', date: '2026-12-01', createdAt: at, updatedAt: at, deletedAt: null };
    return { operationId: randomUUID(), type: 'upsert', createdAt: at, book };
  });
  await helpers.devPost(server, 'seed', [...demoOperations, ...big]);
  return server;
}

async function prizeWithUndo({ browser, helpers, cleanup, port, reducedMotion }) {
  const { expected } = await helpers.importEsm('fixtures/family.js');
  const server = cleanup(await family(helpers, port));
  const { context, page, assertNoErrors } = await helpers.openPage(browser, { reducedMotion });
  cleanup(context);
  await watchParty(context);
  await page.goto(`${server.url}/?journey=2d`);
  await helpers.waitForSynced(page);
  let total = expected.total + 10_000;
  await helpers.waitForTotal(page, total);
  await page.locator('.party-layer').waitFor({ state: 'attached' });
  assert.equal(await page.locator(PARTY).count(), 0, 'intet at fejre ved opstart');

  // Tastefejlen: først kommer overskriften alene — intet kort, ingen mørk baggrund.
  await fillBook(page, { reader: 'marie', title: 'Tastefejl', pages: 400 });
  await page.click('.add__submit');
  await helpers.waitForTotal(page, total + 400);
  const headline = page.locator('.party-headline');
  await headline.waitFor();
  assert.equal(await page.locator('dialog.party-prize').count(), 0, `${reducedMotion}: intet kort endnu`);
  if (reducedMotion === 'reduce') assert.ok(await headline.evaluate(node => node.classList.contains('party-calm')), 'overskriften står stille');
  // "Fortryd" kan trykkes, mens overskriften står: den forsvinder, og kortet kommer aldrig.
  await undoInNotice(page);
  await helpers.waitForTotal(page, total);
  await headline.waitFor({ state: 'detached', timeout: 5_000 });
  total += await nothingNew(helpers, server, page, 1, 'Lille bog');
  assert.deepEqual(cards(await partyLog(page)), [], `${reducedMotion}: kortet åbnede aldrig`);
  assert.equal((await stateOf(helpers, page)).celebrated.includes(100), false, 'præmien er ikke husket som fejret');

  // Den rigtige bog: kortet kommer — én gang.
  await helpers.addBook(page, { reader: 'marie', title: 'Rigtig bog', pages: 400 });
  await helpers.waitForTotal(page, total + 400);
  const card = page.locator('dialog.party-prize[open]');
  await card.waitFor();
  assert.equal(cards(await partyLog(page)).length, 1, `${reducedMotion}: kortet én gang`);
  // Præmien er først fejret, når familien har lukket kortet (se S68 og S69).
  assert.equal((await stateOf(helpers, page)).celebrated.includes(100), false, 'præmien er ikke husket, mens kortet står');
  // Esc lukker kortet, når gaven er pakket ud (se S68).
  await page.locator('dialog.party-prize[open]:not(.party-fresh)').waitFor();
  await page.keyboard.press('Escape');
  await card.waitFor({ state: 'detached' });
  await helpers.waitUntil(async () => (await stateOf(helpers, page)).celebrated.includes(100), 'præmien blev aldrig husket, da kortet blev lukket');
  assert.equal(visibleTotal(await stateOf(helpers, page)), total + 400);
  assertNoErrors();
}

module.exports = {
  name: 'S58 celebrate-prize-undo',
  async run({ browser, port, helpers, cleanup }) {
    await prizeWithUndo({ browser, helpers, cleanup, port, reducedMotion: 'reduce' });
    await prizeWithUndo({ browser, helpers, cleanup, port: port + 1, reducedMotion: 'no-preference' });
  }
};
