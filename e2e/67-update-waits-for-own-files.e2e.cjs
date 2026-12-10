// S67: En ny udgave tager først over, når siden er færdig med at hente sine egne dele. Beder en
// side om en fil i samme øjeblik, som den gamle service worker lukkes ned, lader Chromium nemlig
// den nye udgave vente i op til fem minutter.
// 1) Første besøg (uden service worker, så scenariet kan holde filer tilbage): mens 3D-scenens
//    filer hentes, er rumrejsen mærket data-fetching, og mærket forsvinder, når de er kommet.
//    Siden er først "færdig" (data-warm på <html>), når alle de øvrige visninger er hentet.
// 2) Med service worker: en side, der stadig henter, lader en ny udgave vente og bliver ikke
//    genindlæst; når den er færdig, skifter den af sig selv. Her sættes mærkerne i hånden, for
//    service workerens cache svarer hurtigere, end scenariet kan nå at se.
const assert = require('node:assert/strict');
const updates = require('./update-helpers.cjs');

const VIEWS = ['/src/ui/home.js', '/src/ui/shelf.js', '/src/ui/stats.js', '/src/ui/admin.js'];

// Holder en fil tilbage, til scenariet slipper den. asked: filen er blevet bedt om.
async function hold(page, pattern) {
  let release;
  const released = new Promise(resolve => { release = resolve; });
  let requested;
  const asked = new Promise(resolve => { requested = resolve; });
  await page.route(pattern, async route => {
    requested();
    await released;
    await route.continue();
  });
  return { asked, release };
}

const isWarm = page => page.evaluate(() => document.documentElement.hasAttribute('data-warm'));

// Sådan ser en side ud, der stadig henter: de øvrige visninger mangler, eller 3D-scenen er på vej.
const STILL_FETCHING = [
  {
    what: 'de øvrige visninger hentes endnu',
    mark: () => document.documentElement.removeAttribute('data-warm'),
    unmark: () => { document.documentElement.dataset.warm = ''; }
  },
  {
    what: '3D-scenens filer hentes',
    mark: () => { document.querySelector('#journey').dataset.fetching = ''; },
    unmark: () => { delete document.querySelector('#journey').dataset.fetching; }
  }
];

module.exports = {
  name: 'S67 update-waits-for-own-files',
  async run({ browser, port, helpers, cleanup }) {
    const { expected, familyOperations } = await helpers.importEsm('fixtures/family.js');
    const server = cleanup(await helpers.startServer(port, { seed: true, marked: true }));

    /* ---------- 1) mærkerne følger det, siden henter ---------- */
    {
      const { context, page, assertNoErrors } = await helpers.openPage(browser);
      cleanup(context);
      const scene = await hold(page, /\/src\/scene\/scene\.js$/);
      const admin = await hold(page, /\/src\/ui\/admin\.js$/);
      const fetched = new Set();
      page.on('requestfinished', request => fetched.add(new URL(request.url()).pathname));
      await page.goto(`${server.url}/`);
      await helpers.waitForTotal(page, expected.total);

      // Rumrejsen har bedt om 3D-scenen: mærket står på den, mens filen er på vej.
      await scene.asked;
      await helpers.waitFor(page, () => document.querySelector('#journey')?.hasAttribute('data-fetching'));
      // De øvrige visninger hentes i baggrunden; én af dem er endnu ikke kommet.
      await admin.asked;
      await helpers.waitUntil(() => ['/src/ui/shelf.js', '/src/ui/stats.js'].every(file => fetched.has(file)), 'boghylden og statistikken blev aldrig hentet i baggrunden');
      assert.equal(await isWarm(page), false, 'siden er ikke færdig, mens en visning stadig hentes');
      admin.release();
      await helpers.waitFor(page, () => document.documentElement.hasAttribute('data-warm'));
      for (const file of VIEWS) assert.ok(fetched.has(file), `${file} er hentet, før siden kalder sig færdig`);
      // Scenen er stadig på vej: rumrejsens mærke står der endnu, og forsvinder, når den er kommet.
      assert.equal(await page.locator('#journey[data-fetching]').count(), 1, 'rumrejsen er mærket, til scenens filer er kommet');
      assert.equal((await updates.pageInfo(page)).warm, false, 'scenarierne regner ikke siden for færdig endnu');
      scene.release();
      await page.waitForSelector('#journey canvas');
      assert.equal(await page.locator('[data-fetching]').count(), 0, 'mærket forsvinder, når scenen er hentet');
      await updates.waitForWarm(page);
      assertNoErrors();
    }

    /* ---------- 2) en side, der stadig henter, lader den nye udgave vente ---------- */
    {
      const { context, page, assertNoErrors } = await helpers.openPage(browser, { allow: helpers.NETWORK_DOWN, serviceWorkers: 'allow' });
      cleanup(context);
      await updates.countLoads(context);
      await page.goto(`${server.url}/`);
      await helpers.waitForSynced(page);
      await helpers.waitForTotal(page, expected.total);
      let current = await updates.waitForInstalled(page);
      const books = await updates.storedBooks(page);
      let loads = 1;

      for (const { what, mark, unmark } of STILL_FETCHING) {
        await page.evaluate(mark);
        const next = await updates.release(helpers, server);
        await updates.checkForUpdate(page);
        await helpers.waitUntil(async () => (await updates.workerInfo(page))?.waiting, `${what}: den nye udgave blev aldrig installeret`);
        await updates.waitForHeld(helpers, page);
        assert.equal(await updates.loads(page), loads, `${what}: siden blev ikke genindlæst`);
        assert.equal((await updates.pageInfo(page)).build, current, `${what}: siden kører stadig sin egen udgave`);
        assert.equal((await updates.workerInfo(page)).waiting, true, `${what}: den nye udgave har ikke taget over`);

        // Siden er færdig med at hente: nu skifter den af sig selv.
        await page.evaluate(unmark);
        current = await updates.waitForInstalled(page, next, `${what}: siden kom aldrig over på den nye udgave`);
        loads += 1;
        assert.equal(await updates.loads(page), loads, `${what}: én genindlæsning`);
        await updates.assertOwnModules(page, what);
        await helpers.waitForTotal(page, expected.total);
        assert.deepEqual(await updates.storedBooks(page), books, `${what}: bøgerne er præcis de samme`);
      }
      await helpers.waitForSynced(page);
      assert.equal(helpers.serverOperations(server).length, familyOperations.length, 'intet sendt to gange');
      assertNoErrors();
    }
  }
};
