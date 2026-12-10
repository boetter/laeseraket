// Lokal udviklingsserver uden afhængigheder: statiske filer med produktionens
// headers fra netlify.toml, API'et kørt gennem de rigtige handlers mod en
// hukommelses-store, og /__dev/-endpoints til at styre fejl og forsinkelser i e2e-tests.
//
//   node scripts/dev-server.mjs --port 8888 [--root .] [--seed] [--overlay fixtures/v2-app] [--handlers fixtures/v2-server]
//
// --handlers fixtures/v2-server kører den frosne gamle server i stedet for de nye handlers, på
// samme hukommelses-store — så en tilbagerulning af Netlify kan efterlignes lokalt.

import { AsyncLocalStorage } from 'node:async_hooks';
import { createServer } from 'node:http';
import { register } from 'node:module';
import { readFile, stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { handleOperations, handleState, STORE_NAME } from '../netlify/lib/handlers.mjs';
import { createMemoryBlobs } from '../netlify/lib/memory-store.mjs';
import { LEGACY_BLOB_KEY, LEGACY_STORE } from '../src/legacy.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Så længe går der, fra en forespørgsel er modtaget, til et simuleret netudfald lukker forbindelsen.
const DROP_AFTER_MS = 50;

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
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

export async function startDevServer({ port = 8888, root = REPO_ROOT, overlay = null, handlers = null, seed = false, blobs = null, host = '127.0.0.1' } = {}) {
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
    const file = pathname && !pathname.includes('\0') && !hidden ? await findStatic(roots, pathname) : null;
    if (!file) {
      response.writeHead(file === null ? 403 : 404, { ...staticHeaders, 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      return response.end(file === null ? 'Forbudt' : 'Ikke fundet');
    }
    const body = await readFile(file);
    response.writeHead(200, {
      ...staticHeaders,
      'content-type': CONTENT_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'content-length': body.length,
      'cache-control': 'no-store'
    });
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
  return { url: `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${actualPort}`, blobs: memory, close };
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
  const { url } = await startDevServer(options);
  console.log(`Læseraketten kører på ${url}${options.seed ? ' (med familiens testdata)' : ''}${options.overlay ? ` · overlay: ${options.overlay}` : ''}${options.handlers ? ` · server: ${options.handlers}` : ''}`);
}
