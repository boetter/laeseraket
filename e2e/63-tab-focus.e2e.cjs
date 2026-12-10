// S63: Fanerne med tastaturet. Vælger man en anden side i fanebjælken (fokus på fanen, Enter), står
// fokus bagefter på den nye sides overskrift — også for en side, der åbnes første gang — og ikke på
// <body>, så tastaturet og skærmlæseren ikke begynder forfra øverst i dokumentet. Når appen åbnes,
// flyttes fokus ingen steder hen. Står fokus et fornuftigt sted efter et skift (fx stadig på fanen),
// får det lov at blive der. Ruller hylden hen til en bog, der lige er kommet på den, følger fokus med
// hen til bogen.
const assert = require('node:assert/strict');
const { tools } = require('./30-stats-numbers.e2e.cjs');

const where = page => page.evaluate(() => {
  const node = document.activeElement;
  return node === document.body ? 'BODY' : `${node.tagName} "${node.textContent.trim().slice(0, 40)}"`;
});

// Fokus står på den første synlige overskrift i visningen.
async function onHeading(page, helpers, view, what) {
  try {
    await helpers.waitFor(page, id => {
      const node = document.activeElement;
      const root = document.getElementById(id);
      const first = [...root.querySelectorAll('h2')].find(heading => !heading.closest('[hidden]'));
      return location.hash.startsWith(`#${id}`) && !root.hidden && node === first;
    }, view, 10_000);
  } catch {
    throw new Error(`${what}: fokus skulle stå på overskriften i #${view}, men står på ${await where(page)}`);
  }
}

async function enterOnTab(page, view) {
  await page.locator(`.tab[data-view="${view}"]`).focus();
  await page.keyboard.press('Enter');
}

module.exports = {
  name: 'S63 tab-focus',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const server = cleanup(await helpers.startServer(port, { seed: true }));

    for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
      const { context, page, assertNoErrors } = await tools.open(browser, { viewport });
      cleanup(context);
      await page.goto(`${server.url}/?journey=2d#home`);
      await helpers.waitForSynced(page);
      await helpers.waitForTotal(page, expected.total);
      await page.waitForSelector('#home .add h2');
      assert.equal(await where(page), 'BODY', `${viewport.width} px: at åbne appen må ikke flytte fokus`);

      // Statistik og Data åbnes første gang (de hentes først nu), Boghylder og Forside bagefter.
      for (const view of ['stats', 'admin', 'shelf', 'home', 'stats']) {
        await enterOnTab(page, view);
        await onHeading(page, helpers, view, `${viewport.width} px: Enter på fanen ${view}`);
      }

      // Et personkort på forsiden sender videre til læserens hylde: kortet er skjult bagefter, så
      // fokus flyttes til hyldens overskrift.
      await enterOnTab(page, 'home');
      await onHeading(page, helpers, 'home', `${viewport.width} px: tilbage på forsiden`);
      await page.locator('#home .person[data-reader="alfred"]').focus();
      await page.keyboard.press('Enter');
      await onHeading(page, helpers, 'shelf', `${viewport.width} px: Enter på Alfreds kort`);

      // Står fokus et sted, der stadig kan ses, når siden skiftes (her fanen, som browseren lader
      // stå, når adressen ikke peger på et element), får det lov at blive der.
      await enterOnTab(page, 'stats');
      await onHeading(page, helpers, 'stats', `${viewport.width} px: Statistik igen`);
      await page.locator('.tab[data-view="shelf"]').focus();
      await page.evaluate(() => { location.hash = '#shelf/hugo'; });
      await helpers.waitFor(page, () => !document.getElementById('shelf').hidden && document.getElementById('stats').hidden && Boolean(document.querySelector('#shelf.reader-hugo')));
      assert.equal(await page.evaluate(() => document.activeElement?.dataset.view), 'shelf', `${viewport.width} px: fokus på fanen skal blive, hvor det er`);

      // En bog lægges på hylden fra forsiden. Hylden ruller hen til den, når den åbnes — og fokus
      // følger med hen til bogen i stedet for at lande på en overskrift, siden er rullet væk fra.
      const title = `Hyldebogen ${viewport.width}`;
      await enterOnTab(page, 'home');
      await onHeading(page, helpers, 'home', `${viewport.width} px: forsiden før hyldebogen`);
      await page.click('.add [data-value="hugo"]');
      await page.fill('#add-form [name="title"]', title);
      await page.locator('.home-add__later').focus();
      await page.keyboard.press('Enter');
      await helpers.waitForText(page, '#notice', `“${title}” står nu på Hugos boghylde.`);
      await enterOnTab(page, 'shelf');
      try {
        await helpers.waitFor(page, wanted => {
          const node = document.activeElement;
          if (!node?.matches?.('#shelf article.reading') || node.getAttribute('aria-label') !== wanted) return false;
          const rect = node.getBoundingClientRect();
          const middle = (rect.top + rect.bottom) / 2;
          return middle > 0 && middle < innerHeight;
        }, title, 10_000);
      } catch {
        throw new Error(`${viewport.width} px: fokus skulle følge med hen til "${title}" og kunne ses, men står på ${await where(page)}`);
      }
      // Næste Tab er bogens egen første knap.
      await page.keyboard.press('Tab');
      assert.match(await page.evaluate(() => document.activeElement?.dataset.key || ''), /^(unknown|mark):/, `${viewport.width} px: Tab går videre til bogens knapper`);
      assertNoErrors();
      await context.close();
    }
  }
};
