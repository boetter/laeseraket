// S61: Boghylden med tastatur og finger.
// 1) Bogmærket: et barn, der skriver 120 i "Side", får 120 — ikke 1200 efter det 0, der stod der.
//    Det gælder, når arket lige er åbnet, når feltet får fokus igen med Tab, og når der trykkes i det.
// 2) Når bogmærket er gemt (talfeltet med Enter, skyderen med Enter eller knappen), står fokus på
//    bogens "🔖 Flyt bogmærket" i det nye kort — ikke på <body>.
// 3) "Færdig! 🚀" sender én til forsiden, og fokus står på forsidens overskrift. Derfra virker både
//    Ctrl+Z og knappen "Fortryd", og familiens sider er de samme som før.
const assert = require('node:assert/strict');
const { tools } = require('./30-stats-numbers.e2e.cjs');

const focusKey = page => page.evaluate(() => document.activeElement?.dataset?.key || document.activeElement?.name || document.activeElement?.tagName);

async function openMark(page, helpers, open) {
  await open();
  await helpers.waitFor(page, () => document.activeElement?.name === 'progress');
}

async function closed(page) {
  await page.waitForSelector('dialog[open]', { state: 'detached' });
}

async function landedOn(page, helpers, key, what) {
  try {
    await helpers.waitFor(page, wanted => document.activeElement?.dataset?.key === wanted, key, 10_000);
  } catch {
    throw new Error(`${what}: fokus skulle stå på ${key}, men står på ${await focusKey(page)}`);
  }
}

const progressOf = async (page, helpers, id) => (await tools.storedState(page, helpers)).shelf.find(item => item.id === id).progress;

// Venter, til fokus står på overskriften i forsiden — den visning, der er fremme.
async function onHomeHeading(page, helpers, what) {
  try {
    await helpers.waitFor(page, () => {
      const node = document.activeElement;
      return location.hash === '#home' && node?.tagName === 'H2' && Boolean(node.closest('#home')) && !node.closest('[hidden]');
    }, null, 10_000);
  } catch {
    throw new Error(`${what}: fokus skulle stå på forsidens overskrift, men står på ${await focusKey(page)} (${await page.evaluate(() => location.hash)})`);
  }
}

