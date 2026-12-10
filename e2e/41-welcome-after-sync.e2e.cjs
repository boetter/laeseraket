// S41: En enhed, der sidst brugte den gamle app for nogle dage siden, har kun 20 af familiens 28
// bøger. Hilsenen om den nye udgave må aldrig sige "Alle jeres bøger er fløjet med: 20 bøger" —
// den venter på familiens fælles logbog, og kommer logbogen ikke, siger den ærligt hvorfor.
const assert = require('node:assert/strict');

module.exports = {
  name: 'S41 welcome-after-sync',
  async run({ browser, port, helpers, cleanup }) {
    const { KEYS, fmt } = helpers;
    const { expected, familyState } = await helpers.importEsm('fixtures/family.js');
    const { demoOperations } = await helpers.importEsm('dev/demo.mjs');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    await helpers.devPost(server, 'seed', demoOperations);

    // De 20 ældste bøger, gemt sådan som den gamle app gemte dem.
    const live = familyState.books.filter(book => !book.deletedAt).sort((a, b) => a.date.localeCompare(b.date));
    const old = live.slice(0, 20);
    const oldTotal = old.reduce((sum, book) => sum + book.pages, 0);
    const oldState = JSON.stringify({ books: old, prize: familyState.prize, celebrated: [25], muted: false });
    const everything = `Alle jeres bøger er fløjet med: ${expected.bookCount} bøger og ${fmt(expected.total)} sider.`;

    async function open(label, { allow = [] } = {}) {
      const opened = await helpers.openPage(browser, { allow });
      cleanup(opened.context);
      // Hold øje med hver tekst, hilsenen nogensinde har vist.
      await opened.context.addInitScript(() => {
        window.__leads = [];
        new MutationObserver(() => {
          const text = document.querySelector('dialog.sheet--welcome .sheet__lead')?.textContent;
          if (text && window.__leads.at(-1) !== text) window.__leads.push(text);
        }).observe(document, { childList: true, subtree: true, characterData: true });
      });
      await helpers.primeStorage(opened.page, server.url, { [KEYS.state]: oldState });
      await opened.page.goto(`${server.url}/?journey=2d`);
      const welcome = opened.page.locator('dialog.sheet--welcome');
      await welcome.waitFor();
      return { ...opened, welcome, leads: () => opened.page.evaluate(() => window.__leads), label };
    }

    // 1) Familiens logbog er langsom (2,5 s): hilsenen venter og viser alle 28 bøger.
    await helpers.devPost(server, 'delay', { ms: 2_500 });
    const slow = await open('langsom');
    assert.deepEqual(await slow.leads(), [everything], 'hilsenen viste aldrig et for lavt tal');
    assert.ok(await slow.page.evaluate(() => document.querySelector('#sync').classList.contains('ok')), 'logbogen var hentet, før hilsenen kom');
    await slow.welcome.getByRole('button', { name: /Flyv videre/ }).click();
    await slow.welcome.waitFor({ state: 'detached' });
    await helpers.waitForTotal(slow.page, expected.total);
    slow.assertNoErrors();

    // 2) Logbogen er meget langsom (8 s): efter ca. 4 s kommer hilsenen med denne enheds tal og
    //    siger det — og når logbogen kommer, skifter teksten til hele familiens tal.
    await helpers.devPost(server, 'delay', { ms: 8_000 });
    const slower = await open('meget langsom');
    const local = `På denne enhed ligger 20 bøger og ${fmt(oldTotal)} sider. Familiens fælles logbog bliver hentet, så snart der er forbindelse.`;
    assert.equal(await slower.welcome.locator('.sheet__lead').textContent(), local);
    await helpers.waitForText(slower.page, 'dialog.sheet--welcome .sheet__lead', everything);
    // Undervejs kan teksten et øjeblik sige "På denne enhed ligger 28 bøger" (bøgerne er flettet
    // ind, lige før synkroniseringen melder færdig). Det er sandt; det må bare aldrig påstå, at
    // alle bøger er med, med for få bøger.
    const leads = await slower.leads();
    assert.equal(leads[0], local);
    assert.equal(leads.at(-1), everything);
    assert.deepEqual(leads.filter(text => text.startsWith('Alle jeres bøger')), [everything]);
    await helpers.devPost(server, 'delay', { ms: 0 });
    slower.assertNoErrors();

    // 3) Ingen forbindelse til logbogen: hilsenen kommer, så snart forsøget er mislykkedes, og siger hvorfor.
    await helpers.devPost(server, 'fail', { target: 'operations', status: 'offline', count: 20 });
    await helpers.devPost(server, 'fail', { target: 'state', status: 'offline', count: 20 });
    const offline = await open('offline', { allow: helpers.NETWORK_DOWN });
    assert.deepEqual(await offline.leads(), [local]);
    assert.equal(await offline.page.evaluate(() => document.querySelector('#sync').classList.contains('offline')), true);
    // Bøgerne på enheden er urørte.
    const stored = JSON.parse(await helpers.readStorage(offline.page, KEYS.state));
    assert.equal(stored.books.filter(book => !book.deletedAt).length, 20);
    offline.assertNoErrors();
  }
};
