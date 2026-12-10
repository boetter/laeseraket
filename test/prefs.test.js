// Enhedens indstillinger deles af alle faner på enheden: én fane må aldrig skrive sin gamle
// hukommelse oven i det, en anden fane har gemt.
import test from 'node:test';
import assert from 'node:assert/strict';
import { UI_KEY } from '../src/config.js';
import { createPrefs } from '../src/ui/prefs.js';

// Ét lager, som to faner deler; hver fane hører 'storage', når den ANDEN fane skriver (som i browseren).
function sharedStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  const tabs = [];
  return {
    values,
    full: false,
    getItem: key => (values.has(key) ? values.get(key) : null),
    setItem(key, value) {
      if (this.full) throw new DOMException('Lageret er fuldt', 'QuotaExceededError');
      values.set(key, String(value));
      for (const tab of tabs) if (tab !== this.writer) tab.dispatchEvent(Object.assign(new Event('storage'), { key }));
    },
    json: () => JSON.parse(values.get(UI_KEY) ?? 'null'),
    tab() {
      const events = new EventTarget();
      tabs.push(events);
      const prefs = createPrefs(this, events);
      // Skriv som denne fane: de andre får besked.
      return {
        get: key => prefs.get(key),
        set: (key, value) => {
          this.writer = events;
          try {
            prefs.set(key, value);
          } finally {
            this.writer = null;
          }
        }
      };
    }
  };
}

test('prefs.set skriver kun sin egen nøgle oven i det, der står på disken nu', () => {
  const storage = sharedStorage();
  const a = storage.tab();
  const b = storage.tab();
  a.set('owed', { 'milestone:50': true });
  b.set('reader', 'hugo');
  assert.deepEqual(storage.json().owed, { 'milestone:50': true }, 'fane B skrev ikke sin gamle "owed" oven i');
  a.set('owed', {});
  assert.equal(storage.json().reader, 'hugo', 'fane A skrev ikke sin gamle læser oven i');
  assert.deepEqual(storage.json().owed, {});
});

test('prefs.get følger med, når en anden fane har gemt', () => {
  const storage = sharedStorage();
  const a = storage.tab();
  const b = storage.tab();
  assert.deepEqual(b.get('lost'), {});
  a.set('lost', { 'milestone:50': 1 });
  assert.deepEqual(b.get('lost'), { 'milestone:50': 1 });
  a.set('journeyMode', '2d');
  assert.equal(b.get('journeyMode'), '2d');
});

test('prefs.set bevarer nøgler, denne udgave ikke kender (fx den ældre "seen")', () => {
  const storage = sharedStorage({ [UI_KEY]: JSON.stringify({ seen: ['milestone:25'], welcomed: true, ukendt: 3 }) });
  const prefs = storage.tab();
  prefs.set('primed', true);
  assert.deepEqual(storage.json(), { seen: ['milestone:25'], welcomed: true, ukendt: 3, primed: true });
});

test('ulæselige "owed" eller "lost" giver tomme værdier', () => {
  for (const raw of ['{"lost":"nej"}', '{"lost":[1]}', '{"lost":null}']) {
    const prefs = createPrefs(sharedStorage({ [UI_KEY]: raw }), new EventTarget());
    assert.deepEqual(prefs.get('lost'), {}, raw);
  }
});

test('et fuldt lager: værdien gælder i fanen, til den lukkes — og den næste ændring mister den ikke', () => {
  const storage = sharedStorage({ [UI_KEY]: JSON.stringify({ reader: 'marie' }) });
  const prefs = storage.tab();
  storage.full = true;
  prefs.set('primed', true);
  prefs.set('welcomed', true);
  assert.equal(prefs.get('primed'), true);
  assert.equal(prefs.get('welcomed'), true);
  assert.equal(prefs.get('reader'), 'marie');
  storage.full = false;
  prefs.set('reader', 'hugo');
  assert.equal(prefs.get('primed'), true, 'det, der ikke kunne gemmes, gælder stadig');
  assert.deepEqual(storage.json(), { reader: 'hugo' });
});

test('et lager, der slet ikke kan læses, vælter ikke appen og glemmer ikke fanens egne værdier', () => {
  const broken = { getItem() { throw new Error('låst'); }, setItem() { throw new Error('fuldt'); } };
  const prefs = createPrefs(broken, new EventTarget());
  prefs.set('reader', 'marie');
  prefs.set('primed', true);
  assert.equal(prefs.get('reader'), 'marie');
  assert.equal(prefs.get('primed'), true);
});
