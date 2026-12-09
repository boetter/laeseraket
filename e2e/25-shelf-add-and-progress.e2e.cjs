// S25: Alfred sætter en bog på sin hylde gennem arket og flytter bogmærket.
// Bogen skal ligge i enhedens lager og på serveren — og familiens sider må ikke røre sig.
const assert = require('node:assert/strict');

// Fejl, som andre dele af den nye app kan give, mens de bygges (en manglende fil).
const ALLOW = [/journey\.css/, /MIME type/];

// Hjælpere, som boghylde-scenarierne (25–28) deler.
const tools = {
  ALLOW,
  async start({ port, helpers, cleanup }) {
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    const { demoOperations } = await helpers.importEsm('dev/demo.mjs');
    await helpers.devPost(server, 'seed', demoOperations);
    return server;
  },
  async open({ browser, helpers, cleanup, server, hash, viewport }) {
    const opened = await helpers.openPage(browser, { allow: ALLOW, ...(viewport ? { viewport } : {}) });
    cleanup(opened.context);
    await opened.page.goto(`${server.url}/${hash}`);
    await helpers.waitForSynced(opened.page);
    return opened;
  },
  async state(page, helpers) {
    return JSON.parse(await helpers.readStorage(page, helpers.KEYS.state));
  },
  total: state => state.books.filter(book => !book.deletedAt).reduce((sum, book) => sum + book.pages, 0),
  sheet: page => page.locator('dialog[open]'),
  async closed(page) {
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 5000 });
  },
  // Venter på, at serveren har en operation, der opfylder check.
  async onServer(helpers, server, check, message) {
    await helpers.waitUntil(() => helpers.serverOperations(server).some(check), message);
  }
};

module.exports = {
  name: 'S25 shelf-add-and-progress',
  tools,
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const server = await tools.start({ port, helpers, cleanup });
    const { page, assertNoErrors } = await tools.open({ browser, helpers, cleanup, server, hash: '#shelf/alfred' });
    const title = 'Brødrene Løvehjerte';

    await page.waitForSelector('.profile__name');
    assert.equal(await page.textContent('.profile__name'), 'Alfred');
    assert.equal(await page.getAttribute('.shelf-head [data-reader="alfred"]', 'aria-pressed'), 'true');

    // Ny bog gennem arket: "Læser nu" er valgt på forhånd.
    await page.click('.shelf-head > .btn');
    const sheet = tools.sheet(page);
    assert.equal(await sheet.locator('h2').textContent(), 'Ny bog på hylden');
    assert.equal(await sheet.getByRole('button', { name: '📖 Læser nu' }).getAttribute('aria-pressed'), 'true');
    assert.equal(await page.evaluate(() => document.activeElement?.name), 'title', 'titlen har fokus');
    await sheet.locator('[name="title"]').fill(title);
    await sheet.locator('[name="author"]').fill('Astrid Lindgren');
    await sheet.locator('[name="pages"]').fill('250');
    await sheet.locator('[name="progress"]').fill('20');
    await sheet.getByRole('button', { name: 'Sæt på hylden' }).click();
    await tools.closed(page);
    await helpers.waitForText(page, '#notice', `“${title}” står nu på Alfreds hylde.`);

    const card = page.locator('.reading', { hasText: title });
    await card.waitFor();
    const id = await card.getAttribute('data-id');
    assert.match(await card.locator('.reading__progress').textContent(), /Side 20\s*af 250\s*8 %/);

    // Samme titel igen må ikke give en dublet.
    await page.click('.shelf-head > .btn');
    await tools.sheet(page).locator('[name="title"]').fill(' brødrene løvehjerte ');
    await tools.sheet(page).getByRole('button', { name: 'Sæt på hylden' }).click();
    await helpers.waitForText(page, 'dialog[open] .sheet__error', 'Den bog står allerede på din hylde.');
    await page.keyboard.press('Escape');
    await tools.closed(page);

    // Kortene står i den rækkefølge, bøgerne kom på hylden: den nye bog står sidst.
    const order = () => page.locator('.reading').evaluateAll(cards => cards.map(node => node.dataset.id));
    const before = await order();
    assert.ok(before.length > 1 && before.at(-1) === id, 'den nye bog står sidst under "Læser nu"');

    // Flyt bogmærket: skyder og talfelt følges ad, +10 lægger til.
    await card.getByRole('button', { name: '🔖 Flyt bogmærket' }).click();
    const mark = tools.sheet(page);
    await mark.locator('[name="progress"]').fill('110');
    assert.equal(await mark.locator('input[type="range"]').inputValue(), '110');
    await mark.getByRole('button', { name: '+10' }).click();
    assert.equal(await mark.locator('[name="progress"]').inputValue(), '120');
    assert.match(await mark.locator('.bookmark__value').textContent(), /Side 120\s*af 250/);
    await mark.getByRole('button', { name: 'Gem bogmærket' }).click();
    await tools.closed(page);
    await helpers.waitForText(page, '#notice', 'Bogmærket står nu på side 120 — 48 % af bogen!');
    await helpers.waitForText(page, `.reading[data-id="${id}"] .reading__progress`, '48 %');
    assert.deepEqual(await order(), before, 'kortene byttede plads, da bogmærket blev flyttet');

    // Helt ned i lageret og op på serveren.
    const state = await tools.state(page, helpers);
    const item = state.shelf.find(entry => entry.id === id);
    assert.equal(item.reader, 'alfred');
    assert.equal(item.status, 'reading');
    assert.equal(item.title, title);
    assert.equal(item.author, 'Astrid Lindgren');
    assert.equal(item.pages, 250);
    assert.equal(item.progress, 120);
    assert.equal(state.shelf.filter(entry => entry.title === title).length, 1, 'kun én hyldebog');
    assert.equal(tools.total(state), expected.total, 'familiens sider er uændrede');
    await tools.onServer(helpers, server, op => op.type === 'shelf' && op.item.id === id && op.item.progress === 120, 'bogmærket nåede ikke serveren');
    assert.ok(helpers.serverOperations(server).some(op => op.type === 'shelf' && op.item.id === id && op.item.progress === 20), 'den nye bog nåede serveren');
    assert.ok(!helpers.serverOperations(server).some(op => op.type === 'upsert' && op.book.title === title), 'ingen læst bog er oprettet');
    assertNoErrors();
  }
};
