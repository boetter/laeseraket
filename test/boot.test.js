import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

// src/boot.js er et lille, klassisk script, der viser "Prøv igen", når appen ikke kan starte.
// Det køres her i en falsk side med et falsk ur.

const SOURCE = readFileSync(path.join(import.meta.dirname, '..', 'src', 'boot.js'), 'utf8');
const START_WAIT = 12000;
const ERROR_GRACE = 1500;
const RETRY_WAIT = 6000;

function element(tag) {
  const listeners = {};
  const node = {
    tag,
    attributes: {},
    children: [],
    textContent: '',
    hidden: false,
    disabled: false,
    setAttribute: (name, value) => { node.attributes[name] = String(value); },
    hasAttribute: name => name in node.attributes,
    append: (...items) => node.children.push(...items),
    replaceChildren: (...items) => { node.children = items; },
    addEventListener: (type, listener) => (listeners[type] ||= []).push(listener),
    fire: type => (listeners[type] || []).forEach(listener => listener({ type })),
    get text() {
      return [node.textContent, ...node.children.map(child => child.text)].filter(Boolean).join(' ');
    },
    find: wanted => (node.tag === wanted ? node : node.children.map(child => child.find(wanted)).find(Boolean) || null)
  };
  return node;
}

function setup({ sw = null, withMain = true } = {}) {
  let now = 0;
  let next = 0;
  const timers = new Map();
  const listeners = {};
  const reloads = [];
  const root = element('html');
  const home = element('section');
  const main = withMain ? element('script') : null;
  const document = {
    documentElement: root,
    getElementById: id => (id === 'home' ? home : null),
    createElement: element,
    querySelector: selector => (selector.includes('main.js') ? main : null)
  };
  const window = {
    navigator: { serviceWorker: sw ?? undefined },
    location: { reload: () => reloads.push(now) },
    setTimeout: (callback, ms) => {
      next += 1;
      timers.set(next, { callback, at: now + ms });
      return next;
    },
    addEventListener: (type, listener) => (listeners[type] ||= []).push(listener),
    fire: type => (listeners[type] || []).forEach(listener => listener({ type }))
  };
  vm.runInNewContext(SOURCE, { window, document });
  const flush = async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  };
  return {
    root, home, main, window, reloads,
    message: () => home.children[0] || null,
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].callback();
        await flush();
      }
      now = end;
      await flush();
    },
    flush
  };
}

const started = page => page.root.setAttribute('data-started', '');

test('appen startede: ingen besked, heller ikke efter lang tid', async () => {
  const page = setup();
  started(page);
  await page.advance(START_WAIT * 3);
  assert.equal(page.message(), null);
});

test('appen meldte aldrig, at den startede: beskeden kommer efter 12 sekunder, med "Prøv igen"', async () => {
  const page = setup();
  await page.advance(START_WAIT - 1);
  assert.equal(page.message(), null, 'ikke før tid: en langsom telefon skal have lov at starte');
  await page.advance(1);
  const box = page.message();
  assert.ok(box, 'beskeden står i forsidens felt');
  assert.equal(box.attributes.role, 'alert');
  assert.match(box.text, /Raketten kunne ikke starte\./);
  assert.match(box.text, /Tjek nettet, og prøv igen\. Jeres bøger er ikke væk — de ligger trygt gemt\./);
  assert.equal(box.find('button').textContent, 'Prøv igen');
  assert.equal(page.home.hidden, false);
});

test('hovedmodulet kunne ikke hentes: beskeden kommer med det samme', async () => {
  const page = setup();
  page.main.fire('error');
  assert.ok(page.message());
});

test('et modul kaster under opstarten: beskeden kommer efter et øjeblik — men ikke, hvis appen alligevel kom op', async () => {
  const failed = setup();
  failed.window.fire('error');
  await failed.advance(ERROR_GRACE);
  assert.ok(failed.message());

  const recovered = setup();
  recovered.window.fire('error');
  started(recovered);
  await recovered.advance(START_WAIT);
  assert.equal(recovered.message(), null);

  // En fejl, efter at appen er startet, er ikke en opstartsfejl (dem tager visningerne sig af).
  const later = setup();
  started(later);
  later.window.fire('error');
  await later.advance(START_WAIT);
  assert.equal(later.message(), null);
});

