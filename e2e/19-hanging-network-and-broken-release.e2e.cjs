// S19: Når nettet hænger, og når en udgave ikke kan starte.
// 1) Forbindelsen svarer aldrig (dårligt wi-fi, et tog): hele appen ligger i cachen, så den åbner
//    alligevel med det samme, og familiens tal står der.
// 2) En udgave, der ikke kan starte (hovedmodulet kaster), bliver lagt op og tager over. Barnet ser
//    en venlig besked med "Prøv igen" i stedet for en tom side. Den rettede udgave lægges op, og
//    "Prøv igen" lander på den. Bøgerne er præcis de samme hele vejen.
const assert = require('node:assert/strict');
const updates = require('./update-helpers.cjs');

// Den ødelagte udgave kaster med vilje (dev-serverens /__dev/release med broken).
const ON_PURPOSE = /gjort i stykker med vilje/;
// Synkroniseringen, der hang i del 1, er stadig i gang, når siden genindlæses. WebKit melder et
// kald, som en genindlæsning afbryder, som en fejl ("… due to access control checks").
const CANCELLED = /\/api\/state due to access control checks/;

module.exports = {
  name: 'S19 hanging-network-and-broken-release',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const server = cleanup(await helpers.startServer(port, { seed: true, marked: true }));
    const { context, page, errors } = await helpers.openPage(browser, { allow: [...helpers.NETWORK_DOWN, ON_PURPOSE, CANCELLED], serviceWorkers: 'allow' });
    cleanup(context);
    await updates.countLoads(context);

    await page.goto(`${server.url}/`);
    await helpers.waitForSynced(page);
    await helpers.waitForTotal(page, expected.total);
    const first = await updates.waitForInstalled(page);
    const books = await updates.storedBooks(page);

    // 1) Ingen statisk fil og intet API-kald får nogensinde svar.
    await helpers.devPost(server, 'fail', { path: '/*', status: 'hang', count: 'always' });
    await helpers.devPost(server, 'delay', { ms: 60_000 });
    await page.reload({ waitUntil: 'commit' });
    await helpers.waitForTotal(page, expected.total);
    await page.waitForSelector('.add__submit');
    assert.equal((await updates.pageInfo(page)).started, true);
    assert.equal((await updates.pageInfo(page)).build, first);
    assert.equal(await page.locator('.boot-failure').count(), 0);
    await helpers.devPost(server, 'heal');
    await helpers.devPost(server, 'delay', { ms: 0 });

    // 2) En udgave, der ikke kan starte, bliver lagt op og tager over.
    const broken = await updates.release(helpers, server, ['/src/ui/main.js']);
    await updates.checkForUpdate(page);
    await helpers.waitForText(page, '#home', 'Raketten kunne ikke starte');
    await helpers.waitForText(page, '#home', 'Jeres bøger er ikke væk — de ligger trygt gemt.');
    const info = await updates.pageInfo(page);
    assert.equal(info.build, broken);
    assert.equal(info.started, false);
    await updates.assertOwnModules(page, 'den ødelagte udgave');
    assert.deepEqual(await updates.storedBooks(page), books, 'den ødelagte udgave rørte ikke bøgerne');

    // Den rettede udgave lægges op; "Prøv igen" henter den og lander på den.
    const fixed = await updates.release(helpers, server);
    const loadsBefore = await updates.loads(page);
    await page.getByRole('button', { name: 'Prøv igen' }).click();
    await updates.waitForInstalled(page, fixed, '"Prøv igen" landede aldrig på den rettede udgave');
    assert.equal(await updates.loads(page), loadsBefore + 1, 'én genindlæsning');
    await updates.assertOwnModules(page, 'den rettede udgave');
    await helpers.waitForTotal(page, expected.total);
    await helpers.waitForSynced(page);
    assert.deepEqual(await updates.storedBooks(page), books, 'bøgerne er præcis de samme');
    assert.equal(await page.locator('.boot-failure').count(), 0);

    // Den eneste fejl i browseren er den, udgaven kastede med vilje.
    const unexpected = errors.filter(error => !ON_PURPOSE.test(error) && !CANCELLED.test(error));
    assert.deepEqual(unexpected, [], `uventede fejl i browseren:\n${unexpected.join('\n')}`);
    assert.ok(errors.some(error => ON_PURPOSE.test(error)), 'den ødelagte udgave kastede');
  }
};
