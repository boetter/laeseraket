// S28: Boghylden på en telefon (390 × 844): ingen vandret scroll hos nogen af de fire læsere,
// heller ikke med meget lange titler, og hvert ark kan være på skærmen.
const assert = require('node:assert/strict');
const { waitFor } = require('./helpers.cjs');
const { tools } = require('./25-shelf-add-and-progress.e2e.cjs');

const VIEWPORT = { width: 390, height: 844 };
const LONG = 'Den lange rejse gennem de syv kongeriger og de mange hemmelige stjerner';
const WORD = 'Rumraketsuperstjernekaptajnen!';

const noScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

// Arket skal ligge helt inden for skærmen (det må gerne scrolle inden i sig selv).
async function sheetFits(page, label) {
  // Arket glider op nedefra: mål først, når det står stille (hvor længe det tager, afhænger af browseren).
  await waitFor(page, () => document.querySelector('dialog[open]').getAnimations().every(animation => animation.playState === 'finished'));
  const box = await page.evaluate(() => {
    const rect = document.querySelector('dialog[open]').getBoundingClientRect();
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: innerWidth, height: innerHeight };
  });
  assert.ok(box.left >= 0 && box.right <= box.width + .5, `${label}: arket er for bredt (${box.left}–${box.right})`);
  assert.ok(box.top >= 0 && box.bottom <= box.height + .5, `${label}: arket er for højt (${box.top}–${box.bottom})`);
  assert.ok(await noScroll(page), `${label}: vandret scroll`);
}

async function openAndClose(page, label, open) {
  await open();
  await page.waitForSelector('dialog[open]');
  await sheetFits(page, label);
  await page.keyboard.press('Escape');
  await tools.closed(page);
}

