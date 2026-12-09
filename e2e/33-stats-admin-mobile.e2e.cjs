// S33: På en telefon (390 × 844) scroller hverken Statistik eller Data sidelæns,
// og alle 12 månedssøjler står inde i diagrammet.
const assert = require('node:assert/strict');
const { tools } = require('./30-stats-numbers.e2e.cjs');

const noSideScroll = page => page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, view: innerWidth }));

module.exports = {
  name: 'S33 stats-admin-mobile',
  async run({ browser, port, helpers, cleanup }) {
    const { demoOperations } = await helpers.importEsm('dev/demo.mjs');
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    await helpers.devPost(server, 'seed', demoOperations);
    for (const width of [390, 360]) {
      const { context, page, assertNoErrors } = await tools.open(browser, { viewport: { width, height: 844 }, hasTouch: true });
      cleanup(context);
      await page.goto(`${server.url}/next.html#stats`);
      await helpers.waitForSynced(page);
      await page.waitForSelector('.stats-medals__card');
      const stats = await noSideScroll(page);
      assert.ok(stats.scroll <= stats.view, `Statistik scroller sidelæns ved ${width} px: ${stats.scroll}`);
      const chart = await page.evaluate(() => {
        const box = document.querySelector('.stats-chart').getBoundingClientRect();
        return [...document.querySelectorAll('.stats-month')].map(month => {
          const own = month.getBoundingClientRect();
          const total = month.querySelector('.stats-month__total').getBoundingClientRect();
          return { inside: own.left >= box.left - 0.5 && own.right <= box.right + 0.5 && own.width > 10, totalFits: total.width <= own.width + 6 };
        });
      });
      assert.equal(chart.length, 12);
      assert.ok(chart.every(month => month.inside), `en månedssøjle stikker ud ved ${width} px`);
      assert.ok(chart.every(month => month.totalFits), `et måneds-tal er bredere end sin søjle ved ${width} px`);
      // Smalle søjler viser forkortede tal: 1,8k i stedet for 1.791.
      assert.match(await page.locator('.stats-month[data-month="2026-08"] .stats-month__short').innerText(), /^\d+(,\d)?k$|^\d{1,3}$/);
      await page.click('.tab[data-view="admin"]');
      await page.waitForSelector('#admin .admin-trash');
      const admin = await noSideScroll(page);
      assert.ok(admin.scroll <= admin.view, `Data scroller sidelæns ved ${width} px: ${admin.scroll}`);
      for (const selector of ['[data-action="sync-now"]', '[data-action="export-json"]', '[data-action="export-csv"]', '.admin-file', '.admin-trash [data-id] button']) {
        const box = await page.locator(`#admin ${selector}`).first().boundingBox();
        assert.ok(box.height >= 44 && box.width >= 44, `${selector} er for lille at ramme: ${box.width}×${box.height}`);
      }
      assertNoErrors();
    }
  }
};
