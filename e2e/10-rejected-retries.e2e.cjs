// S10: En afvist ændring er ikke tabt. Når ventetiden er gået, sendes den op igen —
// (1) efter en enkelt 422, og (2) efter en tilbagerulning til den gamle server, der hverken
// kender hyldebøger eller figurer, og (3) når den gamle app imens har gemt oven i den afviste hyldebog.
// Hver gang når ændringen frem præcis én gang, og listen tømmes.
const assert = require('node:assert/strict');
const { NETWORK_DOWN } = require('./helpers.cjs');

// Browseren logger selv 422-svarene; det er netop dem, scenariet fremprovokerer. Serverne skiftes
// desuden ud undervejs på samme port, så et forsøg på at synkronisere kan ramme det øjeblik,
// hvor ingen svarer.
const ALLOW = [/status of 422/, /journey\.css/, /MIME type/, ...NETWORK_DOWN];
const TWO_HOURS = 2 * 60 * 60 * 1000;

async function rejectedList(page, helpers) {
  return JSON.parse((await helpers.readStorage(page, helpers.KEYS.rejected)) || '[]');
}

// Skriver ventetiden af: hver afvist ændring lader, som om den blev afvist for to timer siden.
async function ageRejected(page, helpers) {
  await page.evaluate(([key, age]) => {
    const list = JSON.parse(localStorage.getItem(key) || '[]');
    const at = new Date(Date.now() - age).toISOString();
    localStorage.setItem(key, JSON.stringify(list.map(entry => ({ ...entry, at }))));
  }, [helpers.KEYS.rejected, TWO_HOURS]);
}

async function chipHidden(page) {
  await page.waitForSelector('#sync-problem[hidden]', { state: 'attached', timeout: 10_000 });
}

async function singleRejection({ browser, port, helpers, cleanup, expected }) {
  const server = cleanup(await helpers.startServer(port, { seed: true }));
  const { context, page, assertNoErrors } = await helpers.openPage(browser, { allow: ALLOW });
  cleanup(context);
  await page.goto(`${server.url}/`);
  await helpers.waitForSynced(page);

  const title = 'Afvist én gang';
  await helpers.devPost(server, 'fail', { target: 'operations', status: 422, count: 1 });
  await helpers.addBook(page, { reader: 'marie', title, pages: 70 });
  await helpers.waitUntil(async () => (await rejectedList(page, helpers)).some(entry => entry.operation?.book?.title === title), 'bogen skal være afvist');
  await helpers.waitForSynced(page);
  await helpers.waitForText(page, '#sync-problem', '1 ændring kunne ikke gemmes');
  assert.ok(!helpers.serverOperations(server).some(op => op.book?.title === title));

  await ageRejected(page, helpers);
  await page.reload();
  await helpers.waitForSynced(page);
  await helpers.waitUntil(async () => (await helpers.readStorage(page, helpers.KEYS.rejected)) === '[]', 'listen over afviste ændringer skal blive tom');
  assert.equal(helpers.serverOperations(server).filter(op => op.book?.title === title).length, 1, 'bogen er på serveren præcis én gang');
  await chipHidden(page);
  await helpers.waitForTotal(page, expected.total + 70);
  // Endnu en runde må ikke sende den igen.
  await page.reload();
  await helpers.waitForSynced(page);
  assert.equal(helpers.serverOperations(server).filter(op => op.book?.title === title).length, 1);
  assertNoErrors();
}

