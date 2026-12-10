// S46: "Send siderne afsted 🚀" er aldrig slået fra. Mangler der noget, siger en kort linje ved knappen
// hvad, og fokus flyttes til feltet. En dato ude i fremtiden afvises. Efter en gemt bog står fokus på
// knappen, og samme titel for samme barn to gange giver en lille besked — men bogen gemmes.
const assert = require('node:assert/strict');

const ALLOW = [];
const focusedName = page => page.evaluate(() => document.activeElement?.name || document.activeElement?.dataset.value || document.activeElement?.className || document.activeElement?.tagName);
const missing = page => page.evaluate(() => {
  const line = document.querySelector('#add-missing');
  return line.hidden ? '' : line.textContent;
});

module.exports = {
  name: 'S46 add-form-says-why',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    const { context, page, assertNoErrors } = await helpers.openPage(browser, { allow: ALLOW });
    cleanup(context);
    await page.goto(`${server.url}/?journey=2d`);
    await helpers.waitForSynced(page);
    await helpers.waitForTotal(page, expected.total);
    const submit = page.locator('.add__submit');

    // Intet valgt: knappen ser slukket ud, men er ikke slået fra — og Enter siger, hvad der mangler.
    assert.equal(await submit.getAttribute('aria-disabled'), 'true');
    assert.equal(await submit.evaluate(node => node.disabled), false);
    await page.focus('#add-form [name="title"]');
    await page.keyboard.press('Enter');
    await helpers.waitForText(page, '#add-missing', 'Vælg først, hvem der har læst bogen.');
    assert.equal(await page.getAttribute('#add-missing', 'role'), 'alert');
    assert.equal(await focusedName(page), await page.getAttribute('.add [data-value]', 'data-value'), 'fokus på den første læser');

    // Er læseren valgt, forsvinder linjen — selv om titel og sidetal stadig mangler.
    await page.click('.add [data-value="alfred"]');
    assert.equal(await missing(page), '', 'linjen må ikke blive stående, når det, den bad om, er gjort');
    assert.equal(await submit.getAttribute('aria-disabled'), 'true');
    await submit.click({ force: true });   // Playwright regner aria-disabled for slået fra
    await helpers.waitForText(page, '#add-missing', 'Skriv bogens titel.');
    assert.equal(await focusedName(page), 'title');

    await page.fill('#add-form [name="title"]', 'Gurli Gris');
    await page.fill('#add-form [name="pages"]', '0');
    await page.keyboard.press('Enter');
    await helpers.waitForText(page, '#add-missing', 'Sidetallet skal være et helt tal fra 1 til 10.000.');
    assert.equal(await focusedName(page), 'pages');

    // Linjen forsvinder, så snart formularen er i orden.
    await page.fill('#add-form [name="pages"]', '20');
    assert.equal(await missing(page), '');
    assert.equal(await submit.getAttribute('aria-disabled'), 'false');

    // En dato ude i fremtiden: feltets grænse er i dag, og et tryk siger det med ord.
    const today = await page.evaluate(() => new Date().toLocaleDateString('sv-SE'));
    const tomorrow = await page.evaluate(() => {
      const date = new Date();
      date.setDate(date.getDate() + 1);
      return date.toLocaleDateString('sv-SE');
    });
    assert.equal(await page.getAttribute('#add-form [name="date"]', 'max'), today);
    await page.fill('#add-form [name="date"]', tomorrow);
    assert.equal(await submit.getAttribute('aria-disabled'), 'true');
    await submit.click({ force: true });
    await helpers.waitForText(page, '#add-missing', 'Datoen kan ikke ligge ude i fremtiden.');
    assert.equal(await focusedName(page), 'date');
    await helpers.waitForTotal(page, expected.total);
    await page.fill('#add-form [name="date"]', today);
    assert.equal(await missing(page), '');

    // Enter i sidetallet gemmer bogen; fokus står bagefter på knappen (ikke i et felt, ikke øverst).
    await page.focus('#add-form [name="pages"]');
    await page.keyboard.press('Enter');
    await helpers.waitForTotal(page, expected.total + 20);
    await helpers.waitForText(page, '#notice', '“Gurli Gris” er tilføjet.');
    assert.equal(await submit.evaluate(node => node === document.activeElement), true, 'fokus bliver på knappen');
    assert.equal(await page.textContent('#notice span'), '“Gurli Gris” er tilføjet.');

    // Samme titel for Alfred igen (andre bogstaver og mellemrum): bogen gemmes, og beskeden siger det.
    await page.fill('#add-form [name="title"]', '  gurli   GRIS ');
    await page.fill('#add-form [name="pages"]', '20');
    await submit.click();
    await helpers.waitForTotal(page, expected.total + 40);
    await helpers.waitForText(page, '#notice', 'Alfred har allerede en bog med den titel.');
    const undo = page.locator('#notice button', { hasText: 'Fortryd' });
    assert.ok(await undo.getAttribute('aria-keyshortcuts'), 'Fortryd er mærket som fortryd (Ctrl/Cmd+Z)');
    await undo.click();
    await helpers.waitForTotal(page, expected.total + 20);
    await helpers.waitForSynced(page);
    assertNoErrors();
  }
};
