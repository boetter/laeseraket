// S23: Hugo har læst en bog fra sin hylde færdig. Et tryk på forslaget udfylder formularen,
// og der bliver præcis ÉN læst bog med hyldebogens id; hyldebogen er afsluttet og forsvinder fra forslagene.
const assert = require('node:assert/strict');

// Ingen konsolfejl er forventet på forsiden.
const ALLOW = [];
const waitValue = (page, value) => page.waitForFunction(v => document.querySelector('#hero-total')?.dataset.value === String(v), value, { timeout: 10_000 });

module.exports = {
  name: 'S23 home-from-shelf',
  async run({ browser, port, helpers, cleanup }) {
    const { KEYS } = helpers;
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const { demoOperations } = await helpers.importEsm('dev/demo.mjs');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    await helpers.devPost(server, 'seed', demoOperations);
    const item = demoOperations.find(op => op.item?.title === 'Vildheks: Ildprøven').item;
    const { context, page, assertNoErrors } = await helpers.openPage(browser, { allow: ALLOW });
    cleanup(context);
    await page.goto(`${server.url}/?journey=2d`);
    await helpers.waitForSynced(page);
    await waitValue(page, expected.total);

    // Ingen forslag, før en læser er valgt.
    assert.equal(await page.locator('.add__shelf').isHidden(), true);
    await page.click('.add [data-value="hugo"]');
    const chips = page.locator('.add__shelf .shelf-chip');
    await chips.first().waitFor();
    const titles = await chips.allTextContents();
    assert.deepEqual(titles.slice(0, 2).sort(), ['Harry Potter og Dødsregalierne', 'Vildheks: Ildprøven']);
    assert.equal(titles.length, 6, 'højst seks forslag');

    const chip = page.locator(`.shelf-chip[data-id="${item.id}"]`);
    await chip.click();
    assert.equal(await chip.getAttribute('aria-pressed'), 'true');
    assert.equal(await page.inputValue('#add-form [name="title"]'), 'Vildheks: Ildprøven');
    assert.equal(await page.inputValue('#add-form [name="author"]'), 'Lene Kaaberbøl');
    assert.equal(await page.inputValue('#add-form [name="pages"]'), '160');
    // Et tryk mere kobler fra, men felterne bliver stående.
    await chip.click();
    assert.equal(await chip.getAttribute('aria-pressed'), 'false');
    assert.equal(await page.inputValue('#add-form [name="title"]'), 'Vildheks: Ildprøven');
    // At taste titlen kobler automatisk på igen.
    await page.fill('#add-form [name="title"]', ' vildheks: ildprøven');
    assert.equal(await chip.getAttribute('aria-pressed'), 'true');
    await page.fill('#add-form [name="comment"]', 'Spændende!');
    await page.click('.add .reaction[data-value="😱"]');
    await page.click('.add__submit');

    await waitValue(page, expected.total + 160);
    await page.waitForFunction(id => !document.querySelector(`.shelf-chip[data-id="${id}"]`), item.id, { timeout: 10_000 });
    const stored = JSON.parse(await helpers.readStorage(page, KEYS.state));
    const books = stored.books.filter(book => book.id === item.id);
    assert.equal(books.length, 1, 'én læst bog med hyldebogens id');
    assert.equal(books[0].pages, 160);
    assert.equal(books[0].reader, 'hugo');
    assert.equal(books[0].comment, 'Spændende!');
    assert.equal(books[0].emoji, '😱');
    assert.ok(stored.shelf.find(entry => entry.id === item.id).finishedAt, 'hyldebogen skal være afsluttet');
    assert.equal(await page.locator('#book-log .entry', { hasText: 'Vildheks' }).count(), 1);

    await helpers.waitUntil(() => helpers.serverOperations(server).some(op => op.type === 'shelf' && op.item.id === item.id && op.item.finishedAt), 'den afsluttede hyldebog nåede ikke serveren');
    const upserts = helpers.serverOperations(server).filter(op => op.type === 'upsert' && op.book.id === item.id);
    assert.equal(upserts.length, 1, 'præcis én upsert for bogen');
    await helpers.waitForSynced(page);

    // Fortryd sætter bogen tilbage på hylden med bogmærket, hvor det stod — den må ikke
    // ende i et hul, hvor den hverken står på hylden eller i logbogen.
    await page.locator('#notice button', { hasText: 'Fortryd' }).click();
    await waitValue(page, expected.total);
    await helpers.waitForText(page, '#notice', '“Vildheks: Ildprøven” står på hylden igen.');
    const undone = JSON.parse(await helpers.readStorage(page, KEYS.state));
    const reopened = undone.shelf.find(entry => entry.id === item.id);
    assert.equal(reopened.finishedAt, null, 'hyldebogen er åben igen');
    assert.equal(reopened.progress, item.progress, 'bogmærket står, hvor det stod');
    assert.ok(undone.books.find(book => book.id === item.id).deletedAt, 'den læste bog ligger i papirkurven');
    assert.equal(await page.locator('#book-log .entry', { hasText: 'Vildheks' }).count(), 0);
    await page.waitForSelector(`.shelf-chip[data-id="${item.id}"]`, { timeout: 10_000 });
    await helpers.waitUntil(() => helpers.serverOperations(server).some(op => op.type === 'shelf' && op.item.id === item.id && op.item.updatedAt === reopened.updatedAt), 'den genåbnede hyldebog nåede ikke serveren');
    await helpers.waitForSynced(page);
    assertNoErrors();
  }
};
