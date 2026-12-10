// Lokal udviklingsserver uden afhængigheder: statiske filer med produktionens
// headers fra netlify.toml, API'et kørt gennem de rigtige handlers mod en
// hukommelses-store, og /__dev/-endpoints til at styre fejl og forsinkelser i e2e-tests.
//
//   node scripts/dev-server.mjs --port 8888 [--root .] [--seed] [--overlay fixtures/v2-app] [--handlers fixtures/v2-server]
//
// --handlers fixtures/v2-server kører den frosne gamle server i stedet for de nye handlers, på
// samme hukommelses-store — så en tilbagerulning af Netlify kan efterlignes lokalt.
//
// Udgaven: /sw.js og forsiden stemples med samme fingeraftryk som i det byggede dist/ (se
// stampApp i scripts/shell.mjs), så udvikling og browserscenarier kører produktionens
// service worker-strategi. Kommandolinjens server følger filerne: gem en fil, og næste
// forespørgsel giver en ny udgave. En server, som scenarierne starter, holder fast i den udgave
// (aftryk og appens filer), den læste ved start — andre kan gemme filer i træet imens — og skifter
// kun aftryk med /__dev/release.
//
// Som værten: statiske filer får samme typer og samme caching som på Netlify (public, max-age=0,
// must-revalidate, en stærk ETag af indholdet og 304 på If-None-Match); caching: 'no-store' slår
// det fra.
// marked: true giver hver udgave et indhold, der bærer udgaven (se MARK), så et scenarie kan se,
// om en side kører moduler fra to udgaver. Uden marked serveres filerne byte for byte, som de er.

import { AsyncLocalStorage } from 'node:async_hooks';
import { createServer } from 'node:http';
import { register } from 'node:module';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { handleOperations, handleState, STORE_NAME } from '../netlify/lib/handlers.mjs';
import { createMemoryBlobs } from '../netlify/lib/memory-store.mjs';
import { LEGACY_BLOB_KEY, LEGACY_STORE } from '../src/legacy.js';
import { buildId, shellFiles, stampPage, stampWorker } from './shell.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Så længe går der, fra en forespørgsel er modtaget, til et simuleret netudfald lukker forbindelsen.
const DROP_AFTER_MS = 50;

// Typerne, som værten sender dem i dag (også manifestet, der kommer som application/octet-stream):
// service workeren afviser en installation, hvor en fil ikke ligner det, den er.
const CONTENT_TYPES = {
  '.html': 'text/html; charset=UTF-8',
  '.js': 'application/javascript; charset=UTF-8',
  '.mjs': 'application/javascript; charset=UTF-8',
  '.css': 'text/css; charset=UTF-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/octet-stream',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8'
};

// Læser [[headers]]-blokken for "/*" i netlify.toml, så CSP'en lokalt er byte-identisk med produktionen.
export function parseNetlifyHeaders(toml) {
  const headers = {};
  let inHeaders = false;
  let matchesAll = false;
  let inValues = false;
  for (const rawLine of toml.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line === '[[headers]]') {
      inHeaders = true;
      matchesAll = false;
      inValues = false;
      continue;
    }
    if (line.startsWith('[')) {
      inValues = inHeaders && line === '[headers.values]';
      if (!inValues) inHeaders = inHeaders && line.startsWith('[headers');
      continue;
    }
    if (!inHeaders) continue;
    const match = line.match(/^([A-Za-z0-9_-]+)\s*=\s*"((?:[^"\\]|\\.)*)"$/);
    if (!match) continue;
    const [, key, rawValue] = match;
    const value = rawValue.replace(/\\(["\\])/g, '$1');
    if (!inValues && key === 'for') matchesAll = value === '/*';
    if (inValues && matchesAll) headers[key] = value;
  }
  return headers;
}

const readBody = async request => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
};

const sendJson = (response, status, body) => {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(body));
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function isFile(file) {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

// Finder filen under en rod uden at slippe ud af den (../ og kodede varianter).
function resolveInside(root, pathname) {
  const target = path.resolve(root, `.${pathname}`);
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) return null;
  return target;
}