test('beskeden vises kun én gang', async () => {
  const page = setup();
  page.main.fire('error');
  const first = page.message();
  page.window.fire('error');
  await page.advance(START_WAIT);
  assert.equal(page.message(), first);
  assert.equal(page.home.children.length, 1);
});

test('"Prøv igen" uden service worker genindlæser med det samme', async () => {
  const page = setup();
  page.main.fire('error');
  page.message().find('button').fire('click');
  await page.flush();
  assert.equal(page.reloads.length, 1);
});

// En registrering, hvor update() finder (eller ikke finder) en ny udgave.
function fakeRegistration({ found = null, update = 'resolves', waiting = null } = {}) {
  const swListeners = {};
  const registration = {
    waiting,
    installing: null,
    update() {
      if (update === 'hangs') return new Promise(() => {});
      if (update === 'rejects') return Promise.reject(new Error('offline'));
      if (found) registration.installing = found;
      return Promise.resolve(registration);
    }
  };
  const sw = {
    getRegistration: () => Promise.resolve(registration),
    addEventListener: (type, listener) => (swListeners[type] ||= []).push(listener),
    fire: type => (swListeners[type] || []).forEach(listener => listener({ type }))
  };
  return { registration, sw };
}

function fakeWorker() {
  const listeners = {};
  const worker = {
    state: 'installing',
    received: [],
    postMessage: message => worker.received.push(message),
    addEventListener: (type, listener) => (listeners[type] ||= []).push(listener),
    setState(state) {
      worker.state = state;
      (listeners.statechange || []).forEach(listener => listener());
    }
  };
  return worker;
}

test('"Prøv igen" henter en rettet udgave: den installeres, tager over, og så genindlæses siden', async () => {
  const fixed = fakeWorker();
  const { registration, sw } = fakeRegistration({ found: fixed });
  const page = setup({ sw });
  page.main.fire('error');
  const button = page.message().find('button');
  button.fire('click');
  await page.flush();
  assert.equal(button.disabled, true, 'et tryk ad gangen');
  assert.equal(page.reloads.length, 0, 'den rettede udgave er ved at blive installeret');
  registration.installing = null;
  registration.waiting = fixed;
  fixed.setState('installed');
  await page.flush();
  assert.equal(JSON.stringify(fixed.received), JSON.stringify([{ type: 'take-over' }]));
  assert.equal(page.reloads.length, 0, 'først når den har taget over');
  sw.fire('controllerchange');
  assert.equal(page.reloads.length, 1);
  await page.advance(RETRY_WAIT);
  assert.equal(page.reloads.length, 1, 'kun én genindlæsning');
});

test('"Prøv igen" med en udgave, der allerede venter: den tager over med det samme', async () => {
  const waiting = fakeWorker();
  const { sw } = fakeRegistration({ waiting });
  const page = setup({ sw });
  page.main.fire('error');
  page.message().find('button').fire('click');
  await page.flush();
  assert.equal(JSON.stringify(waiting.received), JSON.stringify([{ type: 'take-over' }]));
  sw.fire('controllerchange');
  assert.equal(page.reloads.length, 1);
});

test('"Prøv igen" uden ny udgave genindlæser bare', async () => {
  const { sw } = fakeRegistration();
  const page = setup({ sw });
  page.main.fire('error');
  page.message().find('button').fire('click');
  await page.flush();
  assert.equal(page.reloads.length, 1);
});

for (const update of ['hangs', 'rejects']) {
  test(`"Prøv igen" genindlæser inden for få sekunder, også når spørgsmålet om en ny udgave ${update === 'hangs' ? 'hænger' : 'fejler (offline)'}`, async () => {
    const { sw } = fakeRegistration({ update });
    const page = setup({ sw });
    page.main.fire('error');
    page.message().find('button').fire('click');
    await page.advance(RETRY_WAIT);
    assert.equal(page.reloads.length, 1);
  });
}

test('"Prøv igen", mens installationen hænger: siden genindlæses alligevel efter få sekunder', async () => {
  const { sw } = fakeRegistration({ found: fakeWorker() });
  const page = setup({ sw });
  page.main.fire('error');
  page.message().find('button').fire('click');
  await page.advance(RETRY_WAIT - 1);
  assert.equal(page.reloads.length, 0);
  await page.advance(1);
  assert.equal(page.reloads.length, 1);
});
