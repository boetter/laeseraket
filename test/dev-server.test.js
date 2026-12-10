import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { MARKS, startDevServer } from '../scripts/dev-server.mjs';
import { buildId } from '../scripts/shell.mjs';

// Dev-serveren stempler /sw.js og forsiden med udgavens aftryk, præcis som bygget gør, så udvikling
// og browserscenarier kører produktionens service worker-strategi. Serveren kører her på en kopi af
// appen, så testen kan ændre filer uden at røre arbejdstræet.

const root = path.resolve(import.meta.dirname, '..');
const COPY = ['index.html', 'manifest.webmanifest', 'sw.js', 'netlify.toml', 'css', 'src', 'icons', 'fonts', 'vendor'];

function copyApp() {
  const dir = mkdtempSync(path.join(tmpdir(), 'laeseraket-dev-'));
  for (const entry of COPY) cpSync(path.join(root, entry), path.join(dir, entry), { recursive: true });
  return dir;
}

async function stamps(server) {
  const worker = await (await fetch(`${server.url}/sw.js`)).text();
  const page = await (await fetch(`${server.url}/?still=1`)).text();
  const info = await (await fetch(`${server.url}/__dev/build`)).json();
  return {
    worker: worker.match(/const CACHE = 'laeseraket-shell-v\d+-([0-9a-f]{10})';/)?.[1] ?? null,
    page: page.match(/<html\b[^>]*data-build="([^"]*)"/)?.[1] ?? null,
    info
  };
}

const post = (server, action, body) => fetch(`${server.url}/__dev/${action}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body ?? {})
}).then(response => response.json());

function touch(dir, file) {
  const target = path.join(dir, file);
  writeFileSync(target, `${readFileSync(target, 'utf8')}\n// gemt af en anden\n`);
}

