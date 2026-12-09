// S21: Et barn er midt i at taste en titel, da en bog fra en anden enhed lander via synk.
// Tælleren skal følge med, men det tastede, fokus og markørens plads må ikke røres.
const assert = require('node:assert/strict');

// Ingen konsolfejl er forventet på forsiden.
const ALLOW = [];
const waitValue = (page, value) => page.waitForFunction(v => document.querySelector('#hero-total')?.dataset.value === String(v), value, { timeout: 10_000 });

module.exports = {
  name: 'S21 home-typing-survives-sync',
  async run({ browser, port, helpers, cleanup }) {
    const { KEYS } = helpers;
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const { createBook, uuid } = await helpers.importEsm('src/state.js');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    const { context, page, assertNoErrors } = await helpers.openPage(browser, { allow: ALLOW });
    cleanup(context);
    await page.goto(`${server.url}/next.html?journey=2d`);
    await helpers.waitForSynced(page);
    await waitValue(page, expected.total);

    await page.click('.add [data-value="alfred"]');
    await page.click('#add-form [name="title"]');
    await page.keyboard.type('Mumitroldene og den');
    // Markøren flyttes ind midt i ordet, som når man retter en tastefejl.
    await page.evaluate(() => document.querySelector('#add-form [name="title"]').setSelectionRange(4, 4));

    const remote = createBook({ title: 'Fjernbogen', author: '', pages: 111, reader: 'marie', emoji: '😂', comment: '', date: '2026-12-08' }, new Date().toISOString(), uuid());
    await helpers.apiPost(server, { operationId: uuid(), type: 'upsert', createdAt: remote.createdAt, book: remote });
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await waitValue(page, expected.total + 111);
    await helpers.waitForText(page, '#book-log', 'Fjernbogen');

    const field = await page.evaluate(() => {
      const input = document.querySelector('#add-form [name="title"]');
      return { value: input.value, focused: document.activeElement === input, start: input.selectionStart, end: input.selectionEnd };
    });
    assert.deepEqual(field, { value: 'Mumitroldene og den', focused: true, start: 4, end: 4 });
    assert.equal(await page.getAttribute('.add [data-value="alfred"]', 'aria-pressed'), 'true');

    // Barnet taster videre, hvor markøren stod.
    await page.keyboard.type('X');
    assert.equal(await page.inputValue('#add-form [name="title"]'), 'MumiXtroldene og den');

    const stored = JSON.parse(await helpers.readStorage(page, KEYS.state));
    assert.ok(stored.books.some(book => book.id === remote.id), 'fjernbogen skal ligge i localStorage');
    assert.ok(!stored.books.some(book => book.title.startsWith('Mumi')), 'det halve ord må ikke være gemt');
    assert.ok(!helpers.serverOperations(server).some(op => op.book?.title?.startsWith('Mumi')), 'serveren må ikke have fået det halve ord');
    assertNoErrors();
  }
};
