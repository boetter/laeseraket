// S62: Rangerne.
// 1) Låsen på en rang, der ikke er nået, ligger aldrig oven på teksten (navn, sidetal, nummer) — ved
//    320, 390, 820 og 1280 px. Den står kun på de låste trin.
// 2) De ti rangnavne brydes aldrig et bogstav eller to før enden ("Galaksekaptaj / n"): de står på
//    én linje eller brydes ved bindestregen (Univers-legende) — i rangstigen, på forsidens personkort
//    og øverst på boghylden, ved 320 og 390 px. Navnene er stadig de rene navne (ingen usynlige tegn).
const assert = require('node:assert/strict');
const { tools } = require('./30-stats-numbers.e2e.cjs');

async function show(page, helpers, hash, selector) {
  await page.evaluate(next => { location.hash = next; }, hash);
  await helpers.waitFor(page, sel => {
    const node = document.querySelector(sel);
    return node && !node.closest('[hidden]');
  }, selector);
  await page.evaluate(() => document.fonts.ready);
}

// Linjerne, som en tekst faktisk står på (tegn for tegn), og om den holder sig inde i sin boks.
// Navnet er pænt brudt, når hver linje undtagen den sidste slutter med en bindestreg.
const LINES = `(node, box) => {
  const text = node.firstChild;
  const range = document.createRange();
  const lines = [];
  let top = null;
  for (let index = 0; index < text.length; index++) {
    range.setStart(text, index);
    range.setEnd(text, index + 1);
    const rect = range.getClientRects()[0];
    if (!rect) continue;
    if (top === null || Math.abs(rect.top - top) > 3) lines.push('');
    top = rect.top;
    lines[lines.length - 1] += text.data[index];
  }
  range.selectNodeContents(node);
  const whole = range.getBoundingClientRect();
  const outer = box.getBoundingClientRect();
  return { name: node.textContent, lines, inside: whole.left >= outer.left - 0.5 && whole.right <= outer.right + 0.5 };
}`;

const badBreaks = results => results.filter(result => !result.inside || result.lines.slice(0, -1).some(line => !line.endsWith('-')));

module.exports = {
  name: 'S62 rank-names-and-lock',
  async run({ browser, port, helpers, cleanup }) {
    const { RANKS } = await helpers.importEsm('src/config.js');
    const names = RANKS.map(rank => rank.title);
    const server = cleanup(await helpers.startServer(port, { seed: true }));

    for (const width of [320, 390, 820, 1280]) {
      const { context, page, assertNoErrors } = await tools.open(browser, { viewport: { width, height: 900 }, hasTouch: width < 900 });
      cleanup(context);
      await page.goto(`${server.url}/?still=1&journey=2d#stats`);
      await helpers.waitForSynced(page);
      await page.waitForSelector('#stats .stats-step--locked');
      await page.evaluate(() => document.fonts.ready);

      /* ---------- 1) låsen ---------- */
      const locks = await page.evaluate(() => [...document.querySelectorAll('.stats-step')].map(step => {
        const box = node => node.getBoundingClientRect();
        const meets = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        const lock = step.querySelector('.stats-step__lock');
        const texts = ['.stats-step__title', '.stats-step__min', '.stats-step__level'].map(selector => step.querySelector(selector));
        return {
          level: step.dataset.level,
          locked: step.classList.contains('stats-step--locked'),
          lock: Boolean(lock),
          hidden: lock ? lock.getAttribute('aria-hidden') === 'true' : true,
          clashes: lock ? texts.filter(text => meets(box(lock), box(text))).map(text => text.className) : [],
          inside: lock ? meets(box(lock), box(step.querySelector('.stats-step__block'))) : true
        };
      }));
      assert.ok(locks.some(step => step.locked), `${width} px: der skal være låste ranger at se på`);
      for (const step of locks) {
        assert.equal(step.lock, step.locked, `${width} px: rang ${step.level} skal have en lås, netop når den ikke er nået`);
        assert.deepEqual(step.clashes, [], `${width} px: låsen på rang ${step.level} ligger oven på teksten`);
        assert.ok(step.inside && step.hidden, `${width} px: låsen på rang ${step.level} hører til klodsen og læses ikke højt`);
      }

      /* ---------- 2) navnene ---------- */
      await page.evaluate(`window.rankLines = ${LINES};`);
      const ladder = await page.evaluate(() => [...document.querySelectorAll('.stats-step__title')].map(node => window.rankLines(node, node.closest('.stats-step__block'))));
      assert.deepEqual(ladder.map(result => result.name).sort(), [...names].sort(), 'rangstigen viser de rene navne');
      assert.deepEqual(badBreaks(ladder), [], `${width} px: rangstigen bryder et navn forkert`);

      if (width <= 390) {
        // Forsidens personkort og boghyldens hoved: hvert af de ti navne prøves i det første kort.
        const tryNames = async (selector, box) => page.evaluate(([sel, outer, all]) => {
          const node = document.querySelector(sel);
          const before = node.textContent;
          const results = all.map(name => {
            node.textContent = name;
            return window.rankLines(node, node.closest(outer));
          });
          node.textContent = before;
          return results;
        }, [selector, box, names]);
        await show(page, helpers, '#home', '#home .person .rank');
        const cards = await tryNames('#home .person .rank > span:nth-child(2)', '.person');
        assert.deepEqual(badBreaks(cards), [], `${width} px: personkortet bryder et rangnavn forkert`);
        await show(page, helpers, '#shelf/hugo', '#shelf .profile .rank');
        const head = await tryNames('#shelf .profile .rank > span:nth-child(2)', '.profile');
        assert.deepEqual(badBreaks(head), [], `${width} px: boghyldens hoved bryder et rangnavn forkert`);
      }
      assertNoErrors();
      await context.close();
    }
  }
};
