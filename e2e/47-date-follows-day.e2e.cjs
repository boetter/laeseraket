// S47: Tabletten står åben natten over. "Færdig den" skal vise dagen, som den er, når formularen bruges
// — ikke dagen, siden blev hentet — så længe ingen selv har valgt en dato. Uret i siden er falsk og
// fast (Playwright clock), så scenariet ikke afhænger af, hvilken dag det køres.
const assert = require('node:assert/strict');

const ALLOW = [];
const EVENING = '2026-12-09T23:30:00+01:00';   // 23:30 i København
const dateField = '#add-form [name="date"]';
const field = page => page.$eval(dateField, input => ({ value: input.value, defaultValue: input.defaultValue, max: input.max }));

// Appen lægges i baggrunden og kommer frem igen (som når tabletten vækkes).
const wake = page => page.evaluate(() => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  document.dispatchEvent(new Event('visibilitychange'));
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  document.dispatchEvent(new Event('visibilitychange'));
});

async function open(browser, helpers, cleanup, server) {
  const context = cleanup(await browser.newContext({ serviceWorkers: 'block', locale: 'da-DK', timezoneId: 'Europe/Copenhagen', viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' }));
  const page = await context.newPage();
  const errors = [];
  page.on('console', message => { if (message.type() === 'error' && !ALLOW.some(pattern => pattern.test(message.text()))) errors.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date(EVENING) });
  await page.goto(`${server.url}/?journey=2d`);
  await helpers.waitForSynced(page);
  return { page, assertNoErrors: () => assert.deepEqual(errors, [], errors.join('\n')) };
}

module.exports = {
  name: 'S47 date-follows-day',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const server = cleanup(await helpers.startServer(port, { seed: true }));

    // 1. Tabletten vækkes efter midnat: feltet viser den nye dag, også som grænse og standard.
    const first = await open(browser, helpers, cleanup, server);
    assert.deepEqual(await field(first.page), { value: '2026-12-09', defaultValue: '2026-12-09', max: '2026-12-09' });
    await first.page.clock.fastForward('01:00:00');
    await wake(first.page);
    await helpers.waitFor(first.page, selector => document.querySelector(selector).value === '2026-12-10', dateField);
    assert.deepEqual(await field(first.page), { value: '2026-12-10', defaultValue: '2026-12-10', max: '2026-12-10' });
    first.assertNoErrors();

    // 2. Uden at appen har været i baggrunden: feltet opdateres, når barnet går i gang med formularen.
    const { page, assertNoErrors } = await open(browser, helpers, cleanup, server);
    await helpers.waitForTotal(page, expected.total);
    await page.clock.fastForward('01:00:00');
    await page.click('.add [data-value="hugo"]');
    await page.focus('#add-form [name="title"]');
    assert.deepEqual(await field(page), { value: '2026-12-10', defaultValue: '2026-12-10', max: '2026-12-10' });

    // 3. En dato, barnet selv har valgt, bliver stående — også når appen vækkes.
    await page.fill(dateField, '2026-12-08');
    await page.fill('#add-form [name="title"]', 'Pippi Langstrømpe');
    await page.fill('#add-form [name="pages"]', '120');
    await wake(page);
    await page.focus('#add-form [name="title"]');
    assert.equal((await field(page)).value, '2026-12-08');
    await page.click('.add__submit');
    await helpers.waitForTotal(page, expected.total + 120);
    const stored = JSON.parse(await helpers.readStorage(page, helpers.KEYS.state)).books.find(book => book.title === 'Pippi Langstrømpe');
    assert.equal(stored.date, '2026-12-08');
    // Efter "Send" står feltet på dagen i dag igen — og regnes ikke for "noget, der er skrevet".
    assert.deepEqual(await field(page), { value: '2026-12-10', defaultValue: '2026-12-10', max: '2026-12-10' });
    await helpers.waitForSynced(page);
    assertNoErrors();
  }
};