module.exports = {
  name: 'S61 shelf-focus-and-bookmark',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    const { context, page, assertNoErrors } = await tools.open(browser, { viewport: { width: 390, height: 844 }, hasTouch: true });
    cleanup(context);
    await page.goto(`${server.url}/?journey=2d#shelf/marie`);
    await helpers.waitForSynced(page);
    await page.waitForSelector('#shelf [data-key="start"]');
    const sheet = page.locator('dialog[open]');

    // Marie går i gang med en ny bog (300 sider). Fokus lander på dens "Flyt bogmærket".
    await page.locator('#shelf [data-key="start"]').click();
    await sheet.locator('[name="title"]').fill('Fokusbogen');
    await sheet.locator('[name="pages"]').fill('300');
    await sheet.locator('[name="pages"]').press('Enter');
    await closed(page);
    await helpers.waitFor(page, () => /^mark:/.test(document.activeElement?.dataset?.key || ''));
    const mark = await focusKey(page);
    const id = mark.slice('mark:'.length);
    const finish = `finish:${id}`;

    /* ---------- 1) og 2) bogmærket ---------- */
    // Lige åbnet: det, der skrives, træder i stedet for 0. Enter gemmer.
    await openMark(page, helpers, () => page.keyboard.press('Enter'));
    await page.keyboard.type('120');
    assert.equal(await sheet.locator('[name="progress"]').inputValue(), '120', 'at skrive 120 skal give 120');
    assert.equal(await sheet.locator('input[type="range"]').inputValue(), '120', 'skyderen følger med');
    await page.keyboard.press('Enter');
    await closed(page);
    await landedOn(page, helpers, mark, 'gemt med Enter i talfeltet');
    await helpers.waitForText(page, '#notice', 'Bogmærket står nu på side 120');
    assert.equal(await progressOf(page, helpers, id), 120);

    // Fokus tilbage i feltet med Tab: igen træder det skrevne i stedet. Fortryd gemmer intet.
    await openMark(page, helpers, () => page.keyboard.press('Enter'));
    await page.keyboard.press('Tab');
    assert.notEqual(await focusKey(page), 'progress');
    await page.keyboard.press('Shift+Tab');
    await helpers.waitFor(page, () => document.activeElement?.name === 'progress');
    await page.keyboard.type('77');
    assert.equal(await sheet.locator('[name="progress"]').inputValue(), '77', 'efter Tab skal 77 give 77');
    await page.keyboard.press('Escape');
    await closed(page);
    await landedOn(page, helpers, mark, 'arket lukket med Escape');
    assert.equal(await progressOf(page, helpers, id), 120, 'Escape gemmer ikke');

    // Skyderen og Enter.
    await openMark(page, helpers, () => page.keyboard.press('Enter'));
    await sheet.locator('input[type="range"]').focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await sheet.locator('[name="progress"]').inputValue(), '121');
    await page.keyboard.press('Enter');
    await closed(page);
    await landedOn(page, helpers, mark, 'gemt med Enter på skyderen');
    await helpers.waitForText(page, '#notice', 'Bogmærket står nu på side 121');

    // Med fingeren: tryk på skyderen, så i feltet, skriv 200 og tryk "Gem bogmærket".
    await openMark(page, helpers, () => page.locator(`[data-key="${mark}"]`).tap());
    await sheet.locator('input[type="range"]').tap();
    await helpers.waitFor(page, () => document.querySelector('dialog[open] [name="progress"]').value !== '121');
    await sheet.locator('[name="progress"]').tap();
    await page.keyboard.type('200');
    assert.equal(await sheet.locator('[name="progress"]').inputValue(), '200', 'et tryk i feltet og 200 skal give 200');
    await sheet.getByRole('button', { name: 'Gem bogmærket' }).tap();
    await closed(page);
    await landedOn(page, helpers, mark, 'gemt med knappen');
    await helpers.waitForText(page, '#notice', 'Bogmærket står nu på side 200');
    assert.equal(await progressOf(page, helpers, id), 200);

    /* ---------- 3) Færdig! ---------- */
    await page.locator(`[data-key="${finish}"]`).focus();
    await page.keyboard.press('Enter');
    await helpers.waitFor(page, () => document.activeElement?.name === 'pages');
    await page.keyboard.press('Enter');
    await closed(page);
    await helpers.waitForTotal(page, expected.total + 300);
    await onHomeHeading(page, helpers, 'efter Færdig! med Enter');
    await helpers.waitForText(page, '#notice', '“Fokusbogen” er sendt afsted.');

    // Ctrl+Z derfra fortryder.
    await page.keyboard.press('Control+z');
    await helpers.waitForTotal(page, expected.total);
    await helpers.waitFor(page, bookId => {
      const state = JSON.parse(localStorage.getItem('familielaeseraket-v2'));
      return state.shelf.some(item => item.id === bookId && !item.finishedAt && !item.deletedAt);
    }, id);

    // Og knappen "Fortryd" også, efter en ny tur.
    await page.evaluate(() => { location.hash = '#shelf/marie'; });
    await page.waitForSelector(`#shelf [data-key="${finish}"]`);
    await page.locator(`[data-key="${finish}"]`).focus();
    await page.keyboard.press('Enter');
    await helpers.waitFor(page, () => document.activeElement?.name === 'pages');
    await sheet.getByRole('button', { name: 'Send siderne afsted 🚀' }).click();
    await closed(page);
    await helpers.waitForTotal(page, expected.total + 300);
    await onHomeHeading(page, helpers, 'efter Færdig! med knappen');
    await page.locator('#notice button', { hasText: 'Fortryd' }).click();
    await helpers.waitForTotal(page, expected.total);
    await helpers.waitForSynced(page);
    const state = await tools.storedState(page, helpers);
    assert.equal(tools.visiblePages(state), expected.total, 'familiens sider er de samme som før');
    assert.equal(state.shelf.filter(item => item.id === id && !item.deletedAt && !item.finishedAt).length, 1, 'bogen står på hylden igen, én gang');
    assertNoErrors();
  }
};
