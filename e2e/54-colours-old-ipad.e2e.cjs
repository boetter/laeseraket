// S54: Farverne.
// 1) En gammel iPad eller iPhone (iOS 15) kender ikke color-mix() og smider hver sådan deklaration
//    væk. Her serveres stilarkene, som sådan en browser læser dem (color-mix-deklarationer, @container
//    og @supports (color: color-mix(…)) fjernet), og knapper, rør, avatarer, søjler og kapløbet
//    har stadig deres farver.
// 2) Ranger, der ikke er nået endnu, og fremtidige måneder kan læses: tekst mindst 4,5:1 og den
//    stiplede søjle mindst 3:1 mod kortet — de ser stadig ud som "ikke endnu".
const assert = require('node:assert/strict');
const { tools } = require('./30-stats-numbers.e2e.cjs');

function dropBlocks(css, pattern) {
  let out = '';
  let index = 0;
  for (;;) {
    pattern.lastIndex = index;
    const match = pattern.exec(css);
    if (!match) return out + css.slice(index);
    out += css.slice(index, match.index);
    let end = css.indexOf('{', match.index) + 1;
    for (let depth = 1; depth && end < css.length; end++) {
      if (css[end] === '{') depth++;
      else if (css[end] === '}') depth--;
    }
    index = end;
  }
}

