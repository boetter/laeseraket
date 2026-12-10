import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startDevServer } from '../scripts/dev-server.mjs';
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