async function findStatic(roots, pathname) {
  for (const root of roots) {
    const target = resolveInside(root, pathname);
    if (!target) return null;
    if (await isFile(target)) return target;
    const index = path.join(target, 'index.html');
    if (await isFile(index)) return index;
  }
  return '';
}

// De frosne funktioner importerer '@netlify/blobs', som ikke findes lokalt. En resolve-hook peger
// pakken over på den hukommelses-store, som den aktuelle anmodning hører til (AsyncLocalStorage),
// så flere servere i samme proces aldrig blander deres lagre sammen.
const blobScope = new AsyncLocalStorage();
let frozenHooks = false;

async function loadFrozenHandlers(rootDir, dir) {
  if (!frozenHooks) {
    globalThis.__laeseraketDevBlobs = blobScope;
    const hooks = `export async function resolve(specifier, context, next) {
  if (specifier === '@netlify/blobs') {
    return { url: 'data:text/javascript,export const getStore = (...args) => globalThis.__laeseraketDevBlobs.getStore().getStore(...args);', shortCircuit: true };
  }
  return next(specifier, context);
}`;
    register(`data:text/javascript,${encodeURIComponent(hooks)}`);
    frozenHooks = true;
  }
  const load = async name => (await import(pathToFileURL(path.resolve(rootDir, dir, name)).href)).default;
  const [operations, state] = await Promise.all([load('operations.mjs'), load('state.mjs')]);
  return {
    operations: (request, { getStore }) => blobScope.run({ getStore }, () => operations(request)),
    state: (request, { getStore }) => blobScope.run({ getStore }, () => state(request))
  };
}

async function writeOperations(blobs, operations) {
  const store = blobs.getStore(STORE_NAME);
  let written = 0;
  for (const operation of operations) {
    if (!operation || typeof operation.operationId !== 'string') continue;
    await store.setJSON(`operations/${operation.operationId}`, operation);
    written += 1;
  }
  return written;
}

// En udgave, som /__dev/release kan gøre i stykker med vilje: modulet kaster, så snart det køres.
const BREAK = "throw new Error('Udgaven er gjort i stykker med vilje (dev-serverens /__dev/release)');\n";

// Med marked får hvert af skallens JavaScript-filer én linje først, der skriver filens udgave i
// globalThis.__laeseraketBuilds — så kan et scenarie se, hvilken udgave hvert indlæst modul kom fra.
export const MARKS = '__laeseraketBuilds';
const MARK = (url, build) => `globalThis.${MARKS} = globalThis.${MARKS} || {}; globalThis.${MARKS}[${JSON.stringify(url)}] = ${JSON.stringify(build)};\n`;

// Stærk ETag af det, der faktisk sendes (efter stempling og mærker).
const etagOf = body => `"${createHash('sha256').update(body).digest('hex').slice(0, 32)}"`;
const HOST_CACHING = 'public, max-age=0, must-revalidate';
const matchesEtag = (header, etag) => Boolean(header) && (header.trim() === '*' || header.split(',').some(entry => entry.trim() === etag));

// Udgaven, som den ligger på disken lige nu, plus dev-serverens udgivelsestæller (release), de
// filer, den udgivelse har gjort i stykker (broken), og om indholdet bærer mærker (marked).
// Tælleren 0 uden brud og mærker giver præcis byggets aftryk. Mærkerne er givet af udgaven, så
// aftrykket følger indholdet, som det gør for rigtige filer.
function snapshotBuild(rootDir, release, broken, marked = false) {
  const changes = release || broken.length ? `${release}:${[...broken].sort().join(',')}` : '';
  const extra = marked ? `${changes}|marked` : changes;
  try {
    const build = buildId(rootDir, extra);
    return { build, release, broken: [...broken], marked, worker: stampWorker(readFileSync(path.join(rootDir, 'sw.js'), 'utf8'), build) };
  } catch (error) {
    // Uden en gyldig sw.js serveres filerne, som de er: sådan en service worker gemmer intet.
    console.warn(`Udgaven kunne ikke stemples: ${error.message}`);
    return { build: '', release, broken: [...broken], marked, worker: null };
  }
}

