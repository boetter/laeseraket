// S71: Alfred har 329 sider og taster en bog på 3.500 sider — en tastefejl, der løfter ham fem trin
// på én gang, til Galaksekaptajn. Fejringen af det højeste trin står også for de trin, der blev
// sprunget over. a) "Fortryd", mens raketten flyver, og b) "Fortryd", mens rangen står på skærmen:
// den rigtige bog på 350 sider fejres med "Alfred er steget i rang: Månepilot". c) Rettet med
// "Redigér" til 350 sider: Månepilot fejres i stedet — og "Tyk bog", der stadig holder, får sin egen
// fejring i stedet for at gemme sig i "… og 1 bedrift mere". d) Rettet fra en anden enhed, mens
// Galaksekaptajn står på skærmen: den trækkes tilbage, og Månepilot kommer.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { partyLog, watchParty } = require('./party-watch.cjs');
const { drain, editPages, shownSince, undoInNotice } = require('./party-steps.cjs');

const TYPO = 'Tastefejl';
const rankAct = page => page.locator('.party-spotlight[data-kind="rank"], .party-toast[data-kind="rank"]');
const texts = async (page, since) => (await partyLog(page)).slice(since).map(entry => `${entry.what}: ${entry.text}`);

// hold: fra lige før tastefejlen holdes sidens kald til serveren tilbage, til release() kaldes — så
// bestemmer scenariet selv, hvornår siden hører fra familiens andre enheder.
async function start({ browser, helpers, cleanup, port, reducedMotion, hold = false }) {
  const { expected } = await helpers.importEsm('fixtures/family.js');
  const { demoOperations } = await helpers.importEsm('dev/demo.mjs');
  const server = cleanup(await helpers.startServer(port, { seed: true }));
  await helpers.devPost(server, 'seed', demoOperations);
  const { context, page, assertNoErrors } = await helpers.openPage(browser, { reducedMotion });
  cleanup(context);
  await watchParty(context);
  await page.goto(`${server.url}/?journey=2d`);
  await helpers.waitForSynced(page);
  await helpers.waitForTotal(page, expected.total);
  await page.locator('.party-layer').waitFor({ state: 'attached' });
  let release = () => {};
  if (hold) {
    const held = new Promise(resolve => { release = resolve; });
    await page.route(/\/api\//, async route => {
      await held;
      await route.continue().catch(() => {});
    });
  }
  await helpers.addBook(page, { reader: 'alfred', title: TYPO, pages: 3500 });
  await helpers.waitForTotal(page, expected.total + 3500);
  return { server, page, assertNoErrors, total: expected.total, release };
}

// Fortryd, og så den rigtige bog: Månepilot fejres.
async function undoThenReal(helpers, page, total, label) {
  await undoInNotice(page);
  await helpers.waitForTotal(page, total);
  await drain(helpers, page);
  const since = (await partyLog(page)).length;
  await helpers.addBook(page, { reader: 'alfred', title: 'Den rigtige bog', pages: 350 });
  await helpers.waitForTotal(page, total + 350);
  await drain(helpers, page);
  const shown = await texts(page, since);
  assert.ok(shown.some(text => text.startsWith('rank:') && text.includes('Månepilot')), `${label}: Månepilot fejres: ${JSON.stringify(shown)}`);
}

