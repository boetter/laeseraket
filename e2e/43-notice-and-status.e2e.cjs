// S43: Beskeden nederst og statuslinjen.
//  1) Nyt fra familien skubber ikke barnets "Fortryd" væk: nyheden venter, til knappen er væk.
//  2) Ctrl+Z fortryder, mens beskeden står der; og forsvinder beskeden med fokus i, får
//     visningens overskrift fokus — ikke <body>.
//  3) Statuslinjen læses ikke op ved hver gemning, kun når ændringer venter, fordi enheden er offline.
//  4) Fuldt lager: statuslinjen siger det med almindelige ord i stedet for "synkroniseret".
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

function remoteBook(fields) {
  const at = new Date().toISOString();
  const book = { id: randomUUID(), author: '', emoji: '🤩', comment: '', date: '2026-08-20', createdAt: at, updatedAt: at, deletedAt: null, ...fields };
  return { operationId: randomUUID(), type: 'upsert', createdAt: at, book };
}

const stateOf = async (helpers, page) => JSON.parse(await helpers.readStorage(page, helpers.KEYS.state));
const totalOf = state => state.books.filter(book => !book.deletedAt).reduce((sum, book) => sum + book.pages, 0);

module.exports = {
  name: 'S43 notice-and-status',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const { demoOperations } = await helpers.importEsm('dev/demo.mjs');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    await helpers.devPost(server, 'seed', demoOperations);
    // Offline og fuldt lager fremprovokeres her med vilje; browseren og datalaget skriver det i konsollen.
    const { context, page, assertNoErrors } = await helpers.openPage(browser, { allow: [...helpers.NETWORK_DOWN, /QuotaExceededError/] });
    cleanup(context);
    // Hver tekst, beskeden nederst har vist, med tidspunktet den kom.
    await context.addInitScript(() => {
      window.__notices = [];
      new MutationObserver(() => {
        const text = document.querySelector('#notice')?.textContent || '';
        if (window.__notices.at(-1)?.text !== text) window.__notices.push({ text, at: performance.now() });
      }).observe(document, { childList: true, subtree: true, characterData: true });
    });
    await page.goto(`${server.url}/?journey=2d`);
    await helpers.waitForSynced(page);
    await helpers.waitForTotal(page, expected.total);
    await page.locator('.party-layer').waitFor({ state: 'attached' });

    // 1) Marie (på iPad'en) har lige gemt en bog; Hugo gemmer sin — og samme synk henter hendes.
    await helpers.apiPost(server, remoteBook({ title: 'Bog fra iPad', pages: 5, reader: 'jacob' }));
    await helpers.addBook(page, { reader: 'hugo', title: 'Min egen bog', pages: 30 });
    await page.mouse.move(5, 5);
    await helpers.waitForText(page, '#notice', 'Jacob har læst “Bog fra iPad”');
    const notices = await page.evaluate(() => window.__notices);
    const added = notices.find(entry => entry.text === '“Min egen bog” er tilføjet.Fortryd');
    const news = notices.find(entry => entry.text.includes('Bog fra iPad'));
    assert.ok(added, `"Fortryd" blev vist: ${JSON.stringify(notices)}`);
    assert.ok(news.at - added.at >= 8_500, `"Fortryd" stod i ${Math.round(news.at - added.at)} ms, før nyheden kom`);
    const total = expected.total + 35;
    await helpers.waitForTotal(page, total);

    // 2) På Data-siden henter et barn "Tastet forkert" (999 sider) op af papirkurven og fortryder med Ctrl+Z.
    await page.click('a.tab[data-view="admin"]');
    const restore = page.getByRole('button', { name: 'Gendan: Tastet forkert' });
    await restore.click();
    const undoButton = page.locator('#notice button', { hasText: 'Fortryd' });
    await undoButton.waitFor();
    assert.equal(await undoButton.getAttribute('aria-keyshortcuts'), 'Control+Z Meta+Z');
    await helpers.waitUntil(async () => totalOf(await stateOf(helpers, page)) === total + 999, 'bogen kom ikke tilbage');
    await page.keyboard.press('Control+z');
    await helpers.waitForText(page, '#notice', '“Tastet forkert” ligger i papirkurven igen.');
    assert.equal(totalOf(await stateOf(helpers, page)), total, 'Ctrl+Z lagde bogen tilbage i papirkurven');
    // Fejringen af 10.000 sider holdt ikke længere og er væk igen.
    await page.locator('.party-banner').waitFor({ state: 'detached' });

    // Fokus på "Fortryd", og beskeden forsvinder (her ved et tryk): fokus lander på overskriften.
    await restore.click();
    await undoButton.waitFor();
    await undoButton.focus();
    await page.keyboard.press('Enter');
    await helpers.waitForText(page, '#notice', 'ligger i papirkurven igen.');
    const focused = await page.evaluate(() => ({ tag: document.activeElement?.tagName, view: document.activeElement?.closest('.view')?.id }));
    assert.deepEqual(focused, { tag: 'H2', view: 'admin' }, 'fokus står på Data-sidens overskrift');

    // 3) Statuslinjen er ikke et live-område; kun "offline med ændringer, der venter" siges højt.
    assert.deepEqual(await page.evaluate(() => [document.querySelector('#sync').getAttribute('role'), document.querySelector('#sync').getAttribute('aria-live')]), [null, null]);
    const speaker = page.locator('body > p.sr-only[role="status"]');
    assert.equal(await speaker.textContent(), '', 'de mange "synkroniseret"-beskeder blev ikke læst op');
    await page.click('a.tab[data-view="home"]');
    await context.setOffline(true);
    await page.evaluate(() => dispatchEvent(new Event('offline')));
    await helpers.addBook(page, { reader: 'marie', title: 'Bog uden net', pages: 12 });
    await helpers.waitForText(page, 'body > p.sr-only[role="status"]', 'Offline · 1 ændring afventer synkronisering · alt er gemt på denne enhed');
    await context.setOffline(false);
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await helpers.waitForSynced(page);

    // 4) Fuldt lager: det, synken henter, vises — og statuslinjen siger, at det ikke kan gemmes her.
    await helpers.apiPost(server, remoteBook({ title: 'Fra anden enhed', pages: 7, reader: 'jacob' }));
    await page.evaluate(() => {
      const original = Storage.prototype.setItem;
      window.__unfill = () => { Storage.prototype.setItem = original; };
      Storage.prototype.setItem = function setItem() { throw new DOMException('Lageret er fuldt', 'QuotaExceededError'); };
      dispatchEvent(new Event('online'));
    });
    await helpers.waitForText(page, '#sync', 'Enhedens lager er fuldt — nye bøger vises, men kan ikke gemmes på denne enhed');
    await helpers.waitForTotal(page, total + 12 + 7);
    await page.evaluate(() => window.__unfill());
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await helpers.waitForText(page, '#sync', 'Familiens fælles logbog er synkroniseret');
    assertNoErrors();
  }
};
