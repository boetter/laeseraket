// S60: Et barn på en telefon trykker på den slukkede "Send siderne afsted 🚀" og SER, hvad der mangler.
// 1) 390 × 844 og 320 × 568 med touch: linjen står lige under det, den taler om (læser-knapperne,
//    titlen, sidetallet), og både linjen og feltet er inden for skærmen — ikke under kanten, ikke bag
//    bundbjælken og ikke over toppen. Feltet har en venlig ring i accentfarven (ikke rød), til barnet
//    har gjort det, og fokus står på det. Et tredobbelt tryk, når bogen er klar, sender den én gang —
//    og de ekstra tryk lander på den nu slukkede knap uden at sige, at der mangler noget.
// 2) Den slukkede knap kan læses (teksten mindst 4,5:1 mod knappen, gennemsigtighed medregnet), er
//    flad og rolig, og den klare knap er den løftede.
// 3) På en bred skærm, hvor linjen og feltet allerede kan ses, hopper siden ikke.
const assert = require('node:assert/strict');
const { tools } = require('./30-stats-numbers.e2e.cjs');

const ACCENT = 'rgb(255, 107, 53)';

// Hvor linjen og det, den taler om, står i forhold til skærmen og bundbjælken.
const placement = (page, about) => page.evaluate(selector => {
  const box = node => {
    const rect = node.getBoundingClientRect();
    return { top: Math.round(rect.top), bottom: Math.round(rect.bottom) };
  };
  const line = document.querySelector('#add-missing');
  const target = document.querySelector(selector);
  const bar = document.querySelector('.tabs');
  const fixed = getComputedStyle(bar).position === 'fixed';
  return {
    text: line.hidden ? '' : line.textContent,
    line: box(line),
    about: box(target),
    // Linjen står lige efter det, den taler om.
    next: target.nextElementSibling === line,
    ring: target.classList.contains('add__ask') ? getComputedStyle(target).outlineColor : '',
    floor: Math.min(innerHeight, fixed ? bar.getBoundingClientRect().top : innerHeight),
    focus: document.activeElement?.name || document.activeElement?.dataset.value || document.activeElement?.tagName
  };
}, about);

const visible = spot => spot.line.top >= 0 && spot.about.top >= 0 && spot.line.bottom <= spot.floor && spot.about.bottom <= spot.floor;

// Venter, til linjen siger det ventede og står synligt sammen med feltet, og ringen er tegnet (med
// reduceret bevægelse glider hver ændring stadig på et hundrededel millisekund).
async function seen(page, helpers, about, message) {
  await helpers.waitForText(page, '#add-missing', message);
  try {
    await helpers.waitFor(page, ([selector, accent]) => {
      const node = document.querySelector(selector);
      const line = document.querySelector('#add-missing').getBoundingClientRect();
      const target = node.getBoundingClientRect();
      const bar = document.querySelector('.tabs');
      const floor = Math.min(innerHeight, getComputedStyle(bar).position === 'fixed' ? bar.getBoundingClientRect().top : innerHeight);
      return line.top >= 0 && target.top >= 0 && line.bottom <= floor && target.bottom <= floor && getComputedStyle(node).outlineColor === accent;
    }, [about, ACCENT], 5000);
  } catch {
    // Beskeden nedenfor viser, hvor de endte.
  }
  const spot = await placement(page, about);
  assert.ok(visible(spot), `"${message}" og feltet skal kunne ses: ${JSON.stringify(spot)}`);
  assert.ok(spot.next, `"${message}" skal stå lige under det, den taler om`);
  assert.equal(spot.ring, ACCENT, 'feltet skal have en ring i accentfarven');
  return spot;
}

