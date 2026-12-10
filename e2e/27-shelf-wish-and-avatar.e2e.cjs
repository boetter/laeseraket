// S27: En ønskebog bliver til "Læser nu", en bog fjernes og fortrydes, og en ny figur gemmes —
// alt sammen helt ned i lageret og op på serveren.
const assert = require('node:assert/strict');
const { tools } = require('./25-shelf-add-and-progress.e2e.cjs');

const findItem = (state, id) => state.shelf.find(item => item.id === id);

module.exports = {
  name: 'S27 shelf-wish-and-avatar',
  async run({ browser, port, helpers, cleanup }) {
    const server = await tools.start({ port, helpers, cleanup });
    const { page, assertNoErrors } = await tools.open({ browser, helpers, cleanup, server, hash: '#shelf/hugo' });

    /* ---------- ønske → læser nu ---------- */
    const wish = page.getByRole('button', { name: 'Vil læse: Hobbitten' });
    await wish.waitFor();
    const id = await wish.getAttribute('data-id');
    await wish.click();
    const sheet = tools.sheet(page);
    assert.equal(await sheet.locator('h2').textContent(), 'Hobbitten');
    assert.match(await sheet.textContent(), /310 sider/);
    await sheet.getByRole('button', { name: '📖 Jeg er gået i gang!' }).click();
    await tools.closed(page);
    await helpers.waitForText(page, '#notice', 'God læselyst! “Hobbitten” er flyttet til Læser nu.');
    await page.locator(`.reading[data-id="${id}"]`).waitFor();
    assert.equal(await page.locator(`.cover--wish[data-id="${id}"]`).count(), 0);
    assert.match(await page.locator(`.reading[data-id="${id}"] .reading__progress`).textContent(), /Ikke begyndt endnu\s*0 %/);
    let state = await tools.state(page, helpers);
    assert.equal(findItem(state, id).status, 'reading');
    assert.ok(findItem(state, id).startedAt, 'startdatoen er sat');
    await tools.onServer(helpers, server, op => op.type === 'shelf' && op.item.id === id && op.item.status === 'reading', 'statusskiftet nåede ikke serveren');

    /* ---------- fjern + fortryd ---------- */
    await page.getByRole('button', { name: 'Mere om Hobbitten' }).click();
    await tools.sheet(page).getByRole('button', { name: '🗑️ Fjern fra hylden' }).click();
    await tools.closed(page);
    await helpers.waitForText(page, '#notice', '“Hobbitten” er fjernet fra hylden.');
    await page.locator(`.reading[data-id="${id}"]`).waitFor({ state: 'detached' });
    state = await tools.state(page, helpers);
    assert.ok(findItem(state, id).deletedAt, 'bogen er markeret som fjernet (ikke slettet)');
    await tools.onServer(helpers, server, op => op.type === 'shelf' && op.item.id === id && op.item.deletedAt, 'fjernelsen nåede ikke serveren');

    await page.locator('#notice').getByRole('button', { name: 'Fortryd' }).click();
    await page.locator(`.reading[data-id="${id}"]`).waitFor();
    await helpers.waitForText(page, '#notice', '“Hobbitten” står på hylden igen.');
    state = await tools.state(page, helpers);
    assert.equal(findItem(state, id).deletedAt, null);
    assert.equal(findItem(state, id).status, 'reading');
    await helpers.waitUntil(() => {
      const ops = helpers.serverOperations(server).filter(op => op.type === 'shelf' && op.item.id === id);
      const latest = ops.sort((a, b) => (a.item.updatedAt < b.item.updatedAt ? 1 : -1))[0];
      return latest && latest.item.deletedAt === null;
    }, 'fortrydelsen nåede ikke serveren');

    /* ---------- tilbage på ønskehylden via ⋯ ---------- */
    await page.getByRole('button', { name: 'Mere om Hobbitten' }).click();
    await tools.sheet(page).getByRole('button', { name: '🔭 Flyt til ønskehylden' }).click();
    await tools.closed(page);
    await page.locator(`.cover--wish[data-id="${id}"]`).waitFor();
    assert.equal(findItem(await tools.state(page, helpers), id).status, 'wish');

    /* ---------- ny figur til Alfred ---------- */
    await page.locator('.shelf-head [data-reader="alfred"]').click();
    await helpers.waitFor(page, () => location.hash === '#shelf/alfred');
    await helpers.waitForText(page, '.profile__name', 'Alfred');
    assert.equal(await page.textContent('.profile__avatar .avatar'), 'A', 'uden figur ses forbogstavet');
    await page.getByRole('button', { name: 'Skift figur' }).click();
    const avatars = tools.sheet(page);
    assert.equal(await avatars.locator('[aria-pressed="true"]').count(), 0);
    await avatars.getByRole('button', { name: 'Vælg figuren 🐙' }).click();
    await tools.closed(page);
    await helpers.waitForText(page, '#notice', 'Ny figur: 🐙');
    await helpers.waitForText(page, '.profile__avatar .avatar', '🐙');
    await helpers.waitForText(page, '.shelf-head [data-reader="alfred"]', '🐙');
    state = await tools.state(page, helpers);
    assert.equal(state.profiles.alfred.avatar, '🐙');
    await tools.onServer(helpers, server, op => op.type === 'profile' && op.reader === 'alfred' && op.avatar === '🐙', 'figuren nåede ikke serveren');

    // Valget af læser huskes på enheden.
    await page.evaluate(() => { location.hash = '#shelf'; });
    await page.reload();
    await helpers.waitForSynced(page);
    await helpers.waitForText(page, '.profile__name', 'Alfred');
    assertNoErrors();
  }
};
