// S45: To enheder, én bog. Hugo skriver "Vildheks: Ildprøven" i "Ny bog læst?" på tabletten, og
// formularen kobler til bogen på hans hylde. Imens trykker mor "Færdig!" for samme bog på sin telefon.
// Tabletten synkroniserer, før Hugo trykker "Send": siderne må kun tælle med én gang, og Hugo får
// at vide, at bogen allerede er sendt afsted.
const assert = require('node:assert/strict');
const { tools } = require('./25-shelf-add-and-progress.e2e.cjs');

const TITLE = 'Vildheks: Ildprøven';   // står under "Læser nu" på Hugos hylde, 160 sider

module.exports = {
  name: 'S45 finish-while-typing',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const { demoOperations } = await helpers.importEsm('dev/demo.mjs');
    const id = demoOperations.find(op => op.item?.title === TITLE).item.id;
    const server = await tools.start({ port, helpers, cleanup });
    const tablet = (await tools.open({ browser, helpers, cleanup, server, hash: '?journey=2d#home' }));
    const phone = (await tools.open({ browser, helpers, cleanup, server, hash: '#shelf/hugo' }));
    const B = tablet.page;
    const A = phone.page;
    await helpers.waitForTotal(B, expected.total);

    // Tabletten: Hugo skriver titlen, og formularen kobler til hyldebogen.
    await B.click('.add [data-value="hugo"]');
    await B.fill('#add-form [name="title"]', TITLE);
    assert.equal(await B.getAttribute(`.shelf-chip[data-id="${id}"]`, 'aria-pressed'), 'true');
    assert.equal(await B.inputValue('#add-form [name="pages"]'), '160');

    // Telefonen: "Færdig!" for samme bog.
    const card = A.locator(`.reading[data-id="${id}"]`);
    await card.getByRole('button', { name: 'Færdig! 🚀' }).click();
    await tools.sheet(A).getByRole('button', { name: 'Send siderne afsted 🚀' }).click();
    await tools.closed(A);
    await tools.onServer(helpers, server, op => op.type === 'shelf' && op.item.id === id && op.item.finishedAt, 'telefonens "Færdig!" nåede ikke serveren');

    // Tabletten synkroniserer, mens Hugo stadig står i formularen.
    await B.evaluate(() => dispatchEvent(new Event('online')));
    await helpers.waitForTotal(B, expected.total + 160);
    assert.equal(await B.inputValue('#add-form [name="title"]'), TITLE, 'det skrevne bliver stående');

    // Hugo trykker to gange hurtigt efter hinanden (et dobbelttryk).
    await B.evaluate(() => {
      const button = document.querySelector('.add__submit');
      button.click();
      button.click();
    });
    await helpers.waitForText(B, '#notice', `“${TITLE}” er allerede sendt afsted — siderne tæller med.`);
    // Formularen er tømt, så et tryk mere ikke kan tælle siderne igen — og det andet tryk bad ikke
    // om titlen på en bog, der lige er sendt.
    assert.equal(await B.inputValue('#add-form [name="title"]'), '');
    assert.equal(await B.inputValue('#add-form [name="pages"]'), '');
    assert.equal(await B.locator('#add-missing').isHidden(), true, 'et dobbelttryk må ikke bede om titlen');
    // Lidt senere siger knappen igen, hvad der mangler. Den ser slukket ud (aria-disabled), men kan
    // trykkes — Playwright regner den for slået fra.
    await helpers.waitUntil(async () => {
      await B.click('.add__submit', { force: true });
      return !(await B.locator('#add-missing').isHidden());
    }, 'knappen sagde aldrig igen, hvad der mangler');
    await helpers.waitForText(B, '#add-missing', 'Skriv bogens titel.');

    // Bogen findes én gang, og familiens sider er steget med bogens sider præcis én gang.
    await helpers.waitForSynced(B);
    const state = await tools.state(B, helpers);
    assert.deepEqual(state.books.filter(book => book.title === TITLE && !book.deletedAt).map(book => book.id), [id]);
    assert.equal(tools.total(state), expected.total + 160);
    assert.equal(await B.getAttribute('#hero-total', 'data-value'), String(expected.total + 160));
    const onServer = helpers.serverOperations(server).filter(op => op.type === 'upsert' && op.book.title === TITLE);
    assert.deepEqual([...new Set(onServer.map(op => op.book.id))], [id], 'serveren har kun den ene bog');
    tablet.assertNoErrors();
    phone.assertNoErrors();
  }
};
