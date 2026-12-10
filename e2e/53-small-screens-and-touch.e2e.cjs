// S53: Små skærme og fingre.
// 1) 320 px (iPhone SE 1, iPad Slide Over): Boghylder og Statistik ruller ikke sidelæns, og
//    førerens navn i "Kapløbet" støder ikke ind i sidetallet.
// 2) Alle felter har mindst 16 px skrift (ellers zoomer iOS hele siden ind ved et tryk), og
//    "Fortryd" i beskeden nederst er mindst 44 px høj.
// 3) Alt, man trykker på, har touch-action: manipulation (intet dobbelttryk-zoom) — skyderen ikke.
// 4) Statistikkens overskrifter siger "Kapløbet mod 5.000, tryk …" — ikke "5.000tryk".
// 5) iPhone på tværs: indholdet går fri af kameraets hak (env(safe-area-inset-*)); uden hak er
//    alt, som det var. Hakket kan kun efterlignes i Chromium.
// 6) Første besøg på en langsom telefon: mens forsidens moduler kommer, står en stille pladsholder,
//    så sidefoden ikke svæver midt på skærmen.
const assert = require('node:assert/strict');
const { tools } = require('./30-stats-numbers.e2e.cjs');

const sideScroll = page => page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, view: document.documentElement.clientWidth }));

async function show(page, helpers, view, param = '') {
  await page.evaluate(([name, extra]) => { location.hash = extra ? `#${name}/${extra}` : `#${name}`; }, [view, param]);
  await helpers.waitFor(page, id => {
    const root = document.getElementById(id);
    return root && !root.hidden && root.querySelector('.section-title, .card');
  }, view);
}