// Et tryk med fingeren midt på knappen, som barnet ser den: først rulles knappen frem midt på skærmen.
async function tapSubmit(page) {
  const submit = page.locator('.add__submit');
  await submit.evaluate(node => node.scrollIntoView({ block: 'center' }));
  const box = await submit.boundingBox();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

async function tapNode(page, selector) {
  const node = page.locator(selector);
  await node.evaluate(element => element.scrollIntoView({ block: 'center' }));
  const box = await node.boundingBox();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

// Knappens tekst mod knappens egen baggrund (gradientens gennemsnit oven på kortet), med al
// gennemsigtighed på vejen medregnet — som en skærm viser den.
const contrast = page => page.evaluate(() => {
  const parse = text => {
    const [r, g, b, a = 1] = text.match(/rgba?\(([^)]+)\)/)[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return { r, g, b, a };
  };
  const over = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
  const luminance = colour => {
    const channel = value => { const x = value / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * channel(colour.r) + 0.7152 * channel(colour.g) + 0.0722 * channel(colour.b);
  };
  const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const layer = style => {
    const stops = [...style.backgroundImage.matchAll(/rgba?\([^)]+\)/g)].map(match => parse(match[0]));
    const colour = parse(style.backgroundColor);
    const mean = stops.length ? stops.reduce((sum, stop) => ({ r: sum.r + stop.r / stops.length, g: sum.g + stop.g / stops.length, b: sum.b + stop.b / stops.length, a: sum.a + stop.a / stops.length }), { r: 0, g: 0, b: 0, a: 0 }) : null;
    return mean ? over(mean, colour.a ? colour : { r: 0, g: 0, b: 0, a: 0 }) : colour;
  };
  const button = document.querySelector('.add__submit');
  const style = getComputedStyle(button);
  let behind = { r: 7, g: 11, b: 30, a: 1 };
  const chain = [];
  for (let at = button.parentElement; at; at = at.parentElement) chain.push(at);
  for (const node of chain.reverse()) {
    const own = layer(getComputedStyle(node));
    if (own.a > 0) behind = over(own, behind);
  }
  let opacity = 1;
  for (let at = button; at; at = at.parentElement) opacity *= Number(getComputedStyle(at).opacity);
  // Knappen lægges som en helhed (flade og tekst) med sin gennemsigtighed oven på det bagved.
  const own = layer(style);
  const face = over({ ...own, a: own.a * opacity }, behind);
  const ink = over({ ...over(parse(style.color), over(own, behind)), a: opacity }, behind);
  return { ratio: ratio(ink, face), filter: style.filter, shadow: style.boxShadow, image: style.backgroundImage };
});

module.exports = {
  name: 'S60 add-form-shows-whats-missing',
  async run({ browser, port, helpers, cleanup }) {
    const { expected } = await helpers.importEsm('fixtures/family.js');
    const server = cleanup(await helpers.startServer(port, { seed: true }));

    /* ---------- 1) telefonen ---------- */
    let pages = 20;
    for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
      const size = `${viewport.width}×${viewport.height}`;
      const { context, page, assertNoErrors } = await tools.open(browser, { viewport, hasTouch: true });
      cleanup(context);
      await page.goto(`${server.url}/?journey=2d#home`);
      await helpers.waitForSynced(page);
      await page.waitForSelector('.add__submit[aria-disabled="true"]');

      // Intet valgt: linjen og læser-knapperne.
      await tapSubmit(page);
      const empty = await seen(page, helpers, '.add .pick', 'Vælg først, hvem der har læst bogen.');
      assert.equal(empty.focus, 'marie', `${size}: fokus på den første læser`);
      assert.equal(await page.getAttribute('#add-missing', 'role'), 'alert');

      // En læser er valgt: linjen og ringen forsvinder straks — knappen er stadig slukket.
      await tapNode(page, '.add [data-value="hugo"]');
      await helpers.waitFor(page, () => document.querySelector('#add-missing').hidden && !document.querySelector('.add__ask'));
      assert.equal(await page.getAttribute('.add__submit', 'aria-disabled'), 'true');

      await tapSubmit(page);
      const title = await seen(page, helpers, '.add .field:has([name="title"])', 'Skriv bogens titel.');
      assert.equal(title.focus, 'title', `${size}: fokus i titlen`);

      await page.fill('#add-form [name="title"]', `Rumbogen ${viewport.width}`);
      await helpers.waitFor(page, () => document.querySelector('#add-missing').hidden && !document.querySelector('.add__ask'));

      await tapSubmit(page);
      const count = await seen(page, helpers, '.add .field:has([name="pages"])', 'Sidetallet skal være et helt tal fra 1 til 10.000.');
      assert.equal(count.focus, 'pages', `${size}: fokus i sidetallet`);

      // Klar: et tredobbelt tryk sender bogen præcis én gang.
      await page.fill('#add-form [name="pages"]', String(pages));
      await page.waitForSelector('.add__submit[aria-disabled="false"]');
      assert.equal(await page.locator('#add-missing').isHidden(), true);
      const before = expected.total + (viewport.width === 390 ? 0 : 20);
      await tapSubmit(page);
      // De to næste tryk rammer knappen, lige efter at bogen er sendt og formularen tømt — uanset hvor
      // langt siden er nået på vej op til raketten.
      await page.evaluate(() => {
        const button = document.querySelector('.add__submit');
        button.click();
        button.click();
      });
      await helpers.waitForText(page, '#notice', `“Rumbogen ${viewport.width}” er tilføjet.`);
      // Barnet får ikke "Skriv bogens titel." at vide om en bog, der lige er sendt: ingen linje, ingen
      // ring, intet fokus i et felt (det ville kaste tastaturet op), og siden bliver oppe ved raketten.
      await helpers.waitFor(page, () => {
        const rect = document.querySelector('.journey').getBoundingClientRect();
        const middle = (rect.top + rect.bottom) / 2;
        return middle > 0 && middle < innerHeight;
      }, null, 5000).catch(() => {});
      const after = await page.evaluate(() => {
        const rect = document.querySelector('.journey').getBoundingClientRect();
        const middle = (rect.top + rect.bottom) / 2;
        return {
          line: document.querySelector('#add-missing').hidden ? '' : document.querySelector('#add-missing').textContent,
          rings: document.querySelectorAll('.add__ask').length,
          focus: document.activeElement?.name || document.activeElement?.tagName,
          rocket: middle > 0 && middle < innerHeight
        };
      });
      assert.equal(after.line, '', `${size}: efter et dobbelttryk må der ikke stå, at noget mangler`);
      assert.equal(after.rings, 0, `${size}: ingen ring om et felt efter et dobbelttryk`);
      assert.notEqual(after.focus, 'title', `${size}: fokus må ikke hoppe ned i titlen efter et dobbelttryk`);
      assert.ok(after.rocket, `${size}: siden skal blive oppe ved raketten efter et dobbelttryk`);
      await helpers.waitForTotal(page, before + pages);
      await helpers.waitForSynced(page);
      await helpers.waitUntil(async () => (await helpers.readStorage(page, helpers.KEYS.outbox)) === '[]', 'udbakken blev aldrig tom');
      const state = await tools.storedState(page, helpers);
      assert.equal(state.books.filter(book => !book.deletedAt && book.title === `Rumbogen ${viewport.width}`).length, 1, `${size}: bogen skal være gemt én gang`);
      assert.equal(tools.visiblePages(state), before + pages);
      assertNoErrors();
      await context.close();
    }

    /* ---------- 2) den slukkede knap kan læses ---------- */
    {
      const { context, page, assertNoErrors } = await tools.open(browser, { viewport: { width: 390, height: 844 }, hasTouch: true });
      cleanup(context);
      await page.goto(`${server.url}/?still=1&journey=2d#home`);
      await helpers.waitForSynced(page);
      await page.waitForSelector('.add__submit[aria-disabled="true"]');
      const off = await contrast(page);
      assert.ok(off.ratio >= 4.5, `den slukkede knaps tekst har kontrast ${off.ratio.toFixed(2)}`);
      assert.equal(off.filter, 'none', 'teksten må ikke dæmpes med et filter');
      // Flad: ingen løftet kant (en skygge, der er forskudt nedad) og ingen glød.
      assert.doesNotMatch(off.shadow, /\d+px \d*[1-9]\d*px 0px/, `den slukkede knap skal være flad: ${off.shadow}`);
      await page.click('.add [data-value="alfred"]');
      await page.fill('#add-form [name="title"]', 'Klar-bogen');
      await page.fill('#add-form [name="pages"]', '12');
      // Den klare knap er tegnet færdig: løftet og med mørk tekst på orange.
      await helpers.waitFor(page, () => {
        const style = getComputedStyle(document.querySelector('.add__submit[aria-disabled="false"]') || document.body);
        return /6px 0px/.test(style.boxShadow) && style.color === 'rgb(31, 15, 5)';
      });
      const on = await contrast(page);
      assert.ok(on.ratio >= 4.5, `den klare knaps tekst har kontrast ${on.ratio.toFixed(2)}`);
      assert.match(on.shadow, /\d+px 6px 0px/, `den klare knap skal være løftet: ${on.shadow}`);
      assert.notEqual(on.image, off.image, 'klar og slukket skal se forskellige ud');
      assertNoErrors();
      await context.close();
    }

    /* ---------- 3) bred skærm: siden hopper ikke ---------- */
    {
      const { context, page, assertNoErrors } = await tools.open(browser, { viewport: { width: 1280, height: 900 } });
      cleanup(context);
      await page.goto(`${server.url}/?journey=2d#home`);
      await helpers.waitForSynced(page);
      await page.click('.add [data-value="jacob"]');
      // Titelfeltet øverst på skærmen: knappen og pladsen under titlen kan ses.
      await page.locator('#add-form [name="title"]').evaluate(node => node.closest('.field').scrollIntoView({ block: 'start' }));
      await page.evaluate(() => scrollBy(0, -60));
      const start = await page.evaluate(() => scrollY);
      const room = await page.evaluate(() => document.querySelector('.add__submit').getBoundingClientRect().bottom <= innerHeight);
      assert.ok(room, 'knappen skal kunne ses, før der trykkes');
      await page.locator('.add__submit').click({ force: true });   // Playwright regner aria-disabled for slået fra
      const spot = await seen(page, helpers, '.add .field:has([name="title"])', 'Skriv bogens titel.');
      assert.equal(spot.focus, 'title');
      await page.fill('#add-form [name="title"]', 'Ingen hop');
      await helpers.waitFor(page, () => document.querySelector('#add-missing').hidden);
      assert.equal(await page.evaluate(() => scrollY), start, 'siden må ikke hoppe, når linjen og feltet allerede kan ses');
      assertNoErrors();
      await context.close();
    }
  }
};