// Indholdet af appens filer, som de ligger ved start. En udgave er både et aftryk og et indhold:
// gemmer en anden en fil midt i et scenarie, må service workeren ikke installere en blanding af
// før og efter under ét aftryk (præcis det, en udgave skal beskytte imod).
function snapshotFiles(rootDir) {
  const files = new Map();
  try {
    for (const url of shellFiles(rootDir)) {
      if (url !== '/') files.set(path.join(rootDir, url), readFileSync(path.join(rootDir, url)));
    }
  } catch (error) {
    console.warn(`Appens filer kunne ikke læses på forhånd: ${error.message}`);
  }
  return files;
}

// Statiske fejlregler: path er en adresse eller et præfiks, der slutter med *.
const matchesPath = (rule, pathname) => (rule.path.endsWith('*') ? pathname.startsWith(rule.path.slice(0, -1)) : rule.path === pathname);

export async function startDevServer({ port = 8888, root = REPO_ROOT, overlay = null, handlers = null, seed = false, blobs = null, host = '127.0.0.1', follow = false, build = null, marked = false, caching = 'host' } = {}) {
  const rootDir = path.resolve(root);
  const api = handlers
    ? await loadFrozenHandlers(rootDir, handlers)
    : { operations: handleOperations, state: handleState };
  const roots = overlay ? [path.resolve(rootDir, overlay), rootDir] : [rootDir];
  const staticHeaders = parseNetlifyHeaders(await readFile(path.join(rootDir, 'netlify.toml'), 'utf8'));
  const memory = blobs || createMemoryBlobs();
  // Fejlregler pr. mål ('operations' | 'state'): [{ status, remaining }]
  let faults = [];
  let delayMs = 0;
  // Fejlregler for statiske filer: [{ path, status: 'offline' | 'hang' | 'hold' | 400-599, remaining }]
  let staticFaults = [];
  const hanging = new Set();
  // Filer, der holdes tilbage: de besvares først med /__dev/answer — med det, serveren serverer da.
  let held = [];
  const workerFile = path.join(rootDir, 'sw.js');
  const pageFile = path.join(rootDir, 'index.html');
  // follow: udgaven regnes ud ved hver forespørgsel. Ellers fryses den ved start (eller overtages
  // fra en tidligere server via build, så et scenarie kan "genstarte nettet" uden ny udgave).
  const marks = build?.marked ?? Boolean(marked);
  let frozen = follow ? null : build || snapshotBuild(rootDir, 0, [], marks);
  // En server, der overtager en udgave fra en anden (build), overtager også dens indhold.
  const files = follow ? null : build?.files || snapshotFiles(rootDir);
  if (frozen) frozen.files = files;
  let release = build?.release ?? 0;
  let broken = new Set(build?.broken ?? []);
  const currentBuild = () => frozen || snapshotBuild(rootDir, release, [...broken], marks);

  if (seed) {
    const { familyOperations } = await import(pathToFileURL(path.join(REPO_ROOT, 'fixtures/family.js')).href);
    await writeOperations(memory, familyOperations);
  }

  // Et netudfald: forbindelsen lukkes uden svar, så fetch() fejler. Den lukkes et øjeblik efter
  // forespørgslen og ikke i samme nu. Lukker serveren, mens forespørgslen endnu er på vej, går
  // netværksprocessen i Playwrights WebKit (WPE på Linux) af og til ned — og med den forsvinder
  // testkontekstens localStorage, så et scenarie pludselig "mangler" de data, det selv lagde ind.
  // Målt med 50 runder ad gangen: 9 nedbrud ved straks-lukning, ingen i 100 runder med pausen.
  const dropConnection = request => {
    const { socket } = request;
    const timer = setTimeout(() => socket.destroy(), DROP_AFTER_MS);
    socket.once('close', () => clearTimeout(timer));
  };

  const takeStaticFault = pathname => {
    const rule = staticFaults.find(entry => entry.remaining > 0 && matchesPath(entry, pathname));
    if (!rule) return null;
    rule.remaining -= 1;
    staticFaults = staticFaults.filter(entry => entry.remaining > 0);
    return rule;
  };

  const heal = pathname => {
    staticFaults = pathname ? staticFaults.filter(entry => entry.path !== pathname) : [];
    for (const socket of hanging) socket.destroy();
    hanging.clear();
    for (const entry of held) entry.request.socket.destroy();
    held = [];
  };

  const takeFault = target => {
    const rule = faults.find(entry => entry.target === target && entry.remaining > 0);
    if (!rule) return null;
    rule.remaining -= 1;
    faults = faults.filter(entry => entry.remaining > 0);
    return rule;
  };

  async function handleApi(request, response, url, target) {
    if (delayMs) await sleep(delayMs);
    const fault = takeFault(target);
    if (fault?.status === 'offline') {
      // Lukker forbindelsen uden svar, så fetch() fejler som ved et netværksudfald.
      dropConnection(request);
      return;
    }
    if (fault) {
      // Kroppen læses færdig, så klienten ikke får en nulstillet forbindelse i stedet for statuskoden.
      await readBody(request);
      return sendJson(response, fault.status, { error: 'Simuleret fejl fra udviklingsserveren' });
    }
    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    const webRequest = new Request(url, {
      method: request.method,
      headers: request.headers,
      body: hasBody ? Readable.toWeb(request) : undefined,
      duplex: hasBody ? 'half' : undefined
    });
    const handler = target === 'state' ? api.state : api.operations;
    const webResponse = await handler(webRequest, { getStore: memory.getStore });
    response.writeHead(webResponse.status, Object.fromEntries(webResponse.headers));
    response.end(Buffer.from(await webResponse.arrayBuffer()));
  }

  async function handleDev(request, response, url) {
    const action = url.pathname.slice('/__dev/'.length);
    if (action === 'dump' && request.method === 'GET') return sendJson(response, 200, memory.dump());
    if (action === 'build' && request.method === 'GET') {
      const { build: id, release: number, broken: parts, marked: carries } = currentBuild();
      return sendJson(response, 200, { build: id, release: number, broken: parts, marked: carries });
    }
    if (action === 'held' && request.method === 'GET') return sendJson(response, 200, { held: held.map(entry => entry.pathname) });
    if (request.method !== 'POST') return sendJson(response, 405, { error: 'Brug POST' });
    const text = await readBody(request);
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      return sendJson(response, 400, { error: 'Ugyldig JSON' });
    }
    if (action === 'reset') {
      // Tømmer lageret helt (også et --seed), og fjerner fejlregler og forsinkelse.
      memory.reset();
      for (const [name, entries] of Object.entries(memory.dump())) {
        for (const key of Object.keys(entries)) await memory.getStore(name).delete(key);
      }
      faults = [];
      delayMs = 0;
      heal();
      return sendJson(response, 200, { ok: true });
    }
    if (action === 'seed') {
      const operations = Array.isArray(body) ? body : Array.isArray(body?.operations) ? body.operations : [];
      const written = await writeOperations(memory, operations);
      if (body && !Array.isArray(body) && body.legacy) {
        await memory.getStore(LEGACY_STORE).setJSON(LEGACY_BLOB_KEY, body.legacy);
      }
      return sendJson(response, 200, { ok: true, written });
    }
    if (action === 'fail' && typeof body?.path === 'string') {
      // En statisk fil (eller alle under et præfiks: "/src/*") fejler: 'offline' lukker forbindelsen,
      // 'hang' svarer aldrig, 'hold' holdes tilbage til /__dev/answer, en fejlkode svarer med den.
      // count: et antal gange eller 'always'.
      const { path: target, status } = body;
      const count = body.count === 'always' ? Number.MAX_SAFE_INTEGER : Number.isInteger(body.count) && body.count > 0 ? body.count : 1;
      if (!target.startsWith('/')) return sendJson(response, 400, { error: 'path skal begynde med /' });
      if (status !== 'offline' && status !== 'hang' && status !== 'hold' && !(Number.isInteger(status) && status >= 400 && status <= 599)) {
        return sendJson(response, 400, { error: "status skal være en fejlkode (400-599), 'offline', 'hang' eller 'hold'" });
      }
      staticFaults.push({ path: target, status, remaining: count });
      return sendJson(response, 200, { ok: true });
    }
    if (action === 'heal') {
      // Fjerner fejlreglerne for statiske filer (alle, eller kun body.path) og lukker hængende og
      // tilbageholdte svar.
      heal(typeof body?.path === 'string' ? body.path : null);
      return sendJson(response, 200, { ok: true });
    }
    if (action === 'answer') {
      // Besvarer de tilbageholdte filer (alle, eller kun body.path) — med det, serveren serverer nu.
      const target = typeof body?.path === 'string' ? body.path : null;
      const now = held.filter(entry => !target || entry.pathname === target);
      held = held.filter(entry => !now.includes(entry));
      for (const entry of now) serveFile(entry.request, entry.response, entry.pathname, entry.file).catch(() => entry.response.destroy());
      return sendJson(response, 200, { ok: true, answered: now.length });
    }
    if (action === 'release') {
      // Lader som om, en ny udgave er lagt op: nyt fingeraftryk i /sw.js og på forsiden. broken: filer,
      // der i den udgave kaster en fejl, så snart de køres (en udgave, der ikke kan starte).
      release += 1;
      broken = new Set(Array.isArray(body?.broken) ? body.broken.filter(entry => typeof entry === 'string') : []);
      if (!follow) frozen = { ...snapshotBuild(rootDir, release, [...broken], marks), files };
      const { build: id, release: number, broken: parts } = currentBuild();
      return sendJson(response, 200, { ok: true, build: id, release: number, broken: parts });
    }
    if (action === 'fail') {
      const target = body?.target;
      const status = body?.status;
      const count = Number.isInteger(body?.count) && body.count > 0 ? body.count : 1;
      if (target !== 'operations' && target !== 'state') return sendJson(response, 400, { error: "target skal være 'operations' eller 'state'" });
      if (status !== 'offline' && !(Number.isInteger(status) && status >= 400 && status <= 599)) {
        return sendJson(response, 400, { error: "status skal være en fejlkode (400-599) eller 'offline'" });
      }
      faults.push({ target, status, remaining: count });
      return sendJson(response, 200, { ok: true });
    }
    if (action === 'delay') {
      const ms = Number(body?.ms);
      delayMs = Number.isFinite(ms) && ms > 0 ? Math.min(ms, 60_000) : 0;
      return sendJson(response, 200, { ok: true, ms: delayMs });
    }
    return sendJson(response, 404, { error: 'Ukendt dev-endpoint' });
  }

  async function handleStatic(request, response, url) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { ...staticHeaders, allow: 'GET, HEAD', 'cache-control': 'no-store' });
      return response.end();
    }
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      pathname = null;
    }
    // Skjulte filer (.git, .env …) serveres aldrig, heller ikke lokalt.
    const hidden = pathname?.split(/[\\/]/).some(segment => segment.startsWith('.') && segment !== '.well-known');
    const fault = pathname ? takeStaticFault(pathname) : null;
    if (fault?.status === 'offline') {
      dropConnection(request);
      return;
    }
    if (fault?.status === 'hang') {
      // Svarer aldrig: som en forbindelse, der hænger. /__dev/heal (eller serverens lukning) slipper den.
      hanging.add(request.socket);
      request.socket.once('close', () => hanging.delete(request.socket));
      return;
    }
    if (fault && fault.status !== 'hold') {
      response.writeHead(fault.status, { ...staticHeaders, 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      return response.end('Simuleret fejl fra udviklingsserveren');
    }
    const file = pathname && !pathname.includes('\0') && !hidden ? await findStatic(roots, pathname) : null;
    if (fault?.status === 'hold') {
      held.push({ request, response, pathname, file });
      request.socket.once('close', () => { held = held.filter(entry => entry.request !== request); });
      return;
    }
    return serveFile(request, response, pathname, file);
  }

  // Svaret på en statisk fil, som serveren serverer den lige nu.
  async function serveFile(request, response, pathname, file) {
    if (!file) {
      // Værten svarer en manglende fil med en HTML-side.
      response.writeHead(file === null ? 403 : 404, { ...staticHeaders, 'content-type': 'text/html; charset=UTF-8', 'cache-control': 'no-store' });
      return response.end(file === null ? 'Forbudt' : 'Ikke fundet');
    }
    let body = files?.get(file) ?? await readFile(file);
    const current = currentBuild();
    // Kun appens egen sw.js og forside stemples — ikke den gamle app i et overlay.
    if (file === workerFile || file === pageFile) {
      if (file === workerFile && current.worker) body = Buffer.from(current.worker);
      if (file === pageFile && current.build) {
        try {
          body = Buffer.from(stampPage(body.toString('utf8'), current.build));
        } catch {
          // En forside uden data-build serveres, som den er.
        }
      }
    }
    if (current.broken.includes(pathname)) body = Buffer.concat([Buffer.from(BREAK), body]);
    // Mærket står allerførst, så også en udgave, der kaster, har sagt, hvor den kom fra.
    if (current.marked && current.build && files?.has(file) && file.endsWith('.js')) {
      body = Buffer.concat([Buffer.from(MARK(pathname, current.build)), body]);
    }
    const headers = {
      ...staticHeaders,
      'content-type': CONTENT_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store'
    };
    if (caching === 'host') {
      headers['cache-control'] = HOST_CACHING;
      headers.etag = etagOf(body);
      if (matchesEtag(request.headers['if-none-match'], headers.etag)) {
        response.writeHead(304, headers);
        return response.end();
      }
    }
    response.writeHead(200, { ...headers, 'content-length': body.length });
    response.end(request.method === 'HEAD' ? undefined : body);
  }

  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, `http://${request.headers.host || `${host}:${port}`}`);
      if (url.pathname === '/api/state' || url.pathname === '/.netlify/functions/state') return await handleApi(request, response, url, 'state');
      if (url.pathname === '/api/operations' || url.pathname === '/.netlify/functions/operations') return await handleApi(request, response, url, 'operations');
      if (url.pathname.startsWith('/__dev/')) return await handleDev(request, response, url);
      return await handleStatic(request, response, url);
    } catch (error) {
      if (!response.headersSent) sendJson(response, 500, { error: String(error?.message || error) });
      else response.destroy();
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const actualPort = server.address().port;
  const close = () => new Promise(resolve => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
  return {
    url: `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${actualPort}`,
    blobs: memory,
    close,
    // Udgaven, serveren stempler lige nu. Gives den videre som build til en ny server, fortsætter
    // den samme udgave — som når nettet kommer tilbage uden en ny udgivelse.
    build: currentBuild
  };
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--seed') options.seed = true;
    else if (arg === '--port') options.port = Number(argv[++index]);
    else if (arg === '--root') options.root = argv[++index];
    else if (arg === '--overlay') options.overlay = argv[++index];
    else if (arg === '--handlers') options.handlers = argv[++index];
    else if (arg === '--host') options.host = argv[++index];
    else throw new Error(`Ukendt argument: ${arg}`);
  }
  return options;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = parseArgs(process.argv.slice(2));
  const { url } = await startDevServer({ follow: true, ...options });
  console.log(`Læseraketten kører på ${url}${options.seed ? ' (med familiens testdata)' : ''}${options.overlay ? ` · overlay: ${options.overlay}` : ''}${options.handlers ? ` · server: ${options.handlers}` : ''}`);
}
