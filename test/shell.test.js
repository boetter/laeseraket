import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { buildSite } from '../scripts/build.mjs';
import { buildId, reachable, readShell, shellFiles, stampApp, stampPage, stampWorker } from '../scripts/shell.mjs';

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
  const fix = 'Kør "node scripts/shell.mjs --write" (cachenavnet får selv et nyt fingeraftryk ved næste build).';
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

/* ---------- udgavens fingeraftryk ---------- */

// Én udgave, én cache, ét navn: cachenavnet i sw.js og <html data-build> på forsiden får samme
// aftryk. Siden kan så se, om den service worker, der har taget over, serverer dens egen udgave.

test('stemplingen: cachenavnet og forsiden får samme aftryk, og intet andet ændres', () => {
  const worker = "const CACHE = 'laeseraket-shell-v6';\nconst X = 1;";
  assert.equal(stampWorker(worker, '0123456789'), "const CACHE = 'laeseraket-shell-v6-0123456789';\nconst X = 1;");
  const page = '<!doctype html>\n<html lang="da" data-build="">\n<body data-build="x"></body>';
  assert.equal(stampPage(page, '0123456789'), '<!doctype html>\n<html lang="da" data-build="0123456789">\n<body data-build="x"></body>');
  assert.throws(() => stampWorker('const SHELL = [];', 'x'), /CACHE/);
  assert.throws(() => stampPage('<html lang="da">', 'x'), /data-build/);
});

test('kildens sw.js og forside er ustemplede (det gør bygget og dev-serveren)', () => {
  assert.match(read('sw.js'), /const CACHE = 'laeseraket-shell-v\d+';/);
  assert.match(read('index.html'), /<html\b[^>]*\bdata-build=""/);
  // Uden aftryk gemmer service workeren intet; med aftryk er det 10 hextegn til sidst.
  assert.match(read('sw.js'), /const STAMPED = \/-\[0-9a-f\]\{10\}\$\/\.test\(CACHE\);/);
});

test('aftrykket: det samme for de samme filer, nyt når én fil ændres eller dev-serveren udgiver', async () => {
  const out = mkdtempSync(path.join(tmpdir(), 'laeseraket-aftryk-'));
  try {
    const first = buildId(root);
    assert.match(first, /^[0-9a-f]{10}$/);
    assert.equal(buildId(root), first, 'samme filer, samme aftryk');
    assert.notEqual(buildId(root, '1:'), first, 'dev-serverens udgivelsestæller giver en ny udgave');
    // Bygget regner aftrykket af de ustemplede kopier: det er kildens aftryk, og stemplingen
    // ændrer det ikke selv.
    assert.equal(await buildSite(out), first);
    const stamped = stampApp(root);
    assert.equal(stamped.build, first);
    assert.equal(readFileSync(path.join(out, 'sw.js'), 'utf8'), stamped.worker);
    assert.equal(readFileSync(path.join(out, 'index.html'), 'utf8'), stamped.page);
    assert.match(stamped.worker, new RegExp(`const CACHE = 'laeseraket-shell-v\\d+-${first}';`));
    assert.match(stamped.page, new RegExp(`<html\\b[^>]*data-build="${first}"`));
    // Én ændret fil i skallen (her et modul, der kun hentes ved behov): ny udgave.
    writeFileSync(path.join(out, 'sw.js'), read('sw.js'));
    writeFileSync(path.join(out, 'index.html'), read('index.html'));
    assert.equal(buildId(out), first, 'ustemplet igen: samme aftryk som kilden');
    const file = path.join(out, 'src/ui/stats-text.js');
    writeFileSync(file, `${readFileSync(file, 'utf8')}\n// ændret\n`);
    assert.notEqual(buildId(out), first);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
