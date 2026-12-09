// S37: Alfreds femte bog kommer fra en anden enhed: medaljen "5 bøger" popper op her.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

function remoteBook(fields, at = new Date().toISOString()) {
  const book = { id: randomUUID(), author: '', emoji: '😂', comment: '', date: at.slice(0, 10), createdAt: at, updatedAt: at, deletedAt: null, ...fields };
  return { operationId: randomUUID(), type: 'upsert', createdAt: at, book };
}

const visibleBooks = state => state.books.filter(book => !book.deletedAt);

module.exports = {
  name: 'S37 celebrate-medal-remote',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const { demoOperations } = await helpers.importEsm('dev/demo.mjs');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    // Alfred har to bøger i familiens data; to mere, før enheden åbner, giver fire.
    const earlier = [remoteBook({ title: 'Gummi-Tarzan', pages: 40, reader: 'alfred' }, '2026-12-01T10:00:00.000Z'), remoteBook({ title: 'Orla Frøsnapper', pages: 45, reader: 'alfred' }, '2026-12-02T10:00:00.000Z')];
    await helpers.devPost(server, 'seed', [...demoOperations, ...earlier]);

    const { context, page, assertNoErrors } = await helpers.openPage(browser);
    cleanup(context);
    await page.goto(`${server.url}/next.html?journey=2d`);
    await helpers.waitForSynced(page);
    const start = JSON.parse(await helpers.readStorage(page, helpers.KEYS.state));
    assert.equal(visibleBooks(start).filter(book => book.reader === 'alfred').length, expected.readers.alfred.books + 2);
    assert.equal(await page.locator('.party-toast').count(), 0);

    // Den femte bog kommer fra en anden enhed — lille nok til, at Alfred ikke også stiger i rang.
    const fifth = remoteBook({ title: 'Vitello køber en kæreste', pages: 50, reader: 'alfred' });
    await helpers.apiPost(server, fifth);
    await page.evaluate(() => dispatchEvent(new Event('online')));

    const toast = page.locator('.party-toast[data-kind="badge"]');
    await toast.waitFor({ timeout: 10_000 });
    const text = await toast.textContent();
    assert.match(text, /Ny medalje til Alfred!/);
    assert.match(text, /5 bøger/);
    assert.ok(await toast.evaluate(node => node.classList.contains('reader-alfred')), 'toasten har Alfreds farve');
    assert.equal(await page.locator('.party-layer [role="status"]').textContent(), 'Ny medalje til Alfred: 5 bøger');
    await helpers.waitForText(page, '#notice', 'Alfred har læst “Vitello køber en kæreste” · +50 sider');
    assert.equal(await page.locator('.party-toast[data-kind="rank"], .party-banner').count(), 0, 'ingen rang eller milepæl her');

    // Data hele vejen ned.
    const local = JSON.parse(await helpers.readStorage(page, helpers.KEYS.state));
    assert.equal(visibleBooks(local).filter(book => book.reader === 'alfred').length, expected.readers.alfred.books + 3);
    assert.ok(local.books.some(book => book.id === fifth.book.id), 'bogen er gemt lokalt');
    assert.ok(helpers.serverOperations(server).some(op => op.operationId === fifth.operationId), 'serveren har bogen');

    // Et tryk fjerner medaljen igen.
    await toast.click();
    await toast.waitFor({ state: 'detached', timeout: 5_000 });
    assertNoErrors();
  }
};
