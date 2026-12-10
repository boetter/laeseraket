// S50: "Flyv med" igen og igen. Hver tur må ikke efterlade en ekstra billedløkke: ellers bliver
// hver tur langsommere end den forrige, og siden hakker mere og mere, til barnet forlader forsiden.
// Vi tæller de ventende requestAnimationFrame-kald før den første tur og efter den tredje.
const assert = require('node:assert/strict');

module.exports = {
  name: 'S50 journey-rides-no-extra-loops',
  async run({ browser, port, helpers, cleanup }) {
    const server = cleanup(await helpers.startServer(port, { seed: true }));
    const a = await helpers.openPage(browser, { reducedMotion: 'no-preference', viewport: { width: 520, height: 700 } });
    cleanup(a.context);
    await a.context.addInitScript(() => {
      const original = window.requestAnimationFrame.bind(window);
      const cancel = window.cancelAnimationFrame.bind(window);
      const waiting = new Set();
      window.__pendingFrames = () => waiting.size;
      window.requestAnimationFrame = (callback) => {
        const handle = original((now) => {
          waiting.delete(handle);
          callback(now);
        });
        waiting.add(handle);
        return handle;
      };
      window.cancelAnimationFrame = (handle) => {
        waiting.delete(handle);
        cancel(handle);
      };
    });
    // En lille scene, så turene også går hurtigt uden grafikkort.
    await a.page.goto(`${server.url}/dev/journey.html?mode=3d&w=360&h=260&share=0.6`);
    await helpers.waitFor(a.page, () => window.__journeyReady === '3d');
    await helpers.waitFor(a.page, () => window.__journey.canRide() && window.__pendingFrames() > 0);
    const before = await a.page.evaluate(() => window.__pendingFrames());

    for (let ride = 1; ride <= 3; ride += 1) {
      // Turen svarer først, når den er helt slut og kameraet er hjemme igen.
      await a.page.evaluate((index) => {
        // En fejring midt i turen beder også om billeder.
        if (index === 2) window.__journey.celebrate('milestone', 0.5);
        return window.__journey.ride();
      }, ride);
      const now = await a.page.evaluate(() => window.__pendingFrames());
      assert.equal(now, before, `efter tur ${ride} venter ${now} billeder — før den første tur ${before}`);
    }
    a.assertNoErrors();
  }
};
