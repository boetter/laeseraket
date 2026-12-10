// S51: "Flyv med" tilbydes kun, når en tur rent faktisk kan ske. Uden bevægelse (reduceret bevægelse)
// står scenen stille, og efter et tabt grafikkort viser forsiden 2D-banen: i begge tilfælde er knappen
// væk. I 3D kan tastaturet også give raketten fart, som det kan på 2D-banen.
const assert = require('node:assert/strict');

// Den tabte WebGL-forbindelse giver en advarsel i nogle browsere; den er det, vi selv fremkalder.
const ALLOW = [/WebGL/i, /context/i];

async function sceneReady(helpers, page) {
  await page.waitForSelector('#journey canvas');
  // Pladsholderen forsvinder i samme øjeblik, som rejsen melder sig klar (og fortæller om "Flyv med").
  await helpers.waitFor(page, () => !document.querySelector('#journey .journey-loading'));
}

module.exports = {
  name: 'S51 journey-ride-only-when-possible',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    const ride = page => page.locator('.journey__actions button', { hasText: 'Flyv med' });

    // 1) Reduceret bevægelse: scenen står stille i 3D, og der er ingen død "Flyv med"-knap.
    const calm = await helpers.openPage(browser, { reducedMotion: 'reduce' });
    cleanup(calm.context);
    await calm.page.goto(`${server.url}/`);
    await helpers.waitForTotal(calm.page, expected.total);
    await sceneReady(helpers, calm.page);
    assert.equal(await ride(calm.page).isHidden(), true, '"Flyv med" vises ikke uden bevægelse');
    assert.equal(await calm.page.locator('.journey__actions').evaluate(node => node.classList.contains('journey__actions--solo')), true);
    calm.assertNoErrors();

    // 2) Med bevægelse: knappen er der — og raketten er en knap, tastaturet kan nå.
    const a = await helpers.openPage(browser, { reducedMotion: 'no-preference', allow: ALLOW });
    cleanup(a.context);
    await a.page.goto(`${server.url}/`);
    await helpers.waitForTotal(a.page, expected.total);
    await sceneReady(helpers, a.page);
    await ride(a.page).waitFor({ state: 'visible' });
    const rocket = a.page.locator('#journey .scene-rocket-button');
    assert.equal(await rocket.getAttribute('aria-label'), 'Giv raketten fart');
    await rocket.focus();
    await a.page.keyboard.press('Enter');
    // Et heppe-råb ved raketten, som når en finger trykker på den.
    await a.page.waitForSelector('#journey .scene-say');

    // 3) Grafikkortet slipper scenen: forsiden viser 2D-banen, og "Flyv med" trækkes tilbage.
    await a.page.evaluate(() => {
      const canvas = document.querySelector('#journey canvas');
      canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext();
    });
    await a.page.waitForSelector('#journey .track-rocket');
    await ride(a.page).waitFor({ state: 'hidden' });
    assert.equal(await a.page.locator('.journey__actions').evaluate(node => node.classList.contains('journey__actions--solo')), true);
    await helpers.waitForText(a.page, '#remaining', 'tilbage til præmien');
    a.assertNoErrors();
  }
};