module.exports = {
  name: 'S53 small-screens-and-touch',
  async run({ browser, port, helpers, cleanup }) {
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    const chromium = browser.browserType().name() === 'chromium';

    /* ---------- 1) 320 px ---------- */
    {
      const { context, page, assertNoErrors } = await tools.open(browser, { viewport: { width: 320, height: 640 }, hasTouch: true });
      cleanup(context);
      await page.goto(`${server.url}/?still=1&journey=2d#home`);
      await helpers.waitForSynced(page);

      let emptyShelves = 0;
      for (const reader of ['marie', 'jacob', 'alfred', 'hugo']) {
        await show(page, helpers, 'shelf', reader);
        await helpers.waitFor(page, id => document.querySelector(`#shelf .reader-${id}`), reader);
        await page.waitForSelector('#shelf .empty-state, #shelf .reading-list');
        emptyShelves += await page.locator('#shelf .empty-state .btn').count();
        const shelf = await sideScroll(page);
        assert.ok(shelf.scroll <= shelf.view, `Boghylden (${reader}) ruller sidelæns ved 320 px: ${shelf.scroll}`);
      }
      assert.ok(emptyShelves > 0, 'mindst én hylde skal vise "Jeg er gået i gang med en bog" (den knap var for bred)');

      await show(page, helpers, 'stats');
      await page.waitForSelector('#stats .stats-race__row');
      await page.waitForSelector('#stats .stats-chart-card table');
      const stats = await sideScroll(page);
      assert.ok(stats.scroll <= stats.view, `Statistik ruller sidelæns ved 320 px: ${stats.scroll}`);
      const clashes = await page.evaluate(() => [...document.querySelectorAll('.stats-race__row')].flatMap(row => {
        const range = document.createRange();
        range.selectNodeContents(row.querySelector('.stats-race__name'));
        const name = range.getBoundingClientRect();
        const numbers = row.querySelector('.stats-race__numbers').getBoundingClientRect();
        const overlap = name.left < numbers.right && numbers.left < name.right && name.top < numbers.bottom && numbers.top < name.bottom;
        return overlap ? [row.querySelector('.stats-race__name').textContent] : [];
      }));
      assert.deepEqual(clashes, [], 'et navn i Kapløbet ligger oven i sidetallet ved 320 px');

      // 4) Overskrifterne: tippet er skilt fra navnet med en pause.
      const headings = await page.locator('#stats h2').evaluateAll(nodes => nodes.map(node => node.textContent));
      assert.ok(headings.some(text => text.startsWith('Kapløbet mod 5.000')), headings.join(' | '));
      for (const name of ['Kapløbet mod 5.000', 'Medaljetavlen']) {
        const snapshot = await page.locator('#stats h2', { hasText: name }).ariaSnapshot();
        assert.match(snapshot, new RegExp(`${name.replace('.', '\\.')}\\s*,\\s*tryk`), snapshot);
      }
      await show(page, helpers, 'admin');
      const admin = await sideScroll(page);
      assert.ok(admin.scroll <= admin.view, `Data ruller sidelæns ved 320 px: ${admin.scroll}`);
      assertNoErrors();
    }

    /* ---------- 2) og 3) felter, Fortryd og fingre ---------- */
    {
      const { context, page, assertNoErrors } = await tools.open(browser, { viewport: { width: 390, height: 844 }, hasTouch: true });
      cleanup(context);
      await page.goto(`${server.url}/?still=1&journey=2d#home`);
      await helpers.waitForSynced(page);
      await page.waitForSelector('#home .filters select');

      const small = await page.evaluate(() => [...document.querySelectorAll('input, select, textarea')]
        .filter(field => field.type !== 'hidden' && field.type !== 'range' && field.getClientRects().length)
        .map(field => [field.name || field.type, parseFloat(getComputedStyle(field).fontSize)])
        .filter(([, size]) => size < 16));
      assert.deepEqual(small, [], 'felter under 16 px får iOS til at zoome ind');

      const touch = await page.evaluate(() => {
        const range = document.createElement('input');
        range.type = 'range';
        document.body.append(range);
        const result = {
          missing: [...document.querySelectorAll('button, a[href], select, input:not([type="range"]), [role="button"]')]
            .filter(node => node.getClientRects().length && !['manipulation', 'pan-y'].includes(getComputedStyle(node).touchAction))
            .map(node => `${node.tagName.toLowerCase()}.${node.className}`),
          tabs: getComputedStyle(document.querySelector('.tab')).touchAction,
          slider: getComputedStyle(range).touchAction
        };
        range.remove();
        return result;
      });
      assert.deepEqual(touch.missing, [], 'knapper uden touch-action: manipulation');
      assert.equal(touch.tabs, 'manipulation');
      assert.equal(touch.slider, 'auto', 'skyderen skal selv styre sine træk');

      const before = Number(await page.getAttribute('#hero-total', 'data-value'));
      await helpers.addBook(page, { reader: 'alfred', title: 'Den lille prins', pages: 96 });
      await helpers.waitForTotal(page, before + 96);
      const undo = page.locator('#notice button', { hasText: 'Fortryd' });
      await undo.waitFor();
      const box = await undo.boundingBox();
      assert.ok(box.height >= 44 && box.width >= 44, `"Fortryd" er ${box.width}×${box.height} px`);
      await undo.click();
      await helpers.waitForTotal(page, before);
      assertNoErrors();
    }

    /* ---------- 5) iPhone på tværs ---------- */
    {
      const { context, page, assertNoErrors } = await tools.open(browser, { viewport: { width: 844, height: 390 }, hasTouch: true });
      cleanup(context);
      await page.goto(`${server.url}/?still=1&journey=2d#home`);
      await helpers.waitForSynced(page);
      const plain = await page.evaluate(() => {
        const style = getComputedStyle(document.querySelector('.app'));
        return [style.paddingLeft, style.paddingRight, style.paddingTop];
      });
      assert.deepEqual(plain, ['28px', '28px', '22px'], 'uden hak er kanterne som før');
      if (chromium) {
        const cdp = await context.newCDPSession(page);
        await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { left: 47, right: 47, top: 0, bottom: 21 } });
        await helpers.waitFor(page, () => getComputedStyle(document.querySelector('.app')).paddingLeft === '47px');
        const notch = await page.evaluate(() => ({
          right: getComputedStyle(document.querySelector('.app')).paddingRight,
          title: document.querySelector('.brand h1').getBoundingClientRect().left
        }));
        assert.equal(notch.right, '47px');
        assert.ok(notch.title >= 47, `titlen starter ved ${notch.title} px — under hakket`);
      }
      assertNoErrors();
    }

    /* ---------- 6) mens forsiden hentes ---------- */
    {
      const { context, page, assertNoErrors } = await tools.open(browser, { viewport: { width: 390, height: 844 }, hasTouch: true });
      cleanup(context);
      // Forsidens modul holdes tilbage, til pladsholderen er målt.
      let releaseHome;
      const homeHeld = new Promise(resolve => { releaseHome = resolve; });
      await page.route(/\/src\/ui\/home\.js$/, async route => { await homeHeld; await route.continue(); });
      await page.goto(`${server.url}/?still=1&journey=2d#home`, { waitUntil: 'commit' });
      await page.waitForSelector('#home .home-wait');
      const waiting = await page.evaluate(() => ({
        text: document.querySelector('#home').textContent.trim(),
        footer: document.querySelector('.footer').getBoundingClientRect().top,
        fold: innerHeight
      }));
      assert.equal(waiting.text, '', 'pladsholderen har ingen tekst');
      assert.ok(waiting.footer >= waiting.fold, `sidefoden står ved ${waiting.footer} px, over folden (${waiting.fold} px)`);
      releaseHome();
      await helpers.waitForSynced(page);
      await page.waitForSelector('#home .counter');
      assert.equal(await page.locator('.home-wait').count(), 0, 'pladsholderen forsvinder, når forsiden er bygget');
      assertNoErrors();
    }

    /* ---------- telefonens bundbjælke og ark uden hak ---------- */
    {
      const { context, page, assertNoErrors } = await tools.open(browser, { viewport: { width: 390, height: 844 }, hasTouch: true });
      cleanup(context);
      await page.goto(`${server.url}/?still=1&journey=2d#home`);
      await helpers.waitForSynced(page);
      const phone = await page.evaluate(() => {
        const app = getComputedStyle(document.querySelector('.app'));
        const tabs = document.querySelector('.tabs').getBoundingClientRect();
        return { app: [app.paddingLeft, app.paddingRight, app.paddingTop], tabs: [tabs.left, innerWidth - tabs.right] };
      });
      assert.deepEqual(phone, { app: ['14px', '14px', '16px'], tabs: [10, 10] }, 'telefonens kanter er som før');
      assertNoErrors();
    }
  }
};
