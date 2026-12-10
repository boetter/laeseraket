// Fælles for scenarierne om fejringer, der ikke må komme igen (55-58 og 68-71): festen spilles til ende,
// bøger slettes, rettes og hentes tilbage gennem siden, og "intet nyt" bevises med et tegn bagefter.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PARTY, newsAfter, partyLog, prefsOf, stateOf } = require('./party-watch.cjs');

// Spiller festen til ende: hver akt får et tryk (lukket af barnet), til enheden intet skylder,
// og intet står fremme længere. Trykket gives på selve akten, ikke på et sted på skærmen: et klik
// på en akt, der lige er gledet væk, ville ellers ramme det, der lå under den (fx en bog i logbogen).
async function drain(helpers, page) {
  await helpers.waitUntil(async () => {
    await page.locator(':is(.party-spotlight, .party-toast, .party-banner):not(.party-leave)').first().dispatchEvent('click', {}, { timeout: 500 }).catch(() => {});
    const { owed = {} } = await prefsOf(helpers, page);
    return Object.keys(owed).length === 0 && await page.locator(PARTY).count() === 0;
  }, 'festen blev aldrig færdig');
}

// Intet nyt på scenen siden since (en længde af festens logbog). Tegnet kommer EFTER det, der ikke
// måtte ske: en nyhed fra en anden enhed går gennem samme kø som fejringerne. Svaret er nyhedens sider.
async function nothingNew(helpers, server, page, since, title) {
  const extra = await newsAfter(helpers, server, page, title);
  const log = await partyLog(page);
  assert.deepEqual(log.slice(since), [], `ingen fejring igen: ${JSON.stringify(log.slice(since))}`);
  return extra;
}

// Hvad blev fejret siden since: [milestone:50, rank, badge, …]
const shownSince = async (page, since) => (await partyLog(page)).slice(since).map(entry => entry.what);

const entry = (page, title) => page.locator('#book-log .entry', { hasText: title }).first();

// Slet fra logbogen på forsiden: bogen åbnes, og "Slet" lægger den i papirkurven.
async function trashFromLog(helpers, page, title) {
  await entry(page, title).click();
  await page.locator('dialog.sheet[open]').getByRole('button', { name: 'Slet' }).click();
  await helpers.waitForText(page, '#notice', `“${title}” er flyttet til papirkurven.`);
}

// "Fortryd" i beskeden nederst. Musen flyttes bagefter: mens den hviler på beskeden, bliver den stående.
async function undoInNotice(page) {
  await page.locator('#notice button', { hasText: 'Fortryd' }).click();
  await page.mouse.move(5, 5);
}

// Ret sidetallet gennem "Redigér".
async function editPages(page, title, pages) {
  await entry(page, title).click();
  await page.locator('dialog.sheet[open]').getByRole('button', { name: 'Redigér' }).click();
  const field = page.locator('dialog.sheet[open] [name="pages"]');
  await field.fill(String(pages));
  await page.locator('dialog.sheet[open]').getByRole('button', { name: 'Gem bog' }).click();
  await page.locator('dialog.sheet[open]').waitFor({ state: 'detached' });
}

// Familien lige under målet: demo-familiens 9.673 sider og to store bøger på 5.000, gemt på
// serveren, før enheden åbner — 19.673 sider, og intet at fejre ved opstart. 400 sider fra Jacob
// giver præmien og intet andet (hans rang og medaljer står allerede).
async function prizeFamily(helpers, port) {
  const { demoOperations } = await helpers.importEsm('dev/demo.mjs');
  const server = await helpers.startServer(port, { seed: true });
  const big = ['hugo', 'jacob'].map(reader => {
    const at = '2026-12-01T10:00:00.000Z';
    const book = { id: randomUUID(), title: `Stor bog til ${reader}`, author: '', pages: 5000, reader, emoji: '🤩', comment: '', date: '2026-12-01', createdAt: at, updatedAt: at, deletedAt: null };
    return { operationId: randomUUID(), type: 'upsert', createdAt: at, book };
  });
  await helpers.devPost(server, 'seed', [...demoOperations, ...big]);
  return server;
}

// En ny fane i samme browser: samme lager, egne fejl.
async function openTab(context, helpers, server, total) {
  const page = await context.newPage();
  const errors = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  await page.goto(`${server.url}/?journey=2d`);
  await helpers.waitForSynced(page);
  await helpers.waitForTotal(page, total);
  await page.locator('.party-layer').waitFor({ state: 'attached' });
  return { page, assertNoErrors: () => assert.deepEqual(errors, [], `uventede fejl i browseren:\n${errors.join('\n')}`) };
}

// Præmiekortet lukkes med "Luk", og præmien er fejret: den gamle udgave får 100 i state.celebrated,
// og enheden skylder den ikke længere.
async function closePrize(helpers, page) {
  const card = page.locator('dialog.party-prize[open]');
  await card.getByRole('button', { name: 'Luk' }).click();
  await card.waitFor({ state: 'detached' });
  await helpers.waitUntil(async () => (await stateOf(helpers, page)).celebrated.includes(100), 'præmien blev aldrig husket som fejret');
  assert.equal(Object.hasOwn((await prefsOf(helpers, page)).owed, 'milestone:100'), false, 'præmien skyldes ikke længere');
}

// Præmien skyldes stadig, og den gamle udgave har ikke fået at vide, at den er vist.
async function prizeStillOwed(helpers, page, label) {
  assert.equal((await prefsOf(helpers, page)).owed['milestone:100'], true, `${label}: præmien skyldes`);
  assert.equal((await stateOf(helpers, page)).celebrated.includes(100), false, `${label}: 100 er ikke skrevet endnu`);
}

module.exports = { closePrize, drain, editPages, nothingNew, openTab, prizeFamily, prizeStillOwed, shownSince, trashFromLog, undoInNotice };