module.exports = {
  name: 'S71 celebrate-rank-after-typo',
  async run({ browser, port, helpers, cleanup }) {
    /* ---------- a) Fortryd, mens raketten flyver ---------- */
    {
      const { page, assertNoErrors, total } = await start({ browser, helpers, cleanup, port, reducedMotion: 'no-preference' });
      assert.equal(await page.locator('.party-banner').count(), 0, 'raketten flyver stadig');
      await undoThenReal(helpers, page, total, 'a');
      assertNoErrors();
    }

    /* ---------- b) Fortryd, mens rangen står på skærmen ---------- */
    {
      const { page, assertNoErrors, total } = await start({ browser, helpers, cleanup, port: port + 1, reducedMotion: 'reduce' });
      await page.locator('.party-banner').waitFor();
      await page.evaluate(() => {
        window.__keys = [];
        addEventListener('keydown', event => window.__keys.push(event.key));
      });
      await page.keyboard.press('Escape');
      await rankAct(page).waitFor();
      assert.deepEqual(await page.evaluate(() => window.__keys), [], 'b: banneret tog Esc, og tasten gjorde intet andet');
      assert.match(await rankAct(page).textContent(), /Galaksekaptajn/);
      await undoThenReal(helpers, page, total, 'b');
      assertNoErrors();
    }

    /* ---------- c) rettet med "Redigér", mens HALVVEJS står ---------- */
    {
      const { page, assertNoErrors, total } = await start({ browser, helpers, cleanup, port: port + 2, reducedMotion: 'no-preference' });
      const since = (await partyLog(page)).length;
      await page.locator('.party-banner').waitFor();
      await editPages(page, TYPO, 350);
      await helpers.waitForTotal(page, total + 350);
      await drain(helpers, page);
      const shown = await texts(page, since);
      assert.ok(shown.some(text => text.startsWith('rank:') && text.includes('Månepilot')), `c: Månepilot fejres: ${JSON.stringify(shown)}`);
      assert.ok(!shown.some(text => text.includes('Galaksekaptajn')), 'c: tastefejlens rang kommer aldrig');
      assert.ok(shown.some(text => text.startsWith('badge:') && text.includes('Tyk bog')), `c: "Tyk bog" får sin egen fejring: ${JSON.stringify(shown)}`);
      assert.ok(!(await shownSince(page, since)).includes('more'), 'c: ingen "… og 1 bedrift mere"');
      assertNoErrors();
    }

    /* ---------- d) rettet fra en anden enhed, mens Galaksekaptajn står på skærmen ---------- */
    {
      // Rettelsen fra den anden enhed må først nå denne, når Galaksekaptajn står på skærmen. Siden
      // synkroniserer også af sig selv (når bogen er tastet, og når banneret er vist og milepælen
      // skrives), så dens kald til serveren holdes tilbage fra før tastefejlen og slippes fri bagefter.
      const { server, page, assertNoErrors, total, release } = await start({ browser, helpers, cleanup, port: port + 3, reducedMotion: 'reduce', hold: true });
      const stored = JSON.parse(await helpers.readStorage(page, helpers.KEYS.state)).books.find(book => book.title === TYPO);
      const at = new Date(Math.max(Date.now(), Date.parse(stored.updatedAt) + 1)).toISOString();
      await helpers.apiPost(server, { operationId: randomUUID(), type: 'upsert', createdAt: at, book: { ...stored, pages: 350, updatedAt: at } });
      await page.locator('.party-banner').waitFor();
      await page.keyboard.press('Escape');
      await rankAct(page).waitFor();
      assert.match(await rankAct(page).textContent(), /Galaksekaptajn/);
      const since = (await partyLog(page)).length;
      release();
      await page.evaluate(() => dispatchEvent(new Event('online')));
      await helpers.waitForTotal(page, total + 350);
      await drain(helpers, page);
      const shown = await texts(page, since);
      assert.ok(shown[0]?.startsWith('rank:') && shown[0].includes('Månepilot'), `d: Månepilot kommer lige efter: ${JSON.stringify(shown)}`);
      assert.ok(shown.some(text => text.startsWith('badge:') && text.includes('Tyk bog')), `d: "Tyk bog" får sin egen fejring: ${JSON.stringify(shown)}`);
      assert.ok(!shown.some(text => /1\.000 sider|2\.500 sider|Galaksekaptajn|bedrift mere/.test(text)), `d: intet fra tastefejlen: ${JSON.stringify(shown)}`);
      assertNoErrors();
    }
  }
};
