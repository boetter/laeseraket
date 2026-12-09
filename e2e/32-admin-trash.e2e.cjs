// S32: En slettet bog og en fjernet hyldebog ligger i papirkurven og kan sættes tilbage —
// tilbage i tallene, i enhedens lager og på serveren.
const assert = require('node:assert/strict');
const { tools } = require('./30-stats-numbers.e2e.cjs');

module.exports = {
  name: 'S32 admin-trash',
  async run({ browser, port, helpers, cleanup }) {
    const { KEYS } = helpers;
    const { createBook, createShelfItem } = await helpers.importEsm('src/state.js');
    const { demoOperations } = await helpers.importEsm('dev/demo.mjs');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    await helpers.devPost(server, 'seed', demoOperations);

    // En anden enhed har slettet en bog og fjernet en hyldebog (tombstones, uden ctx).
    const made = '2026-12-01T10:00:00.000Z';
    const gone = '2026-12-03T18:00:00.000Z';
    const book = { ...createBook({ title: 'Brødrene Løvehjerte', author: 'Astrid Lindgren', pages: 212, reader: 'hugo', emoji: '😭', comment: '', date: '2026-11-30' }, made, '32000000-0000-4000-8000-000000000001'), deletedAt: gone, updatedAt: gone };
    const item = { ...createShelfItem({ reader: 'marie', status: 'wish', title: 'Pippi Langstrømpe', pages: 160 }, made, '32000000-0000-4000-8000-000000000002'), deletedAt: gone, updatedAt: gone };
    await helpers.devPost(server, 'seed', [
      { operationId: '32000000-0000-4000-8000-0000000000a1', type: 'upsert', createdAt: gone, book },
      { operationId: '32000000-0000-4000-8000-0000000000a2', type: 'shelf', createdAt: gone, item }
    ]);

    const { context, page, assertNoErrors } = await tools.open(browser);
    cleanup(context);
    await page.goto(`${server.url}/#admin`);
    await helpers.waitForSynced(page);
    const row = page.locator(`.admin-trash [data-id="${book.id}"]`);
    await row.waitFor();
    assert.match(await row.textContent(), /Hugo · 212 sider · slettet 3\. dec/);
    const shelfRow = page.locator(`.admin-trash [data-id="${item.id}"]`);
    assert.match(await shelfRow.textContent(), /Marie · vil læse · 160 sider/);
    assert.equal(tools.visiblePages(await tools.storedState(page, helpers)), 9673);

    await row.getByRole('button').click();
    await helpers.waitForText(page, '#notice', '“Brødrene Løvehjerte” er tilbage i logbogen.');
    assert.equal(await row.count(), 0, 'bogen er ude af papirkurven');
    assert.ok(await page.evaluate(() => document.activeElement?.closest('.admin-trash') !== null), 'fokus bliver i papirkurven');
    const restored = await tools.storedState(page, helpers);
    assert.equal(tools.visiblePages(restored), 9673 + 212);
    assert.equal(restored.books.find(entry => entry.id === book.id).deletedAt, null);
    await helpers.waitUntil(() => helpers.serverOperations(server).some(op => op.book?.id === book.id && op.book.deletedAt === null), 'gendannelsen nåede ikke serveren');

    // Et tryk på "Gendan" kan fortrydes: bogen ryger tilbage i papirkurven, og tallet med den.
    const restoredAt = restored.books.find(entry => entry.id === book.id).updatedAt;
    await page.locator('#notice button', { hasText: 'Fortryd' }).click();
    await helpers.waitForText(page, '#notice', '“Brødrene Løvehjerte” ligger i papirkurven igen.');
    await row.waitFor();
    const regretted = await tools.storedState(page, helpers);
    assert.equal(tools.visiblePages(regretted), 9673);
    assert.ok(regretted.books.find(entry => entry.id === book.id).deletedAt > restoredAt);
    await helpers.waitUntil(() => helpers.serverOperations(server).some(op => op.book?.id === book.id && op.book.deletedAt > restoredAt), 'fortrydelsen nåede ikke serveren');
    // … og så gendannes den igen, så resten af scenariet kan regne med den.
    await row.getByRole('button').click();
    await helpers.waitForText(page, '#notice', '“Brødrene Løvehjerte” er tilbage i logbogen.');
    await helpers.waitUntil(async () => tools.visiblePages(await tools.storedState(page, helpers)) === 9673 + 212, 'bogen kom ikke tilbage');

    await shelfRow.getByRole('button', { name: /Sæt tilbage/ }).click();
    await helpers.waitForText(page, '#notice', 'står på hylden igen');
    await helpers.waitUntil(async () => (await shelfRow.count()) === 0, 'hyldebogen forsvandt ikke fra papirkurven');
    // Også her kan man fortryde — med tastaturet (Ctrl+Z), fordi knappen er en "Fortryd".
    await page.keyboard.press('Control+z');
    await helpers.waitForText(page, '#notice', '“Pippi Langstrømpe” ligger i papirkurven igen.');
    await shelfRow.waitFor();
    await shelfRow.getByRole('button', { name: /Sæt tilbage/ }).click();
    await helpers.waitForText(page, '#notice', 'står på hylden igen');
    await helpers.waitUntil(async () => (await shelfRow.count()) === 0, 'hyldebogen forsvandt ikke fra papirkurven');
    // Familiens egen gamle sletning ("Tastet forkert") ligger der stadig: kun det valgte blev sat tilbage.
    assert.equal(await page.locator('.admin-trash [data-id]').count(), 1);
    assert.equal(await page.locator('.admin-trash', { hasText: 'Fjernet fra boghylderne' }).count(), 0);
    const after = await tools.storedState(page, helpers);
    assert.equal(after.shelf.find(entry => entry.id === item.id).deletedAt, null);
    await helpers.waitUntil(() => helpers.serverOperations(server).some(op => op.item?.id === item.id && op.item.deletedAt === null), 'hyldebogen nåede ikke serveren');
    await helpers.waitUntil(async () => (await helpers.readStorage(page, KEYS.outbox)) === '[]', 'udbakken blev aldrig tom');

    // Statistikken har talt bogen med igen.
    await page.click('.tab[data-view="stats"]');
    await helpers.waitFor(page, () => document.querySelector('.stats-tile[data-key="pages"]')?.textContent.includes('9.885'));
    assertNoErrors();
  }
};
