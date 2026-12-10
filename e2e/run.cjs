// Kører e2e-scenarierne: node e2e/run.cjs [navn …]
// Hvert scenarie starter sine egne dev-servere på porte fra E2E_PORT (standard 4400) til +9.
// E2E_BROWSER=webkit (eller firefox) kører de samme scenarier i en anden browsermotor.
const fs = require('node:fs');
const path = require('node:path');
const playwright = require('playwright');
const helpers = require('./helpers.cjs');

const BROWSER = process.env.E2E_BROWSER || 'chromium';

const BASE_PORT = Number(process.env.E2E_PORT || 4400);
const SCENARIO_TIMEOUT = 180_000;
const SCENARIO_FILE = /^\d\d-.+\.e2e\.cjs$/;

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} tog mere end ${ms / 1000} s`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Det, siderne i et fejlet scenarie har set: fejl i konsollen, fejl i siden og kald, der ikke kom
// igennem. Kun det seneste vises; resten tælles.
const SHOWN = 30;
const BROWSER_DOWN = /WebKit encountered an internal error/;

function report(seen) {
  if (!seen.length) return;
  const shown = seen.slice(-SHOWN);
  console.log(`      Det så siderne${seen.length > shown.length ? ` (de seneste ${shown.length} af ${seen.length})` : ''}:`);
  for (const line of shown) console.log(`        ${line}`);
  if (seen.some(line => BROWSER_DOWN.test(line))) {
    console.log('      NB: "WebKit encountered an internal error" kommer fra browseren selv. Står den ved sidens egne');
    console.log('      filer, er testbrowserens netværksproces gået ned (Playwrights WebKit på Linux gør det af og til),');
    console.log('      og med den forsvandt sidens localStorage. Så siger fejlen ovenfor ikke noget om appen.');
  }
}

// Et løfte, et scenarie har sat i gang uden at vente på det, kan fejle, efter at scenariet er gået
// videre — typisk fordi siden blev lukket imens. Uden opsyn vælter det hele kørslen, før den når at
// fortælle, hvad der egentlig gik galt. Her tæller det i stedet som en fejl i det scenarie, der kører.
let stray = null;
process.on('unhandledRejection', error => {
  stray = stray || error;
});

async function main() {
  const filters = process.argv.slice(2);
  const files = fs.readdirSync(__dirname).filter(name => SCENARIO_FILE.test(name)).sort();
  const selected = files.filter(name => !filters.length || filters.some(filter => name.includes(filter)));
  if (!selected.length) {
    console.error(`Ingen scenarier matcher: ${filters.join(', ')}`);
    process.exit(1);
  }
  const engine = playwright[BROWSER];
  if (!engine || typeof engine.launch !== 'function') {
    console.error(`Ukendt browser: ${BROWSER}`);
    process.exit(1);
  }
  const browser = await engine.launch();
  const results = [];
  for (const file of selected) {
    const scenario = require(path.join(__dirname, file));
    const cleanups = [];
    const started = Date.now();
    let error = null;
    stray = null;
    helpers.takeSeen();
    try {
      await withTimeout(scenario.run({
        browser,
        port: BASE_PORT,
        helpers,
        // Alt der skal lukkes efter scenariet (servere og kontekster), også når det fejler.
        cleanup: item => {
          cleanups.push(item);
          return item;
        }
      }), SCENARIO_TIMEOUT, file);
    } catch (caught) {
      error = caught;
    }
    for (const item of cleanups.reverse()) {
      try {
        await item.close();
      } catch {
        // Oprydning må ikke skjule scenariets eget resultat.
      }
    }
    // Løfter uden opsyn, der fejlede under oprydningen, når frem her.
    await new Promise(resolve => setImmediate(resolve));
    const unattended = stray;
    if (!error && unattended) error = new Error(`et løfte, scenariet ikke ventede på, fejlede: ${unattended?.stack || unattended}`);
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    const label = scenario.name || file;
    if (error) {
      console.log(`FAIL  ${label}  (${seconds} s)`);
      console.log(`      ${String(error.stack || error).split('\n').join('\n      ')}`);
      if (unattended && !String(error.message).includes('scenariet ikke ventede på')) {
        console.log(`      Desuden fejlede et løfte, scenariet ikke ventede på: ${String(unattended?.stack || unattended).split('\n').join('\n      ')}`);
      }
      report(helpers.takeSeen());
    } else {
      console.log(`PASS  ${label}  (${seconds} s)`);
    }
    results.push({ label, ok: !error });
  }
  await browser.close();
  const failed = results.filter(result => !result.ok);
  console.log(`\n${results.length - failed.length} af ${results.length} scenarier bestået.`);
  process.exit(failed.length ? 1 : 0);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