// Stilarket, som Safari 15 forstår det.
function asOldSafari(css) {
  let out = css.replace(/\/\*[\s\S]*?\*\//g, '');
  out = dropBlocks(out, /@container\b/g);
  out = dropBlocks(out, /@supports\s*\(\s*color\s*:\s*color-mix/g);
  out = out.replace(/@supports\s+not\s*\(\s*container-type\s*:\s*inline-size\s*\)/g, '@media all');
  out = out.replace(/(^|[;{\s])(--[\w-]+)\s*:([^;{}]*color-mix[^;{}]*)(?=[;}])/g, (all, before, name) => `${before}${name}: color-mix-unsupported`);
  return out.replace(/(^|[;{\s])([a-z-]+)\s*:([^;{}]*color-mix[^;{}]*)(?=[;}])/g, (all, before) => before);
}

// Alle disse er tegnet med en gradient i læserens farve. Mister de den, står de tomme — eller, for
// knapperne, i browserens grå.
const painted = (page, selector) => page.evaluate(sel => {
  const node = document.querySelector(sel);
  if (!node) return `${sel} findes ikke`;
  const style = getComputedStyle(node);
  return /gradient/.test(style.backgroundImage) && node.getBoundingClientRect().width > 0 ? 'ok' : `${sel}: ${style.backgroundImage} / ${style.backgroundColor}`;
}, selector);

module.exports = {
  name: 'S54 colours-old-ipad',
  async run({ browser, port, helpers, cleanup }) {
    const server = cleanup(await helpers.startServer(port, { seed: true }));

    /* ---------- 1) iOS 15 ---------- */
    {
      const { context, page, assertNoErrors } = await tools.open(browser, { viewport: { width: 390, height: 844 }, hasTouch: true });
      cleanup(context);
      await context.route(/\.css(\?.*)?$/, async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: asOldSafari(await response.text()) });
      });
      await page.goto(`${server.url}/?still=1&journey=2d#home`);
      await helpers.waitForSynced(page);
      await page.waitForSelector('#home .person .avatar');
      // Efterligningen virker: ingen color-mix() er tilbage i siden.
      const mixes = await page.evaluate(() => [...document.styleSheets].flatMap(sheet => [...sheet.cssRules]).filter(rule => rule.cssText.includes('color-mix')).length);
      assert.equal(mixes, 0, 'stilarkene skulle være uden color-mix()');

      await page.click('.add [data-value="hugo"]');
      await helpers.waitFor(page, () => document.querySelector('.add [data-value="hugo"]')?.getAttribute('aria-pressed') === 'true');
      for (const selector of ['.add__submit', '.add [data-value="hugo"]', '.person .avatar', '.person .tube > i', '.person .rank__level']) {
        assert.equal(await painted(page, selector), 'ok', `forsiden på iOS 15: ${selector}`);
      }
      // Den valgte læserknap har sin kant forneden og mørk tekst på læserens farve — ikke grå.
      const picked = await page.evaluate(() => {
        const style = getComputedStyle(document.querySelector('.add [data-value="hugo"]'));
        return { shadow: style.boxShadow, image: style.backgroundImage };
      });
      assert.match(picked.image, /gradient/, 'læserknappen skal have sin farve');
      assert.match(picked.shadow, /rgba?\(92, 224, 138/, `læserknappens kant mangler: ${picked.shadow}`);

      await page.evaluate(() => { location.hash = '#shelf/marie'; });
      await page.waitForSelector('#shelf .btn--reader');
      for (const selector of ['#shelf .btn--reader', '#shelf .avatar', '#shelf .tube > i']) {
        assert.equal(await painted(page, selector), 'ok', `boghylden på iOS 15: ${selector}`);
      }

      await page.evaluate(() => { location.hash = '#stats'; });
      await page.waitForSelector('#stats .stats-block');
      for (const selector of ['#stats .stats-block', '#stats .stats-race__row', '#stats .stats-race__row .tube > i', '#stats .stats-race__row .avatar']) {
        assert.equal(await painted(page, selector), 'ok', `statistik på iOS 15: ${selector}`);
      }
      // Kapløbets kort er mørke med lys tekst, som på en ny enhed.
      const card = await page.evaluate(() => getComputedStyle(document.querySelector('#stats .stats-race__row')).backgroundColor);
      assert.equal(card, 'rgba(13, 18, 44, 0.9)');
      assertNoErrors();
    }

    /* ---------- 2) "ikke endnu" kan læses ---------- */
    {
      const { context, page, assertNoErrors } = await tools.open(browser, { viewport: { width: 1280, height: 900 } });
      cleanup(context);
      await page.goto(`${server.url}/?still=1&journey=2d#stats`);
      await helpers.waitForSynced(page);
      await page.waitForSelector('#stats .stats-step--locked');
      await page.waitForSelector('#stats .stats-month--future');
      const report = await page.evaluate(() => {
        const parse = text => {
          const match = text.match(/rgba?\(([^)]+)\)/);
          const [r, g, b, a = 1] = match[1].split(/[\s,/]+/).filter(Boolean).map(Number);
          return { r, g, b, a };
        };
        const over = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
        const luminance = colour => {
          const channel = value => { const x = value / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
          return 0.2126 * channel(colour.r) + 0.7152 * channel(colour.g) + 0.0722 * channel(colour.b);
        };
        const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
        // Baggrunden bag et element: lagene (farver og gennemsnittet af gradienternes farver) op til
        // det første uigennemsigtige, lagt oven på sidens mørkeste rum. Gennemsigtighed tælles med.
        const backdrop = node => {
          const layers = [];
          let opacity = 1;
          for (let at = node; at && at.nodeType === 1; at = at.parentElement) {
            const style = getComputedStyle(at);
            opacity *= Number(style.opacity);
            const stops = [...style.backgroundImage.matchAll(/rgba?\([^)]+\)/g)].map(match => parse(match[0]));
            if (stops.length) layers.push(stops.reduce((sum, stop) => ({ r: sum.r + stop.r / stops.length, g: sum.g + stop.g / stops.length, b: sum.b + stop.b / stops.length, a: sum.a + stop.a / stops.length }), { r: 0, g: 0, b: 0, a: 0 }));
            const colour = parse(style.backgroundColor);
            if (colour.a > 0) layers.push(colour);
            if (layers.length && layers.at(-1).a >= 1) break;
          }
          let base = { r: 7, g: 11, b: 30, a: 1 };
          for (const layer of layers.reverse()) base = over(layer, base);
          return { base, opacity };
        };
        const text = node => {
          const { base, opacity } = backdrop(node);
          const colour = parse(getComputedStyle(node).color);
          return { text: node.textContent.trim(), contrast: ratio(over({ ...colour, a: colour.a * opacity }, base), base) };
        };
        const future = document.querySelector('.stats-month--future .stats-month__bar');
        const dashed = parse(getComputedStyle(future, '::before').borderTopColor);
        const card = backdrop(future).base;
        return {
          locked: [...document.querySelectorAll('.stats-step--locked .stats-step__title, .stats-step--locked .stats-step__min, .stats-step--locked .stats-step__level')].map(text),
          months: [...document.querySelectorAll('.stats-month--future .stats-month__label')].map(text),
          bar: ratio(over(dashed, card), card),
          // og de ser stadig ud som "ikke endnu": låst trin er fladere end et nået, fremtidens navne tyndere
          lockedLooksLocked: getComputedStyle(document.querySelector('.stats-step--locked .stats-step__block')).backgroundImage !== getComputedStyle(document.querySelector('.stats-step:not(.stats-step--locked) .stats-step__block')).backgroundImage,
          futureThinner: Number(getComputedStyle(document.querySelector('.stats-month--future .stats-month__label')).fontWeight) < Number(getComputedStyle(document.querySelector('.stats-month:not(.stats-month--future) .stats-month__label')).fontWeight)
        };
      });
      assert.ok(report.locked.length >= 3, 'der skal være låste ranger at se på');
      for (const entry of [...report.locked, ...report.months]) assert.ok(entry.contrast >= 4.5, `"${entry.text}" har kontrast ${entry.contrast.toFixed(2)}`);
      assert.ok(report.bar >= 3, `den stiplede søjle har kontrast ${report.bar.toFixed(2)}`);
      assert.ok(report.lockedLooksLocked, 'låste ranger skal se anderledes ud end nåede');
      assert.ok(report.futureThinner, 'fremtidige måneder skal se anderledes ud end forbi');
      assertNoErrors();
    }
  }
};
