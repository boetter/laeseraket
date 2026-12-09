import { emptyState, mergeOperations, validateOperation } from '../../src/state.js';
import { LEGACY_BLOB_KEY, LEGACY_STORE, migrateLegacyState } from '../../src/legacy.js';
import { MAX_OPERATION_BYTES } from '../../src/config.js';

export const STORE_NAME = 'familie-laeseraket-v2';
// Grænsen bor i src/config.js, så klienten aldrig gemmer noget, serveren vil afvise.
export const MAX_BYTES = MAX_OPERATION_BYTES;
// Ingen ægte operation er dybere end fire niveauer (operation → bog → felt). Dybere data
// kan vælte JSON-behandlingen hos serveren eller klienterne og afvises derfor.
export const MAX_DEPTH = 8;
// Antal blobs der hentes ad gangen, så en lang log ikke åbner tusindvis af forbindelser på én gang.
export const READ_CONCURRENCY = 32;

const HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };

const json = (body, status = 200, extraHeaders = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { ...HEADERS, ...extraHeaders }
});

const methodNotAllowed = allow => json({ error: 'Metoden understøttes ikke' }, 405, { allow });
const tooLarge = () => json({ error: 'Anmodningen er for stor' }, 413);

// Læser kroppen, men stopper så snart den passerer grænsen — content-length kan mangle eller lyve.
async function readLimitedBody(request, limit) {
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

// Hvor dybt er værdien indlejret? Det øverste objekt er niveau 1. Tælles med en
// eksplicit stak — en rekursiv udgave ville selv kunne løbe tør for stak.
// Stopper, så snart grænsen er passeret.
export function tooDeep(value, limit = MAX_DEPTH) {
  const stack = [[value, 1]];
  while (stack.length) {
    const [current, depth] = stack.pop();
    if (current === null || typeof current !== 'object') continue;
    if (depth > limit) return true;
    for (const child of Object.values(current)) {
      if (child !== null && typeof child === 'object') stack.push([child, depth + 1]);
    }
  }
  return false;
}

export async function handleOperations(request, { getStore, now = () => new Date() }) {
  if (request.method !== 'POST') return methodNotAllowed('POST');
  if (Number(request.headers.get('content-length') || 0) > MAX_BYTES) return tooLarge();
  const bytes = await readLimitedBody(request, MAX_BYTES);
  if (!bytes) return tooLarge();
  let operation;
  try {
    operation = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return json({ error: 'Ugyldig JSON' }, 400);
  }
  if (tooDeep(operation)) return json({ error: 'Operationen er for dybt indlejret' }, 422);
  const result = validateOperation(operation);
  if (!result.ok) return json({ error: result.error }, 422);
  const store = getStore(STORE_NAME);
  // UUID-nøgler gør skrivninger fra flere enheder append-only i stedet for sidste-skriver-vinder.
  await store.setJSON(`operations/${operation.operationId}`, operation, { onlyIfNew: true });
  await store.setJSON(`snapshots/${now().toISOString().slice(0, 10)}/${operation.operationId}`, operation, { onlyIfNew: true });
  return json({ ok: true }, 201);
}

// Familiens bøger fra v1 ligger stadig i den gamle store og danner bundlinjen,
// som operationsloggen derefter skriver oven på.
async function baseState(getStore) {
  try {
    const legacy = await getStore(LEGACY_STORE).get(LEGACY_BLOB_KEY, { type: 'json' });
    return legacy ? migrateLegacyState(legacy) : emptyState();
  } catch {
    return emptyState();
  }
}

async function mapWithConcurrency(items, limit, task) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export async function handleState(request, { getStore }) {
  if (request.method !== 'GET') return methodNotAllowed('GET');
  const store = getStore(STORE_NAME);
  const { blobs } = await store.list({ prefix: 'operations/' });
  // Alle operationer læses: nøglerne er tilfældige UUID'er, så en afskæring ville skjule tilfældige bøger.
  const operations = await mapWithConcurrency(blobs, READ_CONCURRENCY, blob => store.get(blob.key, { type: 'json' }));
  // En for dyb operation, der allerede ligger i lageret, springes over, så den ikke kan
  // tage hele familiens logbog med sig i faldet.
  const usable = operations.filter(operation => operation && !tooDeep(operation));
  const state = mergeOperations(usable, await baseState(getStore));
  return json(state);
}
