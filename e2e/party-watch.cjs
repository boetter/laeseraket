// Fælles for scenarierne om fejringer, der kun gælder, så længe de holder (38-40): en logbog over
// hver fejring, siden nogensinde har vist — også én, der kom og gik igen, og også på tværs af
// genindlæsninger (sessionStorage overlever dem). Hver post husker tællerens tal i det øjeblik.
const { randomUUID } = require('node:crypto');

const PARTY = '.party-banner, .party-toast, .party-spotlight, .party-card, .party-headline, dialog.party-prize';
const UI_KEY = 'familielaeseraket-ui-v1';

async function watchParty(context) {
  await context.addInitScript(selector => {
    // En ny fane er et øjeblik en tom side uden lager (about:blank): der er intet at følge.
    let life;
    try {
      life = Number(sessionStorage.getItem('__partyLife') || 0) + 1;
      sessionStorage.setItem('__partyLife', String(life));
    } catch {
      return;
    }
    const logged = new WeakSet();
    new MutationObserver(() => {
      for (const node of document.querySelectorAll(selector)) {
        if (logged.has(node)) continue;
        logged.add(node);
        const log = JSON.parse(sessionStorage.getItem('__partyLog') || '[]');
        log.push({
          life,
          what: node.dataset.mark ? `milestone:${node.dataset.mark}` : node.dataset.kind || node.className,
          text: node.textContent.replace(/\s+/g, ' ').trim(),
          total: Number(document.querySelector('#hero-total')?.dataset.value),
          // Stod et ark åbent? En fejring bag arkets mørke baggrund ser ingen.
          sheet: Boolean(document.querySelector('dialog.sheet[open]'))
        });
        sessionStorage.setItem('__partyLog', JSON.stringify(log));
      }
    }).observe(document, { childList: true, subtree: true });
  }, PARTY);
}

const partyLog = page => page.evaluate(() => JSON.parse(sessionStorage.getItem('__partyLog') || '[]'));
const prefsOf = async (helpers, page) => JSON.parse(await helpers.readStorage(page, UI_KEY) || '{}');
const stateOf = async (helpers, page) => JSON.parse(await helpers.readStorage(page, helpers.KEYS.state));

// Et tegn, der kommer EFTER det, der ikke måtte ske: en lille bog fra en anden enhed giver en
// nyhed, som går gennem den samme kø som fejringerne. Stod der stadig noget i køen, ville det
// komme først. 5 sider fra Jacob i august giver hverken milepæl, rang eller medalje.
async function newsAfter(helpers, server, page, title) {
  const at = new Date().toISOString();
  const book = { id: randomUUID(), title, author: '', pages: 5, reader: 'jacob', emoji: '🤩', comment: '', date: '2026-08-20', createdAt: at, updatedAt: at, deletedAt: null };
  await helpers.apiPost(server, { operationId: randomUUID(), type: 'upsert', createdAt: at, book });
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await helpers.waitForText(page, '#notice', `Jacob har læst “${title}”`);
  return book.pages;
}

// Udfylder "Ny bog læst?" uden at sende den.
async function fillBook(page, { reader, title, pages }) {
  await page.click(`.add [data-value="${reader}"]`);
  await page.fill('#add-form [name="title"]', title);
  await page.fill('#add-form [name="pages"]', String(pages));
}

// Præmiekortets liv på siden, som den er nu (nulstilles ved genindlæsning): 'open' og 'closed',
// hver gang dialogen åbner eller lukker, og 'lid', når låget er sprunget af gaven (animationen
// party-lid er færdig — kun med bevægelse). Læses med prizeEvents(page).
async function watchPrize(context) {
  await context.addInitScript(() => {
    const events = [];
    window.__prizeEvents = events;
    new MutationObserver(records => {
      for (const record of records) {
        if (record.target.matches?.('dialog.party-prize')) events.push(record.target.open ? 'open' : 'closed');
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['open'] });
    document.addEventListener('animationend', event => {
      if (event.animationName === 'party-lid') events.push('lid');
    }, true);
  });
}

const prizeEvents = page => page.evaluate(() => [...(window.__prizeEvents || [])]);

module.exports = { PARTY, fillBook, newsAfter, partyLog, prefsOf, prizeEvents, stateOf, watchParty, watchPrize };
