import test from 'node:test';
import assert from 'node:assert/strict';
import { UI_KEY } from '../src/config.js';
import { createPrefs } from '../src/ui/prefs.js';
import { isTyping, parseRoute, routeHash } from '../src/ui/router.js';
import { carriedText } from '../src/ui/welcome.js';

function fakeStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { values, getItem: key => (values.has(key) ? values.get(key) : null), setItem: (key, value) => values.set(key, String(value)) };
}

test('parseRoute: kendte faner, parametre og alt andet ender på forsiden', () => {
  assert.deepEqual(parseRoute(''), { view: 'home', param: '' });
  assert.deepEqual(parseRoute('#home'), { view: 'home', param: '' });
  assert.deepEqual(parseRoute('#shelf/hugo'), { view: 'shelf', param: 'hugo' });
  assert.deepEqual(parseRoute('#/stats'), { view: 'stats', param: '' });
  assert.deepEqual(parseRoute('#admin/'), { view: 'admin', param: '' });
  assert.deepEqual(parseRoute('#shelf/%E0%A4%A'), { view: 'shelf', param: '' });
  for (const junk of ['#ukendt', '#__proto__', '#constructor/x', null, undefined, '#shelf-2']) {
    assert.deepEqual(parseRoute(junk), { view: 'home', param: '' }, String(junk));
  }
});

test('routeHash og parseRoute passer sammen', () => {
  assert.equal(routeHash('home'), '#home');
  assert.equal(routeHash('shelf', 'hugo'), '#shelf/hugo');
  assert.deepEqual(parseRoute(routeHash('shelf', 'æ ø/å')), { view: 'shelf', param: 'æ ø/å' });
});

test('prefs: standardværdier, gem og hent', () => {
  const storage = fakeStorage();
  const prefs = createPrefs(storage);
  assert.equal(prefs.get('journeyMode'), 'auto');
  assert.deepEqual(prefs.get('owed'), {});
  assert.equal(prefs.get('primed'), false);
  prefs.set('reader', 'hugo');
  prefs.set('owed', { 'milestone:50': true });
  const reopened = createPrefs(storage);
  assert.equal(reopened.get('reader'), 'hugo');
  assert.deepEqual(reopened.get('owed'), { 'milestone:50': true });
});

test('prefs: den ældre "seen" bruges ikke længere, men får lov at blive stående på disken', () => {
  const storage = fakeStorage({ [UI_KEY]: JSON.stringify({ seen: ['milestone:25'], welcomed: true }) });
  const prefs = createPrefs(storage);
  prefs.set('reader', 'marie');
  assert.deepEqual(JSON.parse(storage.getItem(UI_KEY)).seen, ['milestone:25']);
});

test('prefs: ulæselige eller forkerte indstillinger giver standardværdier i stedet for fejl', () => {
  for (const raw of ['{ikke json', '[]', '"tekst"', 'null', '{"owed":"nej"}', '{"owed":["milestone:50"]}']) {
    const prefs = createPrefs(fakeStorage({ [UI_KEY]: raw }));
    assert.deepEqual(prefs.get('owed'), {}, raw);
    assert.equal(prefs.get('journeyMode'), 'auto', raw);
  }
  const broken = { getItem() { throw new Error('låst'); }, setItem() { throw new Error('fuldt'); } };
  const prefs = createPrefs(broken);
  assert.doesNotThrow(() => prefs.set('reader', 'marie'));
  assert.equal(prefs.get('reader'), 'marie');
});

test('prefs: subscribe får besked om ændringer og kan melde fra', () => {
  const prefs = createPrefs(fakeStorage());
  const heard = [];
  const stop = prefs.subscribe((key, value) => heard.push([key, value]));
  prefs.set('journeyMode', '2d');
  stop();
  prefs.set('journeyMode', '3d');
  assert.deepEqual(heard, [['journeyMode', '2d']]);
});

test('velkomsten fortæller, hvor meget der er fulgt med over i den nye udgave', () => {
  assert.equal(carriedText({ bookCount: 28, total: 9673 }), 'Alle jeres bøger er fløjet med: 28 bøger og 9.673 sider.');
  assert.equal(carriedText({ bookCount: 1, total: 96 }), 'Alle jeres bøger er fløjet med: 1 bog og 96 sider.');
});

test('velkomsten uden familiens fælles logbog siger ærligt, at tallene er denne enheds', () => {
  assert.equal(carriedText({ bookCount: 20, total: 6986 }, { synced: false }), 'På denne enhed ligger 20 bøger og 6.986 sider. Familiens fælles logbog bliver hentet, så snart der er forbindelse.');
  assert.equal(carriedText({ bookCount: 28, total: 9673 }, { synced: true }), 'Alle jeres bøger er fløjet med: 28 bøger og 9.673 sider.');
});

test('isTyping: et ændret tekstfelt tæller — en dato, appen selv har sat, gør ikke', () => {
  const field = (type, value, defaultValue = '') => ({ type, value, defaultValue });
  assert.equal(isTyping([]), false);
  assert.equal(isTyping([field('text', '')]), false);
  assert.equal(isTyping([field('text', 'Halvfærdig titel')]), true);
  assert.equal(isTyping([field('textarea', 'En kommentar')]), true);
  assert.equal(isTyping([field('number', '42')]), true);
  // "Færdig den" efter en bog tilføjet dagen efter, siden blev åbnet: værdien er i dag, standarden i går.
  assert.equal(isTyping([field('date', '2026-12-10', '2026-12-09')]), false);
  assert.equal(isTyping([field('month', '2026-11')]), false);
  for (const type of ['checkbox', 'radio', 'file', 'range']) assert.equal(isTyping([field(type, 'on', '')]), false, type);
  assert.equal(isTyping([field('date', '2026-12-10', '2026-12-09'), field('text', 'x')]), true);
});