test('scenariernes server: samme aftryk som bygget, upåvirket af filer, der gemmes undervejs, og ny udgave med /__dev/release', async t => {
  const dir = copyApp();
  const server = await startDevServer({ port: 0, root: dir });
  t.after(async () => {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const first = await stamps(server);
  assert.equal(first.worker, buildId(dir), 'samme aftryk som scripts/build.mjs ville give');
  assert.equal(first.page, first.worker, 'side og service worker har samme udgave');
  assert.equal(first.info.build, first.worker);
  assert.equal(first.info.release, 0);

  const original = await (await fetch(`${server.url}/src/ui/stats-text.js`)).text();
  touch(dir, 'src/ui/stats-text.js');
  const after = await stamps(server);
  assert.equal(after.worker, first.worker, 'en fil, der gemmes midt i et scenarie, giver ikke en ny udgave');
  // … og heller ikke et blandet indhold under det gamle aftryk.
  assert.equal(await (await fetch(`${server.url}/src/ui/stats-text.js`)).text(), original);

  const released = await post(server, 'release');
  assert.equal(released.release, 1);
  const second = await stamps(server);
  assert.notEqual(second.worker, first.worker);
  assert.equal(second.page, second.worker);
  assert.equal(second.info.build, released.build);

  // En udgave, der ikke kan starte: hovedmodulet kaster, så snart det køres.
  const broken = await post(server, 'release', { broken: ['/src/ui/main.js'] });
  assert.deepEqual(broken.broken, ['/src/ui/main.js']);
  const main = await (await fetch(`${server.url}/src/ui/main.js`)).text();
  assert.match(main, /^throw new Error\(/);
  const third = await stamps(server);
  assert.notEqual(third.worker, second.worker);

  // Den næste udgave er hel igen.
  await post(server, 'release');
  assert.doesNotMatch(await (await fetch(`${server.url}/src/ui/main.js`)).text(), /^throw /);

  // En ny server, der overtager udgaven, fortsætter den (som når nettet kommer tilbage) — med
  // samme indhold.
  const again = await startDevServer({ port: 0, root: dir, build: server.build() });
  t.after(() => again.close());
  assert.equal((await stamps(again)).worker, (await stamps(server)).worker);
  assert.equal(await (await fetch(`${again.url}/src/ui/stats-text.js`)).text(), original);
});

test('kommandolinjens server følger filerne: gem en fil, og næste forespørgsel giver en ny udgave', async t => {
  const dir = copyApp();
  const server = await startDevServer({ port: 0, root: dir, follow: true });
  t.after(async () => {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const first = await stamps(server);
  touch(dir, 'css/app.css');
  const second = await stamps(server);
  assert.notEqual(second.worker, first.worker);
  assert.match(await (await fetch(`${server.url}/css/app.css`)).text(), /gemt af en anden/);
  assert.equal(second.page, second.worker);
  assert.equal(second.worker, buildId(dir));
});

test('statiske filer kan fejle, hænge eller lukke forbindelsen — og blive raske igen', async t => {
  const server = await startDevServer({ port: 0 });
  t.after(() => server.close());
  await post(server, 'fail', { path: '/css/app.css', status: 503 });
  assert.equal((await fetch(`${server.url}/css/app.css`)).status, 503);
  assert.equal((await fetch(`${server.url}/css/app.css`)).status, 200, 'kun én gang som standard');

  await post(server, 'fail', { path: '/src/*', status: 'offline', count: 'always' });
  await assert.rejects(fetch(`${server.url}/src/ui/kit.js`));
  await assert.rejects(fetch(`${server.url}/src/sync.js`));
  assert.equal((await fetch(`${server.url}/css/kit.css`)).status, 200, 'kun under præfikset');
  await post(server, 'heal', { path: '/src/*' });
  assert.equal((await fetch(`${server.url}/src/ui/kit.js`)).status, 200);

  await post(server, 'fail', { path: '/index.html', status: 'hang' });
  let answered = false;
  const hanging = fetch(`${server.url}/index.html`).then(() => { answered = true; }, () => { answered = true; });
  // Serveren har fået forespørgslen, når en anden forespørgsel efter den er besvaret.
  await fetch(`${server.url}/css/kit.css`);
  assert.equal(answered, false, 'svarer aldrig af sig selv');
  await post(server, 'heal');
  await hanging;
  assert.equal(answered, true, '/__dev/heal slipper den');

  // API-fejlene virker som før.
  await post(server, 'fail', { target: 'state', status: 500 });
  assert.equal((await fetch(`${server.url}/api/state`)).status, 500);
});

test('typerne er værtens: moduler som application/javascript, manifestet som octet-stream, en manglende fil som HTML', async t => {
  const server = await startDevServer({ port: 0 });
  t.after(() => server.close());
  const typeOf = async url => (await fetch(`${server.url}${url}`)).headers.get('content-type');
  assert.equal(await typeOf('/'), 'text/html; charset=UTF-8');
  assert.equal(await typeOf('/index.html'), 'text/html; charset=UTF-8');
  assert.equal(await typeOf('/sw.js'), 'application/javascript; charset=UTF-8');
  assert.equal(await typeOf('/src/ui/main.js'), 'application/javascript; charset=UTF-8');
  assert.equal(await typeOf('/css/app.css'), 'text/css; charset=UTF-8');
  assert.equal(await typeOf('/fonts/fredoka-latin.woff2'), 'font/woff2');
  assert.equal(await typeOf('/icons/icon.svg'), 'image/svg+xml');
  assert.equal(await typeOf('/manifest.webmanifest'), 'application/octet-stream');
  const missing = await fetch(`${server.url}/src/findes-ikke.js`);
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('content-type'), 'text/html; charset=UTF-8');
});

test("caching: 'host' svarer som værten: must-revalidate, en stærk ETag af indholdet og 304 — fejl forbliver no-store", async t => {
  const dir = copyApp();
  const server = await startDevServer({ port: 0, root: dir, caching: 'host' });
  t.after(async () => {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const first = await fetch(`${server.url}/src/ui/main.js`);
  const body = Buffer.from(await first.arrayBuffer());
  assert.equal(first.headers.get('cache-control'), 'public, max-age=0, must-revalidate');
  const etag = first.headers.get('etag');
  assert.match(etag, /^"[0-9a-f]{32}"$/, 'en stærk ETag');
  assert.equal(etag, `"${createHash('sha256').update(body).digest('hex').slice(0, 32)}"`, 'af det, der sendes');
  const again = await fetch(`${server.url}/src/ui/main.js`, { headers: { 'if-none-match': etag } });
  assert.equal(again.status, 304);
  assert.equal(again.headers.get('etag'), etag);
  assert.equal((await fetch(`${server.url}/src/ui/main.js`, { headers: { 'if-none-match': '"andet"' } })).status, 200);
  // Forsiden og sw.js er stemplet: en ny udgave giver et nyt ETag.
  const page = (await fetch(`${server.url}/`)).headers.get('etag');
  await post(server, 'release');
  const changed = await fetch(`${server.url}/`, { headers: { 'if-none-match': page } });
  assert.equal(changed.status, 200);
  assert.notEqual(changed.headers.get('etag'), page);
  // Simulerede fejl og manglende filer gemmes aldrig.
  await post(server, 'fail', { path: '/css/app.css', status: 503 });
  assert.equal((await fetch(`${server.url}/css/app.css`)).headers.get('cache-control'), 'no-store');
  assert.equal((await fetch(`${server.url}/findes-ikke.css`)).headers.get('cache-control'), 'no-store');
});

test('uden mærker serveres filerne byte for byte, som de er — med værtens caching som standard', async t => {
  const server = await startDevServer({ port: 0 });
  const plain = await startDevServer({ port: 0, caching: 'no-store' });
  t.after(() => Promise.all([server.close(), plain.close()]));
  for (const url of ['/src/ui/main.js', '/src/boot.js', '/vendor/three/three.module.min.js', '/css/app.css']) {
    const response = await fetch(`${server.url}${url}`);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), readFileSync(path.join(root, url)), url);
    assert.equal(response.headers.get('cache-control'), 'public, max-age=0, must-revalidate', url);
    assert.match(response.headers.get('etag'), /^"[0-9a-f]{32}"$/, url);
    // caching: 'no-store' giver de gamle headers: intet gemmes, og der er intet ETag.
    const unstored = await fetch(`${plain.url}${url}`);
    assert.deepEqual(Buffer.from(await unstored.arrayBuffer()), readFileSync(path.join(root, url)), url);
    assert.equal(unstored.headers.get('etag'), null);
    assert.equal(unstored.headers.get('cache-control'), 'no-store');
  }
});

test('marked: hvert af skallens moduler siger, hvilken udgave det kom fra — også efter en udgivelse og hos en server, der overtager udgaven', async t => {
  const dir = copyApp();
  const server = await startDevServer({ port: 0, root: dir, marked: true });
  t.after(async () => {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  // Kører et modul (eller boot.js) og læser, hvad det skrev.
  const run = async (target, url) => {
    const source = await (await fetch(`${target.url}${url}`)).text();
    const firstLine = source.slice(0, source.indexOf('\n') + 1);
    const scope = {};
    vm.runInNewContext(firstLine, { globalThis: scope });
    // Objektet er skabt i en anden kontekst: som JSON kan det sammenlignes.
    return { marks: JSON.parse(JSON.stringify(scope[MARKS])), rest: source.slice(firstLine.length) };
  };
  const first = await stamps(server);
  assert.equal(first.page, first.worker);
  assert.notEqual(first.worker, buildId(dir), 'mærkerne er indhold: et andet aftryk end de umærkede filer');
  for (const url of ['/src/ui/main.js', '/src/boot.js', '/src/scene/scene.js', '/vendor/three/three.module.min.js']) {
    const { marks, rest } = await run(server, url);
    assert.deepEqual(marks, { [url]: first.worker }, url);
    assert.equal(rest, readFileSync(path.join(dir, url), 'utf8'), `${url}: resten er filen, som den er`);
  }
  // Stilark, skrifter og forsiden røres ikke (forsiden har sin udgave i data-build).
  assert.equal(await (await fetch(`${server.url}/css/app.css`)).text(), readFileSync(path.join(dir, 'css/app.css'), 'utf8'));

  await post(server, 'release');
  const second = await stamps(server);
  assert.notEqual(second.worker, first.worker);
  assert.deepEqual((await run(server, '/src/ui/main.js')).marks, { '/src/ui/main.js': second.worker });
  // En ødelagt udgave siger stadig, hvor den kom fra, før den kaster.
  await post(server, 'release', { broken: ['/src/ui/main.js'] });
  const third = await stamps(server);
  const broken = await run(server, '/src/ui/main.js');
  assert.deepEqual(broken.marks, { '/src/ui/main.js': third.worker });
  assert.match(broken.rest, /^throw new Error\(/);
  assert.equal(third.info.marked, true);

  const again = await startDevServer({ port: 0, root: dir, build: server.build() });
  t.after(() => again.close());
  assert.deepEqual((await run(again, '/src/ui/kit.js')).marks, { '/src/ui/kit.js': third.worker }, 'samme udgave, samme mærker');
});

test("'hold': filen holdes tilbage og besvares senere med det, serveren serverer da", async t => {
  const server = await startDevServer({ port: 0, marked: true });
  t.after(() => server.close());
  const before = (await stamps(server)).worker;
  await post(server, 'fail', { path: '/src/ui/main.js', status: 'hold' });
  let answered = null;
  const waiting = fetch(`${server.url}/src/ui/main.js`).then(async response => { answered = await response.text(); });
  // Serveren har fået forespørgslen, når den står på listen over tilbageholdte.
  for (let i = 0; i < 100 && !(await (await fetch(`${server.url}/__dev/held`)).json()).held.length; i += 1) {
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.deepEqual((await (await fetch(`${server.url}/__dev/held`)).json()).held, ['/src/ui/main.js']);
  assert.equal((await fetch(`${server.url}/src/ui/kit.js`)).status, 200, 'andre filer svarer som før');
  assert.equal(answered, null, 'svarer ikke af sig selv');
  const after = (await post(server, 'release')).build;
  assert.notEqual(after, before);
  assert.deepEqual(await post(server, 'answer'), { ok: true, answered: 1 });
  await waiting;
  assert.ok(answered.includes(JSON.stringify(after)), 'svaret er den nye udgaves');
  assert.ok(!answered.includes(JSON.stringify(before)));
  assert.equal((await fetch(`${server.url}/src/ui/main.js`)).status, 200, 'kun én gang som standard');
});