module.exports = {
  name: 'S28 shelf-mobile',
  async run({ browser, port, helpers, cleanup }) {
    const server = await tools.start({ port, helpers, cleanup });
    const { page, assertNoErrors } = await tools.open({ browser, helpers, cleanup, server, hash: '#shelf/hugo', viewport: VIEWPORT });

    for (const reader of ['marie', 'jacob', 'alfred', 'hugo']) {
      await page.evaluate(id => { location.hash = `#shelf/${id}`; }, reader);
      await waitFor(page, id => document.querySelector('#shelf').classList.contains(`reader-${id}`), reader);
      await page.waitForTimeout(150);
      assert.ok(await noScroll(page), `${reader}: vandret scroll`);
    }

    // Hugo har det hele: hvert ark åbnes og skal kunne være der.
    await openAndClose(page, 'ny bog', () => page.click('.shelf-head > .btn'));
    await openAndClose(page, 'tilføj ønske', () => page.click('.cover--add'));
    await openAndClose(page, 'bogmærke', () => page.locator('.reading').first().getByRole('button', { name: '🔖 Flyt bogmærket' }).click());
    await openAndClose(page, 'færdig', () => page.locator('.reading').first().getByRole('button', { name: 'Færdig! 🚀' }).click());
    await openAndClose(page, 'mere', () => page.locator('.reading__more').first().click());
    await openAndClose(page, 'ønskebog', () => page.locator('.cover--wish').first().click());
    await openAndClose(page, 'figur', () => page.click('.profile__avatar'));
    await openAndClose(page, 'medalje', () => page.locator('.profile__medals .medal').last().click());
    await openAndClose(page, 'læst bog', () => page.locator('.spine').first().click());
    await page.locator('.reading__more').first().click();
    await openAndClose(page, 'ret bog', () => tools.sheet(page).getByRole('button', { name: '✏️ Ret bogen' }).click());

    // Knapperne kan rammes af en finger.
    for (const selector of ['.reading__more', '.shelf-head [data-reader]', '.profile__medals .medal', '.cover--add']) {
      const box = await page.locator(selector).first().boundingBox();
      assert.ok(box.width >= 44 && box.height >= 44, `${selector} er kun ${box.width} × ${box.height}`);
    }

    // Kompakte "Læser nu"-kort, tre ønskebøger på en hylde, og ryge man kan ramme med en finger.
    await page.evaluate(() => scrollTo(0, 0));
    const layout = await page.evaluate(() => ({
      cards: [...document.querySelectorAll('.reading')].map(card => card.getBoundingClientRect().height),
      firstRow: document.querySelector('.shelf__row--covers').children.length,
      spines: [...document.querySelectorAll('.spine')].map(node => node.getBoundingClientRect().width)
    }));
    for (const height of layout.cards) assert.ok(height <= 330, `et "Læser nu"-kort er ${height} px højt`);
    assert.equal(layout.firstRow, 3, 'tre ønskebøger på den første hylde');
    assert.ok(Math.min(...layout.spines) >= 34, `den tyndeste ryg er ${Math.min(...layout.spines)} px`);

    // Lange titler og ukendt sidetal hos Marie.
    await page.evaluate(() => { location.hash = '#shelf/marie'; });
    await helpers.waitForText(page, '.profile__name', 'Marie');
    for (const [title, status] of [[LONG, '📖 Læser nu'], [WORD, '📖 Læser nu'], [`${WORD} ${WORD}`, '🔭 Vil læse']]) {
      await page.click('.shelf-head > .btn');
      await tools.sheet(page).getByRole('button', { name: status }).click();
      await tools.sheet(page).locator('[name="title"]').fill(title);
      await tools.sheet(page).getByRole('button', { name: 'Sæt på hylden' }).click();
      await tools.closed(page);
      await page.locator('#shelf', { hasText: title.split(' ')[0] }).waitFor();
    }
    await page.waitForTimeout(200);
    assert.ok(await noScroll(page), 'lange titler giver vandret scroll');
    const card = page.locator('.reading', { hasText: WORD });
    const cardBox = await card.boundingBox();
    assert.ok(cardBox.x >= 0 && cardBox.x + cardBox.width <= VIEWPORT.width, 'kortet med det lange ord stikker ud');
    assert.equal(await card.locator('.reading__progress').getByRole('button', { name: /Sidetal ukendt/ }).count(), 1);
    assert.equal(await card.locator('.tube').count(), 0, 'intet rør, når sidetallet er ukendt');

    // Bogmærke uden sidetal: intet skyderør, men et felt til sidetallet. Sidste side → færdig-arket.
    await card.getByRole('button', { name: '🔖 Flyt bogmærket' }).click();
    const mark = tools.sheet(page);
    assert.equal(await mark.locator('input[type="range"]').count(), 0);
    await sheetFits(page, 'bogmærke uden sidetal');
    await mark.locator('[name="progress"]').fill('80');
    await mark.locator('[name="pages"]').fill('80');
    await mark.getByRole('button', { name: 'Gem bogmærket' }).click();
    await tools.closed(page);
    await helpers.waitForText(page, '#notice', 'Du har læst den sidste side! 🎉');
    const id = await card.getAttribute('data-id');
    const item = (await tools.state(page, helpers)).shelf.find(entry => entry.id === id);
    assert.equal(item.pages, 80);
    assert.equal(item.progress, 80);
    await page.locator('#notice').getByRole('button', { name: 'Send bogen afsted 🚀' }).click();
    await page.waitForSelector('dialog[open]');
    await page.waitForTimeout(120);
    assert.equal(await tools.sheet(page).locator('h2').textContent(), 'Færdig! 🚀');
    assert.equal(await tools.sheet(page).locator('[name="pages"]').inputValue(), '80');
    await sheetFits(page, 'færdig fra beskeden');
    await page.keyboard.press('Escape');
    await tools.closed(page);
    await tools.onServer(helpers, server, op => op.type === 'shelf' && op.item.id === id && op.item.pages === 80, 'sidetallet nåede ikke serveren');
    assertNoErrors();
  }
};