async function rollback({ browser, port, helpers, cleanup }) {
  // Netlify er rullet tilbage: den frosne gamle server svarer på det samme lager.
  const oldServer = cleanup(await helpers.startServer(port, { seed: true, handlers: 'fixtures/v2-server' }));
  const { context, page, assertNoErrors } = await helpers.openPage(browser, { allow: ALLOW });
  cleanup(context);
  await page.goto(`${oldServer.url}/#shelf/hugo`);
  await helpers.waitForSynced(page);

  // En ny hyldebog gennem arket.
  const title = 'Ronja Røverdatter';
  await page.click('.shelf-head > .btn');
  const sheet = page.locator('dialog[open]');
  await sheet.locator('[name="title"]').fill(title);
  await sheet.locator('[name="pages"]').fill('240');
  await sheet.getByRole('button', { name: 'Sæt på hylden' }).click();
  await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 5000 });
  await page.locator('.reading', { hasText: title }).waitFor();

  // En ny figur.
  await page.getByRole('button', { name: 'Skift figur' }).click();
  await page.locator('dialog[open]').getByRole('button', { name: 'Vælg figuren 🐙' }).click();
  await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 5000 });

  await helpers.waitUntil(async () => (await rejectedList(page, helpers)).length === 2, 'den gamle server skal afvise både hyldebogen og figuren');
  await helpers.waitForSynced(page);
  const rejected = await rejectedList(page, helpers);
  assert.deepEqual(rejected.map(entry => [entry.operation.type, entry.status]).sort(), [['profile', 422], ['shelf', 422]]);
  await helpers.waitForText(page, '#sync-problem', '2 ændringer kunne ikke gemmes');
  assert.equal(helpers.serverOperations(oldServer).filter(op => op.type === 'shelf' || op.type === 'profile').length, 0);

  // Den nye server er tilbage på samme adresse og samme lager.
  const blobs = oldServer.blobs;
  await oldServer.close();
  const newServer = cleanup(await helpers.startServer(port, { blobs }));
  await ageRejected(page, helpers);
  await page.reload();
  await helpers.waitForSynced(page);
  await helpers.waitUntil(async () => (await helpers.readStorage(page, helpers.KEYS.rejected)) === '[]', 'listen over afviste ændringer skal blive tom');
  const operations = helpers.serverOperations(newServer);
  assert.equal(operations.filter(op => op.type === 'shelf' && op.item.title === title).length, 1, 'hyldebogen er på serveren præcis én gang');
  assert.equal(operations.filter(op => op.type === 'profile' && op.reader === 'hugo' && op.avatar === '🐙').length, 1, 'figuren er på serveren præcis én gang');
  await chipHidden(page);
  const state = await (await fetch(`${newServer.url}/api/state`)).json();
  assert.ok(state.shelf.some(item => item.title === title));
  assert.equal(state.profiles.hugo.avatar, '🐙');
  assertNoErrors();
}

// Netlify ruller hele udgaven tilbage — også klienten. Familien åbner den gamle app, som gemmer sin
// tilstand uden boghylde oven i den afviste hyldebog. Når den nye udgave er tilbage, skal hyldebogen
// stå på hylden igen og nå frem til familiens log.
async function rollbackWithOldApp({ browser, port, helpers, cleanup }) {
  const oldServer = cleanup(await helpers.startServer(port, { seed: true, handlers: 'fixtures/v2-server' }));
  const { context, page, assertNoErrors } = await helpers.openPage(browser, { allow: ALLOW });
  cleanup(context);
  await page.goto(`${oldServer.url}/#shelf/hugo`);
  await helpers.waitForSynced(page);

  const title = 'Brødrene Løvehjerte';
  await page.click('.shelf-head > .btn');
  const sheet = page.locator('dialog[open]');
  await sheet.locator('[name="title"]').fill(title);
  await sheet.locator('[name="pages"]').fill('220');
  await sheet.getByRole('button', { name: 'Sæt på hylden' }).click();
  await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 5000 });
  await helpers.waitUntil(async () => (await rejectedList(page, helpers)).length === 1, 'den gamle server skal afvise hyldebogen');
  const blobs = oldServer.blobs;
  await oldServer.close();

  // Den tilbagerullede app på samme adresse og lager. Den synkroniserer og gemmer uden hylde.
  const oldApp = cleanup(await helpers.startServer(port, { blobs, overlay: 'fixtures/v2-app', handlers: 'fixtures/v2-server' }));
  await page.goto(`${oldApp.url}/`);
  await helpers.waitUntil(async () => {
    const saved = JSON.parse((await helpers.readStorage(page, helpers.KEYS.state)) || '{}');
    return !('shelf' in saved);
  }, 'den gamle app skal have gemt sin tilstand uden boghylde');
  await oldApp.close();

  const newServer = cleanup(await helpers.startServer(port, { blobs }));
  await ageRejected(page, helpers);
  // Kun hash'en skifter, så siden skal genindlæses for at hente den nye app.
  await page.goto(`${newServer.url}/#shelf/hugo`);
  await page.reload();
  await helpers.waitForSynced(page);
  await page.locator('.reading', { hasText: title }).waitFor();
  await helpers.waitUntil(async () => (await helpers.readStorage(page, helpers.KEYS.rejected)) === '[]', 'listen over afviste ændringer skal blive tom');
  const operations = helpers.serverOperations(newServer);
  assert.equal(operations.filter(op => op.type === 'shelf' && op.item.title === title).length, 1, 'hyldebogen er på serveren præcis én gang');
  await chipHidden(page);
  assertNoErrors();
}

module.exports = {
  name: 'S10 rejected-retries',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    await singleRejection({ browser, port, helpers, cleanup, expected });
    await rollback({ browser, port: port + 1, helpers, cleanup });
    await rollbackWithOldApp({ browser, port: port + 2, helpers, cleanup });
  }
};
