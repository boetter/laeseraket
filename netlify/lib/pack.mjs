import { Buffer } from 'node:buffer';
import { isDeepStrictEqual } from 'node:util';

// Pakken er én ekstra blob med KOPIER af operationer, der allerede er læst én gang.
// Med tusindvis af operationer ville GET /api/state ellers koste én læsning pr. operation
// ved hver eneste synkronisering. Listningen af "operations/" er stadig den eneste sandhed
// om, hvilke operationer der findes — pakken er kun en genvej til at læse dem.
export const PACK_KEY = 'packs/operations-v1';
export const OPERATION_PREFIX = 'operations/';
// En ny pakke skrives først, når den sparer mindst så mange læsninger, så en GET ikke
// skriver en stor blob for hver ny operation.
export const PACK_MIN_NEW = 20;
// Pakken læses ved hver GET, så den må ikke vokse uden grænse. Loftet gælder hele den
// gemte pakke i UTF-8-bytes (etags, nøgler og indpakning medregnet), så det er den størrelse,
// det siger. Det, der ikke kan være i den, læses bare enkeltvis som hidtil.
// 16 MB rækker til omkring 30.000 operationer — mange års bogmærker. Længe før det er det
// selve listningen (1.000 nøgler pr. side), der sætter grænsen for, hvor stor loggen kan blive.
export const PACK_MAX_BYTES = 16_000_000;

const isObject = value => value !== null && typeof value === 'object';
const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

export const operationIdOf = key => key.slice(OPERATION_PREFIX.length);

// Kun en ikke-tom tekst-etag kan bevise noget. Uden etag (eller med en tom, som den lokale
// sandkasse giver, hvis filen forsvinder under listningen) kunne en overskrevet blob ikke
// skelnes fra den pakkede kopi — så pakkes og bruges sådan en blob aldrig, men læses hver gang.
const provableEtag = etag => typeof etag === 'string' && etag !== '';

// Pakkens operationer som et opslag. Alt, hvad der ikke ligner en pakke — mangler, kan ikke
// læses, har en anden form — er bare en tom pakke: så læses alt enkeltvis som før.
export async function readPack(store) {
  try {
    const pack = await store.get(PACK_KEY, { type: 'json' });
    if (isObject(pack) && pack.version === 1 && isObject(pack.operations) && !Array.isArray(pack.operations)) return pack.operations;
  } catch (error) {
    console.error('Pakken kunne ikke læses — alle operationer læses enkeltvis', error);
  }
  return {};
}

// Den pakkede kopi bruges kun, hvis den beviseligt er den blob, listningen viser nu:
// samme etag (en overskrevet blob får en ny) og samme operation-id som nøglen (en post,
// der er havnet under en forkert nøgle, kan aldrig stå i stedet for en anden operation).
// Alt andet — også arvede egenskaber som "__proto__" — giver undefined, og bloben læses.
// Etaggen beviser kun noget, fordi operationer skrives én gang (onlyIfNew) og pakken kun
// skrives af serveren selv: en post med rigtig etag og id men andet indhold ville blive troet.
// Overskriv derfor aldrig en operation i hånden. Skal det alligevel ske, så slet bagefter
// packs/operations-v1 — det er altid ufarligt, for pakken er kun en kopi.
export function packedCopy(packOperations, blob) {
  const id = operationIdOf(blob.key);
  if (!hasOwn(packOperations, id)) return undefined;
  const entry = packOperations[id];
  if (!provableEtag(blob.etag) || !isObject(entry) || entry.etag !== blob.etag) return undefined;
  if (!isObject(entry.operation) || entry.operation.operationId !== id) return undefined;
  return entry.operation;
}

// JSON-teksten for en operation, der må pakkes, ellers null. Kun et objekt med sin egen
// nøgles id, der ikke er for dybt. Kopien skal desuden overleve en tur gennem JSON uændret:
// rå tekst som 1e400 læses som Infinity, men ville komme tilbage fra pakken som null — og
// null er en gyldig deletedAt, så en ugyldig bog kunne pludselig blive gyldig.
function packableText(id, operation, tooDeep) {
  if (!isObject(operation) || operation.operationId !== id || tooDeep(operation)) return null;
  const text = JSON.stringify(operation);
  return isDeepStrictEqual(JSON.parse(text), operation) ? text : null;
}

const PACK_WRAPPER_BYTES = Buffer.byteLength(JSON.stringify({ version: 1, operations: {} }));

// Den nye pakke dækker kun den aktuelle listning, i listningens rækkefølge, med etags fra
// listningen. Nøgler, der ikke længere er listet, falder ud og kan aldrig vække noget til live.
// entries: [{ blob, operation, packed }] — packed er sand, når kopien kom fra den gamle pakke.
// Giver pakken og gain: hvor mange flere operationer den nye pakke sparer en læsning af end
// den gamle. Når loftet er nået, er gain 0 (nye operationer kan kun skubbe gamle ud), og så er
// der intet at vinde ved at skrive den igen.
export function buildPack(entries, { tooDeep, maxBytes = PACK_MAX_BYTES }) {
  // Uden prototype, så et id som "__proto__" bliver en almindelig nøgle.
  const operations = Object.create(null);
  let bytes = PACK_WRAPPER_BYTES;
  let count = 0;
  for (const { blob, operation } of entries) {
    if (!provableEtag(blob.etag)) continue;
    const id = operationIdOf(blob.key);
    const text = packableText(id, operation, tooDeep);
    if (text === null) continue;
    const entry = { etag: blob.etag, operation };
    // Præcis det, posten fylder i den gemte JSON: "id":{"etag":…,"operation":…} plus komma.
    const size = Buffer.byteLength(JSON.stringify(id)) + 1 + Buffer.byteLength(JSON.stringify(entry)) + (count ? 1 : 0);
    if (bytes + size > maxBytes) break;
    bytes += size;
    count += 1;
    operations[id] = entry;
  }
  const reused = entries.filter(entry => entry.packed).length;
  return { pack: { version: 1, operations }, gain: count - reused };
}

// Hvor mange af de enkeltvis læste operationer ville kunne pakkes? En billig øvre grænse for
// gain, så pakken kun bygges, når den overhovedet kan spare PACK_MIN_NEW læsninger.
export function countPackable(entries, tooDeep) {
  return entries.filter(({ blob, operation, packed }) => !packed && provableEtag(blob.etag) && packableText(operationIdOf(blob.key), operation, tooDeep) !== null).length;
}

// En ny pakke er kun en genvej: kan den ikke skrives, svarer GET præcis som uden.
export async function writePack(store, pack) {
  try {
    await store.setJSON(PACK_KEY, pack);
  } catch (error) {
    console.error('Pakken kunne ikke skrives — næste GET læser bare flere operationer enkeltvis', error);
  }
}
