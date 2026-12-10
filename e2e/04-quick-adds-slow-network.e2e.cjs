// S4: To hurtige tilføjelser på et langsomt net — ingen af dem må forsvinde (W1).
const assert = require('node:assert/strict');

module.exports = {
  name: 'S4 quick-adds-on-a-slow-network',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    const { context, page, assertNoErrors } = await helpers.openPage(browser);
    cleanup(context);
    await page.goto(`${server.url}/`);
    await helpers.waitForSynced(page);

    const titles = ['Første hurtige', 'Anden hurtige'];
    // Holder øje med logbogen hele vejen: en bog der forsvinder bare et øjeblik (en forældet
    // synkroniseringsrunde der skriver oven i en nyere ændring) er også en fejl.
    await page.evaluate(watched => {
      window.__vanished = [];
      const seen = new Set();
      setInterval(() => {
        const text = document.querySelector('#book-log')?.textContent || '';
        for (const title of watched) {
          if (text.includes(title)) seen.add(title);
          else if (seen.has(title)) window.__vanished.push(title);
        }
      }, 10);
    }, titles);

    await helpers.devPost(server, 'delay', { ms: 800 });
    await helpers.addBook(page, { reader: 'marie', title: titles[0], pages: 101 });
    await helpers.addBook(page, { reader: 'jacob', title: titles[1], pages: 202 });
    await helpers.waitForTotal(page, expected.total + 303);
    await helpers.waitUntil(
      () => titles.every(title => helpers.serverOperations(server).some(op => op.book?.title === title)),
      'begge bøger skal nå serveren',
      15_000
    );
    await helpers.waitUntil(async () => (await helpers.readStorage(page, helpers.KEYS.outbox)) === '[]', 'udbakken blev aldrig tom', 15_000);
    await helpers.waitForSynced(page, 15_000);
    for (const title of titles) await helpers.waitForText(page, '#book-log', title);
    await helpers.waitForTotal(page, expected.total + 303);
    assert.deepEqual(await page.evaluate(() => [...new Set(window.__vanished)]), [], 'ingen bog må forsvinde undervejs');

    await helpers.devPost(server, 'delay', { ms: 0 });
    await page.reload();
    await helpers.waitForSynced(page);
    await helpers.waitForTotal(page, expected.total + 303);
    for (const title of titles) await helpers.waitForText(page, '#book-log', title);
    const stored = JSON.parse(await helpers.readStorage(page, helpers.KEYS.state));
    assert.ok(titles.every(title => stored.books.some(book => book.title === title)));
    assertNoErrors();
  }
};
