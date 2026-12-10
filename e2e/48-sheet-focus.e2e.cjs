// S48: Arkene med tastaturet og skærmlæser. Et ark åbner aldrig med fokus på en knap, der sletter
// (Enter, Enter på en bog må ikke smide den ud), og lukker det, når knappen, der åbnede det, er væk,
// lander fokus et fornuftigt sted i stedet for øverst på siden. Reolens hylder har navne, før bøgerne
// kommer, og bogmærket siger "side X af Y".
const assert = require('node:assert/strict');
const { tools } = require('./25-shelf-add-and-progress.e2e.cjs');

const focused = page => page.evaluate(() => {
  const node = document.activeElement;
  return { tag: node?.tagName, text: node?.textContent.trim(), key: node?.dataset.key || '', id: node?.dataset.id || '' };
});

module.exports = {
  name: 'S48 sheet-focus',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const server = await tools.start({ port, helpers, cleanup });
    const { page, assertNoErrors } = await tools.open({ browser, helpers, cleanup, server, hash: '?journey=2d#home' });
    await helpers.waitForTotal(page, expected.total);
    const sheet = tools.sheet(page);

    // Forsiden: Enter, Enter på en bog åbner og lukker arket — bogen bliver, hvor den er.
    const entry = page.locator('#book-log .entry').first();
    const id = await entry.getAttribute('data-id');
    await entry.focus();
    await page.keyboard.press('Enter');
    await sheet.waitFor();
    assert.equal((await focused(page)).text, 'Luk', 'arket åbner med fokus på "Luk"');
    await page.keyboard.press('Enter');
    await tools.closed(page);
    assert.equal((await focused(page)).id, id, 'fokus er tilbage på bogen');
    assert.equal(await page.getAttribute('#hero-total', 'data-value'), String(expected.total));

    // Slet: bogen er væk, og fokus lander på logbogens overskrift — ikke øverst på siden.
    await page.keyboard.press('Enter');
    await sheet.getByRole('button', { name: 'Slet' }).click();
    await tools.closed(page);
    await helpers.waitFor(page, () => document.activeElement?.textContent === 'Logbog');
    const undo = page.locator('#notice button', { hasText: 'Fortryd' });
    assert.ok(await undo.getAttribute('aria-keyshortcuts'), 'Fortryd er mærket som fortryd');
    await undo.click();
    await helpers.waitForTotal(page, expected.total);

    // Reolen: hver hylde er en gruppe med navn, og skiltet under bøgerne tier.
    await page.evaluate(() => { location.hash = '#shelf/hugo'; });
    await page.locator('.bookcase .spine').first().waitFor();
    const groups = await page.$$eval('.bookcase .shelf[role="group"]', nodes => nodes.map(node => node.getAttribute('aria-label')));
    assert.equal(groups.length, 2);
    assert.match(groups[0], /^Vil læse · 5 bøger$/);
    assert.match(groups[1], /^Har læst · \d+ bøger · [\d.]+ sider$/);
    assert.deepEqual(await page.$$eval('.bookcase .shelf__label', nodes => nodes.map(node => node.getAttribute('aria-hidden'))), ['true', 'true']);
    assert.match(await page.getAttribute('.bookcase .spine', 'aria-label'), /^Har læst: .+, [\d.]+ sider$/);

    // Ønskebogen åbner med fokus på den glade knap, ikke på "Fjern".
    const wish = page.locator('.cover[aria-label="Vil læse: Hobbitten"]');
    const wishId = await wish.getAttribute('data-id');
    await wish.click();
    await sheet.waitFor();
    assert.equal((await focused(page)).text, '📖 Jeg er gået i gang!');
    // Fjern: forsiden af bogen er væk, og fokus lander på "Tilføj" på ønskehylden.
    await sheet.getByRole('button', { name: '🗑️ Fjern' }).click();
    await tools.closed(page);
    await helpers.waitFor(page, () => document.activeElement?.dataset.key === 'add-wish');
    await page.locator('#notice button', { hasText: 'Fortryd' }).click();
    await page.locator(`.cover[data-id="${wishId}"]`).waitFor();

    // En ny ønskebog: fokus lander på dens forside, når arket lukker.
    await page.locator('[data-key="add-wish"]').click();
    await sheet.locator('[name="title"]').fill('Momo');
    await sheet.getByRole('button', { name: 'Sæt på hylden' }).click();
    await tools.closed(page);
    await helpers.waitFor(page, () => document.activeElement?.getAttribute('aria-label') === 'Vil læse: Momo');

    // Bogmærket: skyderen siger "side X af Y".
    const card = page.locator('.reading', { hasText: 'Vildheks: Ildprøven' });
    await card.getByRole('button', { name: '🔖 Flyt bogmærket' }).click();
    const slider = sheet.locator('input[type="range"]');
    assert.equal(await slider.getAttribute('aria-valuetext'), 'side 121 af 160');
    await slider.focus();
    await page.keyboard.press('ArrowRight');
    await helpers.waitFor(page, () => document.querySelector('dialog[open] input[type="range"]').getAttribute('aria-valuetext') === 'side 122 af 160');
    await sheet.locator('[name="progress"]').fill('130');
    assert.equal(await slider.getAttribute('aria-valuetext'), 'side 130 af 160');
    await sheet.getByRole('button', { name: 'Fortryd' }).click();
    await tools.closed(page);
    await helpers.waitForSynced(page);
    assertNoErrors();
  }
};
