// S42: Et barn har "Ny bog på hylden" åben og trykker Tilbage (eller swiper tilbage på iPhone):
// arket lukkes — det bliver ikke hængende over en anden side — og fokus står et synligt sted.
// Intet gemmes af den halve indtastning, og historikken er urørt.
const assert = require('node:assert/strict');

async function focusPlace(page) {
  return page.evaluate(() => {
    const focused = document.activeElement;
    return {
      inDialog: Boolean(focused?.closest('dialog')),
      body: focused === document.body,
      hidden: Boolean(focused?.closest('[hidden]')),
      dialogs: document.querySelectorAll('dialog').length,
      visible: [...document.querySelectorAll('main > .view')].filter(view => !view.hidden).map(view => view.id)
    };
  });
}

module.exports = {
  name: 'S42 back-closes-sheet',
  async run({ browser, port, helpers, cleanup }) {
    const { demoOperations } = await helpers.importEsm('dev/demo.mjs');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    await helpers.devPost(server, 'seed', demoOperations);
    const { context, page, assertNoErrors } = await helpers.openPage(browser, { viewport: { width: 390, height: 844 } });
    cleanup(context);
    await page.goto(`${server.url}/?journey=2d#home`);
    await helpers.waitForSynced(page);
    const shelfBefore = JSON.parse(await helpers.readStorage(page, helpers.KEYS.state)).shelf.length;

    // 1) Forsiden → Boghylder → Hugos hylde → "Ny bog på hylden" → Tilbage til forsiden.
    await page.click('a.tab[data-view="shelf"]');
    await helpers.waitFor(page, () => location.hash.startsWith('#shelf'));
    const addButton = page.getByRole('button', { name: '＋ Ny bog på hylden' }).first();
    await addButton.click();
    const sheet = page.locator('dialog.sheet[open]');
    await sheet.waitFor();
    await sheet.locator('[name="title"]').fill('Halvfærdig titel');
    const shelfHash = await page.evaluate(() => location.hash);
    await page.goBack();
    await helpers.waitFor(page, () => document.querySelectorAll('dialog').length === 0);
    assert.equal(await page.evaluate(() => location.hash), '#home', 'Tilbage gik til forsiden');
    const afterBack = await focusPlace(page);
    assert.deepEqual(afterBack.visible, ['home']);
    assert.equal(afterBack.inDialog, false, 'fokus er ikke i en skjult dialog');
    assert.equal(afterBack.body, false, 'fokus er ikke faldet ned på <body>');
    assert.equal(afterBack.hidden, false, 'fokus står i det, der kan ses');

    // Historikken er urørt: Frem går tilbage til hylden, uden arket.
    await page.goForward();
    await helpers.waitFor(page, hash => location.hash === hash, shelfHash);
    await page.locator('#shelf:not([hidden])').waitFor();
    assert.equal(await page.locator('dialog').count(), 0);

    // 2) Også inden for samme fane: fra Hugos hylde tilbage til en anden hylde lukker arket.
    await page.goto(`${server.url}/?journey=2d#shelf/hugo`);
    await helpers.waitFor(page, () => document.querySelector('#shelf:not([hidden])'));
    await page.evaluate(() => { location.hash = '#shelf/marie'; });
    await helpers.waitFor(page, () => location.hash === '#shelf/marie');
    await page.getByRole('button', { name: '＋ Ny bog på hylden' }).first().click();
    await sheet.waitFor();
    await page.goBack();
    await helpers.waitFor(page, () => location.hash === '#shelf/hugo' && document.querySelectorAll('dialog').length === 0);
    const sameView = await focusPlace(page);
    assert.equal(sameView.inDialog, false);
    assert.equal(sameView.body, false);

    // Den halve titel blev aldrig til en hyldebog.
    const shelfAfter = JSON.parse(await helpers.readStorage(page, helpers.KEYS.state)).shelf;
    assert.equal(shelfAfter.length, shelfBefore);
    assert.ok(!shelfAfter.some(item => item.title === 'Halvfærdig titel'));
    assertNoErrors();
  }
};
