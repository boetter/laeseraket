import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { reachable, readShell, shellFiles } from '../scripts/shell.mjs';

// Service workeren henter hele appen på forhånd (SHELL i sw.js), så den virker uden net.
// Mangler en fil på listen, virker appen ikke offline; står der en fil, som ikke findes,
// fejler hele installationen af service workeren. Denne test finder alt, forsiden
// faktisk indlæser, og holder det op mod listen og mod byggescriptet.

const root = path.resolve(import.meta.dirname, '..');
const read = file => readFileSync(path.join(root, file), 'utf8');
const onDisk = url => path.join(root, url);
const shellList = () => readShell(root);

function buildEntries() {
  const match = read('scripts/build.mjs').match(/const COPY = (\[[^\]]*\]);/);
  assert.ok(match, 'scripts/build.mjs skal indeholde listen COPY over det, der kopieres');
  return JSON.parse(match[1].replaceAll("'", '"'));
}

test('service workerens liste er præcis det, forsiden indlæser', () => {
  const shell = shellList();
  const wanted = shellFiles(root);
  const missing = wanted.filter(url => !shell.includes(url));
  const extra = shell.filter(url => !wanted.includes(url));
  const fix = 'Kør "node scripts/shell.mjs --write", og tæl CACHE-navnet i sw.js én op.';
  assert.deepEqual(missing, [], `mangler i SHELL i sw.js:\n${missing.join('\n')}\n${fix}`);
  assert.deepEqual(extra, [], `står i SHELL i sw.js, men bruges ikke af appen:\n${extra.join('\n')}\n${fix}`);
  assert.equal(shell[0], '/', 'SHELL skal begynde med "/"');
});

test('alt på service workerens liste findes, og intet står der to gange', () => {
  const shell = shellList();
  assert.equal(new Set(shell).size, shell.length, 'dubletter i SHELL');
  for (const url of shell) {
    if (url === '/') continue;
    assert.ok(existsSync(onDisk(url)), `${url} står i SHELL, men findes ikke — så kan service workeren ikke installeres`);
  }
});

test('byggescriptet kopierer alt, appen bruger', () => {
  const copied = new Set(buildEntries());
  assert.ok(copied.has('sw.js'), 'sw.js skal med i dist/');
  for (const url of shellList()) {
    if (url === '/') continue;
    const top = url.split('/')[1];
    assert.ok(copied.has(top), `${url} bruges af appen, men "${top}" kopieres ikke af scripts/build.mjs`);
  }
  for (const entry of copied) assert.ok(existsSync(onDisk(`/${entry}`)), `scripts/build.mjs kopierer "${entry}", som ikke findes`);
});

test('ingen udviklingsfiler ender i den færdige app', () => {
  const copied = buildEntries();
  for (const entry of ['dev', 'e2e', 'test', 'fixtures', 'scripts', 'netlify', 'node_modules']) {
    assert.ok(!copied.includes(entry), `"${entry}" hører ikke hjemme i dist/`);
  }
  for (const url of reachable(root)) {
    assert.ok(!/^\/(dev|e2e|test|fixtures|scripts)\//.test(url), `appen indlæser udviklingsfilen ${url}`);
  }
});
