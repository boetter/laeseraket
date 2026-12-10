// S72: Appen står åben i to faner på samme enhed, og den ene ligger i baggrunden. Familien runder
// 20.000 sider i den forreste fane, ser præmiekortet og lukker det: så er præmien fejret på enheden.
// Fanen i baggrunden havde også præmien i kø. Den må ikke bringe den tilbage — heller ikke når den
// selv får en ny bedrift i kø og gemmer sin kø (før skrev den præmien tilbage i det skyldige, og
// kortet kom igen, både i den selv og i enhver ny fane).
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { partyLog, prefsOf, prizeEvents, watchParty, watchPrize } = require('./party-watch.cjs');
const { closePrize, drain, nothingNew, openTab, prizeFamily } = require('./party-steps.cjs');

// I prøvens browser er alle faner "fremme": her bestemmer prøven, om en fane ligger i baggrunden.
async function hideable(context) {
  await context.addInitScript(() => {
    let hidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
    window.__setHidden = value => {
      hidden = value;
      document.dispatchEvent(new Event('visibilitychange'));
    };
  });
}

const kinds = async page => (await partyLog(page)).map(entry => entry.what.split(' ')[0]);
const PRIZE = ['party-headline', 'party-prize'];

module.exports = {
  name: 'S72 celebrate-prize-hidden-tab',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const server = cleanup(await prizeFamily(helpers, port));
    const { context, page: front, assertNoErrors } = await helpers.openPage(browser);
    cleanup(context);
    await hideable(context);
    await watchParty(context);
    await watchPrize(context);
    const before = expected.total + 10_000;
    await front.goto(`${server.url}/?journey=2d`);
    await helpers.waitForSynced(front);
    await helpers.waitForTotal(front, before);
    await front.locator('.party-layer').waitFor({ state: 'attached' });
    const back = await openTab(context, helpers, server, before);
    await back.page.evaluate(() => window.__setHidden(true));

    // Familien runder målet i den forreste fane; fanen i baggrunden hører det gennem lageret og
    // sætter præmien i kø, men fejrer ikke for tomme vægge.
    await helpers.addBook(front, { reader: 'jacob', title: 'Den sidste bog', pages: 400 });
    await helpers.waitForTotal(front, before + 400);
    await helpers.waitForTotal(back.page, before + 400);
    await front.locator('dialog.party-prize[open]').waitFor();
    await closePrize(helpers, front);
    assert.deepEqual(await kinds(front), PRIZE, 'præmien én gang i den forreste fane');
    assert.deepEqual(await kinds(back.page), [], 'fanen i baggrunden har intet vist');
    assertNoErrors();
    await front.close();

    // En anden enhed: Hugo læser en tyk bog og stiger i rang. Fanen i baggrunden henter den selv,
    // sætter rangen i kø og gemmer sin kø — uden præmien, som familien har lukket.
    const at = new Date().toISOString();
    const book = { id: randomUUID(), title: 'Hugos tykke bog', author: '', pages: 600, reader: 'hugo', emoji: '🤩', comment: '', date: at.slice(0, 10), createdAt: at, updatedAt: at, deletedAt: null };
    await helpers.apiPost(server, { operationId: randomUUID(), type: 'upsert', createdAt: at, book });
    await back.page.evaluate(() => dispatchEvent(new Event('online')));
    await helpers.waitForTotal(back.page, before + 1000);
    await helpers.waitUntil(async () => Object.keys((await prefsOf(helpers, back.page)).owed).some(key => key.startsWith('rank:hugo:')), 'Hugos rang kom aldrig i kø i fanen i baggrunden');
    assert.equal(Object.hasOwn((await prefsOf(helpers, back.page)).owed, 'milestone:100'), false, 'præmien er ikke skrevet tilbage i det skyldige');
    assert.deepEqual(await kinds(back.page), [], 'fanen i baggrunden har stadig intet vist');

    // En ny fane, mens den anden stadig ligger i baggrunden: Hugos rang skyldes og bliver fejret —
    // præmien kommer ikke igen.
    const fresh = await openTab(context, helpers, server, before + 1000);
    await helpers.waitUntil(async () => (await kinds(fresh.page)).length > 0, 'Hugos rang blev aldrig fejret i den nye fane');
    await drain(helpers, fresh.page);
    const shown = await kinds(fresh.page);
    assert.equal(shown.some(what => PRIZE.includes(what)), false, `præmien kom igen i den nye fane: ${shown.join(', ')}`);
    assert.deepEqual(await prizeEvents(fresh.page), [], 'kortet åbnede ikke i den nye fane');
    fresh.assertNoErrors();
    await fresh.page.close();

    // Fanen kommer frem fra baggrunden: præmien er lukket, og rangen er fejret i den anden fane.
    await back.page.evaluate(() => window.__setHidden(false));
    await nothingNew(helpers, server, back.page, 0, 'Lille bog');
    assert.deepEqual(await prizeEvents(back.page), [], 'kortet åbnede ikke i fanen fra baggrunden');
    back.assertNoErrors();
  }
};
