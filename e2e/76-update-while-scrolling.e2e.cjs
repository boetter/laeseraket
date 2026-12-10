// S76: Rolige hænder. Et barn scroller op og ned i logbogen, da en ny udgave kommer. Siden må ikke
// trækkes væk under fingrene: den nye udgave venter, så længe der scrolles — og når barnet holder
// op, skifter siden af sig selv. Bøgerne er præcis de samme bagefter.
const assert = require('node:assert/strict');
const updates = require('./update-helpers.cjs');

// Så tit scrolles der. Langt under de 4 sekunders ro, en ny udgave venter på.
const EVERY = 250;
// Så mange gange skal siden have set efter og holdt igen, mens barnet scroller. Den ser efter hvert
// 3. sekund: det er længere, end den ellers ville have ventet (4 sekunders ro).
const REFUSALS = 3;

// Et barn, der scroller logbogen ned og op igen, til stop() kaldes. Scrollningen drives af sidens
// eget ur og ikke af testens: på en travl maskine kan der gå sekunder mellem to kommandoer fra
// testen, og så har siden med rette haft ro. Browseren sender selv scroll-hændelserne, som når et
// barn swiper. Siden måler også den længste pause, den selv har set mellem to af dem.
async function keepScrolling(page, helpers) {
  const room = await page.evaluate(() => document.scrollingElement.scrollHeight - innerHeight);
  assert.ok(room > 600, `siden kan kun scrolles ${room} px`);
  await page.evaluate(every => {
    const child = { turns: 0, longest: 0, last: 0, direction: 1 };
    addEventListener('scroll', () => {
      const now = performance.now();
      if (child.turns) child.longest = Math.max(child.longest, now - child.last);
      child.last = now;
      child.turns += 1;
    }, true);
    // Hele vejen ned og op igen: et skridt, der går den modsatte vej af det forrige, ville kunne
    // ophæve det, før browseren når at tegne, og så sendes der ingen hændelse.
    child.timer = setInterval(() => {
      const { scrollTop, scrollHeight } = document.scrollingElement;
      if (scrollTop + innerHeight >= scrollHeight - 1) child.direction = -1;
      if (scrollTop <= 0) child.direction = 1;
      scrollBy(0, child.direction * 120);
    }, every);
    window.__child = child;
  }, EVERY);
  // Siden har set barnet scrolle, før noget andet sker.
  await helpers.waitFor(page, () => window.__child.turns >= 2);
  return {
    seen: () => page.evaluate(() => ({ turns: window.__child.turns, longest: Math.round(window.__child.longest) })),
    stop: () => page.evaluate(() => clearInterval(window.__child.timer))
  };
}

module.exports = {
  name: 'S76 update-while-scrolling',
  async run({ browser, port, helpers, cleanup }) {
    const { expected, familyOperations } = await helpers.importEsm('fixtures/family.js');
    const server = cleanup(await helpers.startServer(port, { seed: true, marked: true }));
    const { context, page, assertNoErrors } = await helpers.openPage(browser, { allow: helpers.NETWORK_DOWN, serviceWorkers: 'allow', viewport: { width: 1280, height: 700 } });
    cleanup(context);
    await updates.countLoads(context);

    await page.goto(`${server.url}/`);
    await helpers.waitForSynced(page);
    await helpers.waitForTotal(page, expected.total);
    const first = await updates.waitForInstalled(page);
    const books = await updates.storedBooks(page);
    await page.waitForSelector('#book-log .entry');

    // Barnet scroller, og imens kommer en ny udgave og bliver installeret.
    const child = await keepScrolling(page, helpers);
    const second = await updates.release(helpers, server);
    await updates.checkForUpdate(page);
    // (Eller siden blev trukket væk med det samme: det fanges lige nedenfor.)
    await helpers.waitUntil(async () => (await updates.workerInfo(page))?.waiting || (await updates.loads(page)) > 1, 'den nye udgave blev aldrig installeret');
    assert.equal(await updates.loads(page), 1, 'siden blev trukket væk under scrollningen');
    // Siden ser efter igen og igen og holder igen hver gang, så længe barnet scroller.
    const before = Number(await page.evaluate(() => document.documentElement.dataset.updateHeld || 0));
    await helpers.waitFor(page, count => document.documentElement.dataset.update === 'held'
      && Number(document.documentElement.dataset.updateHeld) >= count, before + REFUSALS).catch(async error => {
      throw new Error(`siden holdt ikke igen, mens barnet scrollede (indlæst ${await updates.loads(page)} gange): ${error.message} — ${JSON.stringify(await child.seen().catch(() => null))} ${JSON.stringify(await updates.diagnose(page))}`);
    });
    const seen = await child.seen();
    assert.ok(seen.longest < 4000, `barnet holdt pause i ${seen.longest} ms: så må siden gerne skifte`);
    assert.equal(await updates.loads(page), 1, 'siden blev trukket væk under scrollningen');
    assert.equal((await updates.pageInfo(page)).build, first);
    assert.equal((await updates.workerInfo(page)).waiting, true, 'den nye udgave har ikke taget over');

    // Barnet holder op: efter et øjeblik i ro skifter siden af sig selv.
    await child.stop();
    await updates.waitForInstalled(page, second, 'siden skiftede aldrig, efter at scrollningen holdt op');
    assert.equal(await updates.loads(page), 2, 'én genindlæsning');
    await updates.assertOwnModules(page, 'den nye udgave');
    await helpers.waitForTotal(page, expected.total);
    await helpers.waitForSynced(page);
    assert.deepEqual(await updates.storedBooks(page), books, 'bøgerne er præcis de samme');
    assert.equal(helpers.serverOperations(server).length, familyOperations.length, 'intet sendt to gange');
    assertNoErrors();
  }
};
