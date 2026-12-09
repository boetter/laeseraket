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
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    const label = scenario.name || file;
    if (error) {
      console.log(`FAIL  ${label}  (${seconds} s)`);
      console.log(`      ${String(error.stack || error).split('\n').join('\n      ')}`);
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
