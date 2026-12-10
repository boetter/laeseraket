// S37: Alfreds femte bog kommer fra en anden enhed: medaljen "5 bøger" popper op her (som stille
// toast, fordi siden kører med "reducer bevægelse"). Bagefter, på prøvebænken med bevægelse:
// rampelyset for de to første medaljer (uden at stjæle fokus) og præmiens tre trin.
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
    const earlier = [remoteBook({ title: 'Gummi-Tarzan', pages: 40, reader: 'alfred' }, '2026-10-01T10:00:00.000Z'), remoteBook({ title: 'Orla Frøsnapper', pages: 45, reader: 'alfred' }, '2026-12-02T10:00:00.000Z')];
    await helpers.devPost(server, 'seed', [...demoOperations, ...earlier]);

    const { context, page, assertNoErrors } = await helpers.openPage(browser);
    cleanup(context);
    await page.goto(`${server.url}/?journey=2d`);
    await helpers.waitForSynced(page);
    const start = JSON.parse(await helpers.readStorage(page, helpers.KEYS.state));
    assert.equal(visibleBooks(start).filter(book => book.reader === 'alfred').length, expected.readers.alfred.books + 2);
    assert.equal(await page.locator('.party-toast').count(), 0);

    // Den femte bog kommer fra en anden enhed — lille nok til, at Alfred ikke også stiger i rang,
    // og læst i en anden måned end de andre, så den ikke også giver medaljen "Bogorm".
    const fifth = remoteBook({ title: 'Vitello køber en kæreste', pages: 50, reader: 'alfred', date: '2026-08-20' });
    await helpers.apiPost(server, fifth);
    await page.evaluate(() => dispatchEvent(new Event('online')));

    const toast = page.locator('.party-toast[data-kind="badge"]');
    await toast.waitFor();
    // Toasten går væk af sig selv efter fire sekunder: læs den og tryk på den med det samme.
    const shown = await toast.evaluate(node => ({
      text: node.textContent,
      alfred: node.classList.contains('reader-alfred'),
      others: document.querySelectorAll('.party-toast[data-kind="rank"], .party-banner').length
    }));
    // Et tryk fjerner medaljen igen. force: der ventes ikke på, at siden står helt stille først.
    await toast.click({ force: true });
    await toast.waitFor({ state: 'detached', timeout: 5_000 });
    assert.match(shown.text, /Ny medalje til Alfred!/);
    assert.match(shown.text, /5 bøger/);
    assert.ok(shown.alfred, 'toasten har Alfreds farve');
    assert.equal(shown.others, 0, 'ingen rang eller milepæl her');
    assert.equal(await page.locator('.party-layer [role="status"]').textContent(), 'Ny medalje til Alfred: 5 bøger');
    await helpers.waitForText(page, '#notice', 'Alfred har læst “Vitello køber en kæreste” · +50 sider');

    // Data hele vejen ned.
    const local = JSON.parse(await helpers.readStorage(page, helpers.KEYS.state));
    assert.equal(visibleBooks(local).filter(book => book.reader === 'alfred').length, expected.readers.alfred.books + 3);
    assert.ok(local.books.some(book => book.id === fifth.book.id), 'bogen er gemt lokalt');
    assert.ok(helpers.serverOperations(server).some(op => op.operationId === fifth.operationId), 'serveren har bogen');
    assertNoErrors();

    await spotlights(browser, server, helpers, cleanup);
    await prize(browser, server, helpers, cleanup);
  }
};

async function bench(browser, server, helpers, cleanup, act) {
  const opened = await helpers.openPage(browser, { reducedMotion: 'no-preference', viewport: { width: 390, height: 844 } });
  cleanup(opened.context);
  await opened.page.goto(`${server.url}/dev/celebrate.html`);
  await opened.page.locator('.party-layer').waitFor({ state: 'attached' });
  // Fokus står på en knap på siden, som et barn der lige har trykket "Tilføj".
  await opened.page.locator('#bench button').first().focus();
  await opened.page.evaluate(name => window.__party.show(name), act);
  return opened;
}

// Fire medaljer på én gang: de to første får rampelyset, resten bliver toasts — og intet stjæler fokus.
async function spotlights(browser, server, helpers, cleanup) {
  const { page, assertNoErrors } = await bench(browser, server, helpers, cleanup, []);
  await page.evaluate(async () => {
    const { BADGES, READERS } = await import('/src/config.js');
    const acts = ['books5', 'big300', 'pages1000', 'bookworm'].map((id, index) => ({ kind: 'badge', reader: READERS[index], avatar: '', badge: BADGES.find(b => b.id === id) }));
    window.__party.show(acts);
  });
  const spot = page.locator('.party-spotlight[data-kind="badge"]');
  await spot.waitFor({ timeout: 3_000 });
  // Rampelyset står kun i knap tre sekunder: læs det hele i ét hug, og tryk så.
  const shown = await spot.evaluate(node => ({
    text: node.textContent,
    status: document.querySelector('.party-layer [role="status"]').textContent,
    focusOnPage: document.activeElement?.closest('#bench') !== null,
    layerPointer: getComputedStyle(document.querySelector('.party-layer')).pointerEvents
  }));
  // Et tryk springer videre til næste medalje, som også får rampelyset (force: rampelyset bevæger sig).
  await spot.click({ force: true });
  assert.match(shown.text, /Ny medalje til Marie!/);
  assert.equal(shown.status, 'Ny medalje til Marie: 5 bøger');
  assert.equal(shown.focusOnPage, true, 'fokus bliver på siden');
  assert.equal(shown.layerPointer, 'none', 'tryk uden for rampelyset går igennem');
  await page.locator('.party-spotlight', { hasText: 'Ny medalje til Jacob!' }).waitFor({ timeout: 3_000 });
  // Esc springer også videre; nummer tre og fire er toasts.
  await page.keyboard.press('Escape');
  const third = page.locator('.party-toast[data-kind="badge"]', { hasText: 'Ny medalje til Alfred!' });
  await third.waitFor({ timeout: 3_000 });
  assert.equal(await page.locator('.party-spotlight').count(), 0);
  assertNoErrors();
}

// Præmien: først kun overskrift og fyrværkeri, så præmiekortet som en rigtig dialog med sit eget lærred.
async function prize(browser, server, helpers, cleanup) {
  const { page, assertNoErrors } = await bench(browser, server, helpers, cleanup, [{ kind: 'prize', prize: 'Legoland' }]);
  await page.locator('.party-headline').waitFor({ timeout: 2_000 });
  assert.equal(await page.locator('dialog.party-prize').count(), 0, 'ingen dialog i de første sekunder');
  const dialog = page.locator('dialog.party-prize[open]');
  await dialog.waitFor({ timeout: 5_000 });
  assert.equal(await page.locator('.party-headline').count(), 0);
  assert.equal(await dialog.locator('canvas.party-prize__confetti').count(), 1, 'konfettien har sit eget lærred over baggrunden');
  assert.match(await dialog.textContent(), /20\.000 sider læst som familie/);
  assert.match(await dialog.textContent(), /Legoland/);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Fejr videre 🎉', 'fokus på den primære knap');
  // "Fejr videre" holder kortet fremme.
  await page.keyboard.press('Enter');
  assert.equal(await dialog.count(), 1);
  // Esc lukker kortet, når gaven er pakket ud (se S68).
  await page.locator('dialog.party-prize[open]:not(.party-fresh)').waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached', timeout: 3_000 });
  assert.equal(await page.evaluate(() => document.activeElement?.closest('#bench') !== null), true, 'fokus kommer tilbage');
  assertNoErrors();
}
