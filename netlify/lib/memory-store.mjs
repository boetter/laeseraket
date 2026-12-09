// En hukommelses-udgave af de dele af @netlify/blobs, som handlers.mjs bruger.
// Bruges af unit-tests og den lokale udviklingsserver — aldrig i produktion.
//
// Værdier gemmes som JSON-tekst ligesom hos Netlify, så get() altid giver en
// frisk kopi og ikke en reference, som kalderen kan komme til at ændre i.

const validateKey = key => {
  if (typeof key !== 'string' || key === '') throw new Error('Blob key must not be empty.');
  if (key.startsWith('/') || key.startsWith('%2F')) throw new Error('Blob key must not start with forward slash (/).');
  if (new TextEncoder().encode(key).length > 600) {
    throw new Error('Blob key must be a sequence of Unicode characters whose UTF-8 encoding is at most 600 bytes long.');
  }
};

const validateStoreName = name => {
  if (typeof name !== 'string' || name === '') {
    throw new Error('The `getStore` method requires the name of the store as a string or as the `name` property of an options object');
  }
  if (name.includes('/') || name.includes('%2F')) throw new Error('Store name must not contain forward slashes (/).');
};

export function createMemoryBlobs({ seed } = {}) {
  // storeName -> Map(key -> { text, etag })
  const stores = new Map();
  const failures = [];
  // Hvert kald som { store, method, key } — så tests kan tælle, hvor mange blobs en GET læser.
  const calls = [];
  let etagCounter = 0;

  const bucket = name => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name);
  };

  const writeText = (name, key, text) => {
    etagCounter += 1;
    const etag = `"mem-${etagCounter}"`;
    bucket(name).set(key, { text, etag });
    return etag;
  };
  const write = (name, key, value) => writeText(name, key, JSON.stringify(value));

  // failNext(method, error) får næste kald af metoden (på en vilkårlig store) til at fejle.
  const maybeFail = method => {
    const index = failures.findIndex(failure => failure.method === method);
    if (index === -1) return;
    const [{ error }] = failures.splice(index, 1);
    throw error;
  };

  const loadSeed = () => {
    stores.clear();
    for (const [name, entries] of Object.entries(seed || {})) {
      for (const [key, value] of Object.entries(entries || {})) write(name, key, value);
    }
  };

  const getStore = input => {
    const name = typeof input === 'string' ? input : input?.name;
    validateStoreName(name);
    return {
      async get(key, { type } = {}) {
        calls.push({ store: name, method: 'get', key });
        maybeFail('get');
        const entry = bucket(name).get(key);
        if (!entry) return null;
        if (type === 'json') return JSON.parse(entry.text);
        if (type === undefined || type === 'text') return entry.text;
        throw new Error(`Hukommelses-store understøtter ikke type '${type}'`);
      },
      async setJSON(key, value, options = {}) {
        calls.push({ store: name, method: 'setJSON', key });
        maybeFail('setJSON');
        validateKey(key);
        if ('onlyIfMatch' in options && 'onlyIfNew' in options) {
          throw new Error("The 'onlyIfMatch' and 'onlyIfNew' options are mutually exclusive.");
        }
        if (options.onlyIfNew && typeof options.onlyIfNew !== 'boolean') {
          throw new Error("The 'onlyIfNew' property expects a boolean indicating whether the write should fail if an entry for the key already exists.");
        }
        const existing = bucket(name).get(key);
        if (options.onlyIfNew && existing) return { modified: false };
        if (options.onlyIfMatch && (!existing || existing.etag !== options.onlyIfMatch)) return { modified: false };
        const etag = write(name, key, value);
        return { etag, modified: true };
      },
      // Rå tekst, som set() hos Netlify. Bruges i tests til data, som JSON.stringify ikke selv kan skrive
      // (fx en operation, der er så dybt indlejret, at den sprænger stakken).
      async set(key, text) {
        calls.push({ store: name, method: 'set', key });
        maybeFail('set');
        validateKey(key);
        if (typeof text !== 'string') throw new Error('Hukommelses-store: set() tager kun tekst');
        const etag = writeText(name, key, text);
        return { etag, modified: true };
      },
      async list({ prefix = '' } = {}) {
        calls.push({ store: name, method: 'list', key: prefix });
        maybeFail('list');
        const blobs = [...bucket(name).entries()]
          .filter(([key]) => key.startsWith(prefix))
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([key, entry]) => ({ etag: entry.etag, key }));
        return { blobs, directories: [] };
      },
      async delete(key) {
        calls.push({ store: name, method: 'delete', key });
        maybeFail('delete');
        bucket(name).delete(key);
      }
    };
  };

  // Et øjebliksbillede som { storeNavn: { nøgle: værdi } }, sorteret på nøgle.
  const dump = () => {
    const result = {};
    for (const [name, entries] of [...stores.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (!entries.size) continue;
      result[name] = {};
      for (const key of [...entries.keys()].sort()) result[name][key] = JSON.parse(entries.get(key).text);
    }
    return result;
  };

  const reset = () => {
    failures.length = 0;
    loadSeed();
  };

  const failNext = (method, error = new Error(`Simuleret fejl i ${method}`)) => {
    failures.push({ method, error });
  };

  loadSeed();
  return { getStore, dump, reset, failNext, calls };
}
