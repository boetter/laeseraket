// S52: 2D-banen kan læses, hvor raketten end står, og på alle enheder.
// 1) Familien står på 48,4 %: raketten står lige ved "10.000 / 50 %", men teksten kan stadig ses.
// 2) Med reduceret bevægelse forsvinder "heppe-teksten" ved raketten igen (bare uden at falme).
// 3) En browser uden container queries (iOS 15) får samme små-skærms-bane som en ny browser.
const assert = require('node:assert/strict');

// De mærketekster, raketten står oven på (målt på skærmen). Med free = true: er alle fri?
const coveredMarks = free => {
  const rocket = document.querySelector('#journey .track-rocket-art svg')?.getBoundingClientRect();
  if (!rocket) return free ? false : null;
  const covered = [...document.querySelectorAll('#journey .track-mark__text')]
    .filter(text => {
      const box = text.getBoundingClientRect();
      return box.width > 0 && box.right > rocket.left && box.left < rocket.right && box.bottom > rocket.top && box.top < rocket.bottom;
    })
    .map(text => text.textContent);
  return free ? covered.length === 0 : covered;
};

// Sådan ser en browser uden container queries stilarket: @container-reglerne findes ikke for den,
// og "@supports not (container-type: …)" gælder.
function withoutContainerQueries(css) {
  let out = '';
  let at = 0;
  while (at < css.length) {
    const start = css.indexOf('@container', at);
    if (start < 0) {
      out += css.slice(at);
      break;
    }
    out += css.slice(at, start);
    let index = css.indexOf('{', start) + 1;
    let depth = 1;
    while (depth && index < css.length) {
      if (css[index] === '{') depth += 1;
      else if (css[index] === '}') depth -= 1;
      index += 1;
    }
    at = index;
  }
  return out.replaceAll('@supports not (container-type: inline-size)', '@supports not (ingen-browser-kender-denne: 1)');
}

module.exports = {
  name: 'S52 journey-track-readable',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const server = cleanup(await helpers.startServer(port, { seed: true }));

    // 1) og 2): bred skærm, enkel bane, reduceret bevægelse.
    const a = await helpers.openPage(browser, { reducedMotion: 'reduce' });
    cleanup(a.context);
    await a.page.goto(`${server.url}/?journey=2d`);
    await helpers.waitForTotal(a.page, expected.total);
    await a.page.waitForSelector('#journey .track-rocket');
    const marks = await a.page.locator('#journey .track-mark').allTextContents();
    assert.deepEqual(marks, ['5.00025 %', '10.00050 %', '15.00075 %']);
    try {
      await helpers.waitFor(a.page, coveredMarks, true);
    } catch {
      throw new Error(`raketten står oven på ${JSON.stringify(await a.page.evaluate(coveredMarks, false))}`);
    }
    // Teksten står stadig ved sit mærke (lige under raketten), ikke et helt andet sted.
    const [mark, text] = await a.page.evaluate(() => {
      const node = [...document.querySelectorAll('#journey .track-mark')].find(item => item.textContent.startsWith('10.000'));
      const box = rect => ({ x: rect.left + rect.width / 2 });
      return [box(node.querySelector('i').getBoundingClientRect()), box(node.querySelector('.track-mark__text').getBoundingClientRect())];
    });
    assert.ok(Math.abs(mark.x - text.x) < 2, 'teksten står lodret under sit mærke');

    const rocket = a.page.locator('#journey .track-rocket');
    await rocket.focus();
    await a.page.keyboard.press('Enter');
    await a.page.waitForSelector('#journey .track-flyer');
    try {
      await helpers.waitFor(a.page, () => !document.querySelector('#journey .track-flyer'));
    } catch {
      throw new Error('heppe-teksten ved raketten blev stående');
    }
    a.assertNoErrors();

    // 3) Telefon uden container queries: banen skaleres og mærkerne gemmes som i en ny browser.
    const b = await helpers.openPage(browser, { reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
    cleanup(b.context);
    await b.page.route(/\/css\/journey\.css$/, async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: withoutContainerQueries(await response.text()) });
    });
    await b.page.goto(`${server.url}/?journey=2d`);
    await helpers.waitForTotal(b.page, expected.total);
    await b.page.waitForSelector('#journey .track-rocket');
    const layout = await b.page.evaluate(() => ({
      queries: CSS.supports('container-type: inline-size'),
      transform: getComputedStyle(document.querySelector('#journey .track')).transform,
      marks: [...document.querySelectorAll('#journey .track-mark')].map(node => getComputedStyle(node).display),
      widths: [document.documentElement.scrollWidth, innerWidth]
    }));
    assert.equal(layout.transform, 'matrix(0.72, 0, 0, 0.72, 0, 0)', `banen er ikke skaleret til telefonen: ${layout.transform}`);
    assert.deepEqual(layout.marks, ['none', 'none', 'none'], 'mærkerne står på rejsekortet under banen');
    assert.ok(layout.widths[0] <= layout.widths[1], `vandret rulning på telefon: ${layout.widths}`);
    await b.page.locator('.journey__map').waitFor({ state: 'visible' });
    b.assertNoErrors();
  }
};
