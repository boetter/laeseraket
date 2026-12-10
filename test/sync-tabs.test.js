// To faner på samme enhed deler ét lager. Den gamle app (uden boghylde og profiler) gemmer hele sin
// tilstand oven i den nye apps — den nye fane skal lægge tilbage, hvad den skrivning tabte,
// og to nye faner må ikke skrive frem og tilbage i det uendelige.
import test from 'node:test';
import assert from 'node:assert/strict';
import { STORAGE_KEY } from '../src/config.js';
import { createBook, createShelfItem, sanitizeState } from '../src/state.js';
import { createStore } from '../src/store.js';

// Ét fælles lager. Hver fane skriver gennem sin egen indgang; en skrivning giver en
// storage-hændelse i alle de ANDRE faner — senere, som i browseren.
function sharedDevice() {
  const values = new Map();
  const tabs = [];
  const pending = [];
  const writes = {};

  function tab(name) {
    const listeners = new Set();
    const events = {
      addEventListener: (type, listener) => type === 'storage' && listeners.add(listener),
      removeEventListener: (type, listener) => listeners.delete(listener)
    };
    const storage = {
      getItem: key => (values.has(key) ? values.get(key) : null),
      setItem(key, value) {
        values.set(key, String(value));
        if (key !== STORAGE_KEY) return;
        writes[name] = (writes[name] ?? 0) + 1;
        for (const other of tabs) {
          if (other.name !== name) pending.push({ to: other, event: { key, newValue: String(value) } });
        }
      },
      removeItem: key => values.delete(key)
    };
    const entry = { name, listeners, storage, events };
    tabs.push(entry);
    return entry;
  }

  // Leverer hændelser, til der ikke kommer flere. Stopper en løkke efter 100 hændelser.
  function settle() {
    let delivered = 0;
    while (pending.length) {
      assert.ok(++delivered < 100, 'fanerne skriver frem og tilbage uden ende');
      const { to, event } = pending.shift();
      for (const listener of to.listeners) listener(event);
    }
    return delivered;
  }

  const newTab = name => {
    const { storage, events } = tab(name);
    return createStore({ storage, events, fetch: async () => { throw new TypeError('offline'); } });
  };
  // Den gamle app har ingen storage-lytter; den gemmer bare sin egen tilstand.
  const oldTab = () => {
    const { storage } = tab('gammel');
    return { save: state => storage.setItem(STORAGE_KEY, JSON.stringify(state)) };
  };
  const disk = () => JSON.parse(values.get(STORAGE_KEY));
  return { newTab, oldTab, settle, writes, disk, resetWrites: () => { for (const key of Object.keys(writes)) delete writes[key]; } };
}

let counter = 0;
const nextId = () => `70000000-0000-4000-8000-${(++counter).toString(16).padStart(12, '0')}`;
const T = '2026-12-09T10:00:00.000Z';
const book = title => createBook({ title, author: '', pages: 40, reader: 'alfred', emoji: '😂', comment: '', date: '2026-12-09' }, T, nextId());
const upsert = entry => ({ operationId: nextId(), type: 'upsert', createdAt: entry.updatedAt, book: entry });

test('F9: den gamle app overskriver lageret — den nye fane lægger hyldebog og figur tilbage med én skrivning', () => {
  const device = sharedDevice();
  const fresh = device.newTab('ny');
  const old = device.oldTab();
  const item = createShelfItem({ reader: 'hugo', status: 'reading', title: 'Ronja', pages: 240 }, T, nextId());
  fresh.commit([
    { operationId: nextId(), type: 'shelf', createdAt: T, item },
    { operationId: nextId(), type: 'profile', createdAt: T, updatedAt: T, reader: 'hugo', avatar: '🦖' }
  ]);
  device.settle();
  device.resetWrites();

  // Den gamle app kender kun bøger: den gemmer sin egen tilstand med en ny bog.
  const oldBook = book('Fra den gamle app');
  old.save({ books: [oldBook], prize: '', prizeUpdatedAt: '', celebrated: [], muted: false });
  assert.deepEqual(device.disk().shelf, undefined, 'den gamle skrivning tabte hylden på disken');
  device.settle();

  const disk = sanitizeState(device.disk());
  assert.deepEqual(disk.shelf, [item], 'hyldebogen er tilbage på disken');
  assert.deepEqual(disk.profiles, { hugo: { avatar: '🦖', updatedAt: T } });
  assert.deepEqual(disk.books.map(entry => entry.id), [oldBook.id], 'den gamle apps bog er bevaret');
  assert.deepEqual(device.writes, { gammel: 1, ny: 1 });
  assert.deepEqual(fresh.getState().books.map(entry => entry.id), [oldBook.id]);
});

test('F9: to nye faner, der gemmer samtidig, ender ens efter højst én ekstra skrivning hver', () => {
  const device = sharedDevice();
  const a = device.newTab('a');
  const b = device.newTab('b');
  const x = book('X');
  const y = book('Y');
  // Begge gemmer, før nogen af dem har hørt om den andens ændring.
  a.commit(upsert(x));
  b.commit(upsert(y));
  device.settle();
  assert.deepEqual(device.writes, { a: 2, b: 2 });
  const ids = [x.id, y.id].sort();
  assert.deepEqual(device.disk().books.map(entry => entry.id).sort(), ids);
  assert.deepEqual(a.getState().books.map(entry => entry.id).sort(), ids);
  assert.deepEqual(b.getState().books.map(entry => entry.id).sort(), ids);
});

test('F9: når den anden fane allerede har alt, skrives intet — heller ikke for lyd eller milepæle', () => {
  const device = sharedDevice();
  const a = device.newTab('a');
  const b = device.newTab('b');
  a.commit(upsert(book('Fælles')));
  device.settle();
  assert.deepEqual(device.writes, { a: 1 });
  a.patchLocal({ muted: true, celebrated: [25] });
  device.settle();
  assert.deepEqual(device.writes, { a: 2 }, 'b skriver ikke tilbage for enhedens egne felter');
  assert.equal(b.getState().muted, false);
});

test('F9: lydvalget fra den anden fane overskrives ikke af en tilbageskrivning', () => {
  const device = sharedDevice();
  const fresh = device.newTab('ny');
  const old = device.oldTab();
  fresh.commit({ operationId: nextId(), type: 'profile', createdAt: T, updatedAt: T, reader: 'marie', avatar: '🦊' });
  device.settle();
  old.save({ books: [], prize: '', prizeUpdatedAt: '', celebrated: [], muted: true });
  device.settle();
  assert.equal(device.disk().muted, true);
  assert.equal(device.disk().profiles.marie.avatar, '🦊');
});
