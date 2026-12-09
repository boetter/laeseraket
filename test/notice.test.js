// Beskeden nederst: et "Fortryd" må aldrig blive skubbet væk af nyt fra familien, den bliver,
// mens man peger på den eller står i den, og Ctrl/Cmd+Z fortryder, mens den står der.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTION_MS, createNotice, isTextField, isUndoKey, LINGER_MS, POLITE_MAX, syncText } from '../src/ui/notice.js';

// En lille falsk DOM: lige nok til el(), button() og beskeden.
class FakeNode {
  constructor(tag, doc) {
    this.tagName = tag.toUpperCase();
    this.doc = doc;
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.dataset = {};
    this.parent = null;
    this.className = '';
    this.text = null;
  }

  setAttribute(key, value) { this.attributes[key] = String(value); }
  getAttribute(key) { return this.attributes[key] ?? null; }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  dispatch(type, event = {}) { for (const listener of this.listeners[type] || []) listener({ type, target: this, preventDefault() {}, ...event }); }
  append(...nodes) {
    for (const node of nodes) {
      const child = typeof node === 'string' ? Object.assign(new FakeNode('#text', this.doc), { text: node }) : node;
      child.parent = this;
      this.children.push(child);
    }
  }

  replaceChildren(...nodes) {
    for (const child of this.children) child.parent = null;
    this.children = [];
    this.append(...nodes);
  }

  contains(node) {
    for (let at = node; at; at = at.parent) if (at === this) return true;
    return false;
  }

  get textContent() { return this.text ?? this.children.map(child => child.textContent).join(''); }
  get button() { return this.children.find(child => child.tagName === 'BUTTON') || null; }
  focus() { this.doc.activeElement = this; }
}

function setup() {
  const doc = {
    activeElement: null,
    sheetOpen: false,
    listeners: {},
    createElement(tag) { return new FakeNode(tag, doc); },
    addEventListener(type, listener) { (doc.listeners[type] ||= []).push(listener); },
    querySelector: selector => (selector === 'dialog[open]' && doc.sheetOpen ? {} : null),
    // En mus, der bevæger sig et sted på siden (target: det, den står over).
    move(target) {
      for (const listener of doc.listeners.pointermove || []) listener({ type: 'pointermove', target });
    },
    key(event) {
      let prevented = false;
      for (const listener of doc.listeners.keydown || []) listener({ target: doc.activeElement, preventDefault() { prevented = true; }, ...event });
      return prevented;
    }
  };
  globalThis.document = doc;
  doc.body = new FakeNode('body', doc);
  doc.activeElement = doc.body;
  let now = 0;
  let id = 0;
  const pending = new Map();
  const timers = {
    setTimeout(run, ms) { pending.set(++id, { at: now + ms, run }); return id; },
    clearTimeout(handle) { pending.delete(handle); },
    tick(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...pending.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        pending.delete(due[0]);
        now = due[1].at;
        due[1].run();
      }
      now = end;
    }
  };
  const node = new FakeNode('div', doc);
  doc.body.append(node);
  const heading = new FakeNode('h2', doc);
  doc.body.append(heading);
  const announce = createNotice(node, { home: () => heading, doc, timers });
  return { doc, node, heading, timers, announce };
}

const undoAction = calls => ({ label: 'Fortryd', run: () => calls.push('fortryd'), undo: true });

test('en besked uden knap står i 5 s; med en knap mindst 9 s', () => {
  const { node, timers, announce } = setup();
  announce('Præmien er gemt.');
  timers.tick(4999);
  assert.equal(node.textContent, 'Præmien er gemt.');
  timers.tick(1);
  assert.equal(node.textContent, '');
  announce('“Gummi-Tarzan” er tilføjet.', { action: undoAction([]) });
  timers.tick(ACTION_MS - 1);
  assert.equal(node.textContent, '“Gummi-Tarzan” er tilføjet.Fortryd');
  timers.tick(1);
  assert.equal(node.textContent, '');
});

test('nyt fra familien (polite) skubber aldrig et "Fortryd" væk — det kommer bagefter', () => {
  const { node, timers, announce } = setup();
  announce('“Min egen bog” er tilføjet.', { action: undoAction([]) });
  timers.tick(1000);
  announce('🚀 Marie har læst “Bog fra iPad” · +50 sider', { polite: true });
  assert.equal(node.textContent, '“Min egen bog” er tilføjet.Fortryd');
  timers.tick(ACTION_MS - 1000);
  assert.equal(node.textContent, '🚀 Marie har læst “Bog fra iPad” · +50 sider');
  timers.tick(5000);
  assert.equal(node.textContent, '');
});

test('flere høflige beskeder vises én ad gangen, nyeste sidst; de ældste ryger, når køen er fuld', () => {
  const { node, timers, announce } = setup();
  announce('Tilføjet.', { action: undoAction([]) });
  const lines = ['nyt 1', 'nyt 2', 'nyt 3', 'nyt 4', 'nyt 5'];
  for (const line of lines) announce(line, { polite: true });
  const shown = [];
  timers.tick(ACTION_MS);
  for (let index = 0; index < lines.length; index++) {
    if (node.textContent) shown.push(node.textContent);
    timers.tick(5000);
  }
  assert.deepEqual(shown, lines.slice(-POLITE_MAX));
  assert.equal(node.textContent, '');
});

test('en høflig besked tager pladsen fra en besked uden knap med det samme', () => {
  const { node, announce } = setup();
  announce('Alt er synkroniseret.');
  announce('🚀 Hugo har læst “Dune” · +287 sider', { polite: true });
  assert.equal(node.textContent, '🚀 Hugo har læst “Dune” · +287 sider');
});

test('almindelige beskeder skifter stadig straks — også over en knap', () => {
  const { node, announce } = setup();
  announce('“Dune” er tilføjet.', { action: undoAction([]) });
  announce('“Dune” er flyttet til papirkurven.');
  assert.equal(node.textContent, '“Dune” er flyttet til papirkurven.');
});

test('beskeden bliver, mens fingeren eller musen er over den, og får et par sekunder bagefter', () => {
  const { node, timers, announce } = setup();
  announce('Tilføjet.', { action: undoAction([]) });
  timers.tick(8000);
  node.dispatch('pointerenter');
  timers.tick(60_000);
  assert.equal(node.textContent, 'Tilføjet.Fortryd');
  node.dispatch('pointerleave');
  timers.tick(LINGER_MS - 1);
  assert.equal(node.textContent, 'Tilføjet.Fortryd');
  timers.tick(1);
  assert.equal(node.textContent, '');
});

test('et "Fortryd" trykket med musen: den nye besked bliver ikke hængende, selv om pointerleave aldrig kommer (Safari)', () => {
  const { doc, node, heading, timers, announce } = setup();
  const calls = [];
  announce('“Bogen” er tilføjet.', { action: { label: 'Fortryd', undo: true, run: () => { calls.push('fortryd'); announce('“Bogen” er flyttet til papirkurven.', { action: undoAction(calls) }); } } });
  // Musen går ind over beskeden og trykker. Knappen fjernes, og Safari sender derefter intet pointerleave.
  node.dispatch('pointerenter');
  node.button.dispatch('click');
  assert.deepEqual(calls, ['fortryd']);
  announce('Jacob har læst “Lille bog” · 5 sider', { polite: true });
  // Så længe musen ikke har rørt sig, hviler den måske stadig på beskeden: den bliver.
  timers.tick(60_000);
  assert.equal(node.textContent, '“Bogen” er flyttet til papirkurven.Fortryd');
  // En bevægelse inde i beskeden ændrer intet …
  doc.move(node.button);
  timers.tick(60_000);
  assert.equal(node.textContent, '“Bogen” er flyttet til papirkurven.Fortryd');
  // … men den første bevægelse uden for den tæller som "musen er væk": et par sekunder, så kommer nyheden.
  doc.move(heading);
  timers.tick(LINGER_MS - 1);
  assert.equal(node.textContent, '“Bogen” er flyttet til papirkurven.Fortryd');
  timers.tick(1);
  assert.equal(node.textContent, 'Jacob har læst “Lille bog” · 5 sider');
  // Bevægelser, når musen ikke er over beskeden, forlænger ingenting.
  doc.move(heading);
  timers.tick(5000);
  assert.equal(node.textContent, '');
});

test('beskeden bliver, mens fokus står i den; forsvinder den alligevel, får overskriften fokus', () => {
  const { doc, node, heading, timers, announce } = setup();
  const calls = [];
  announce('Tilføjet.', { action: undoAction(calls) });
  node.button.focus();
  node.dispatch('focusin');
  timers.tick(60_000);
  assert.equal(node.textContent, 'Tilføjet.Fortryd');
  // Fokus flytter videre inde i beskeden: den bliver stadig.
  node.dispatch('focusout', { relatedTarget: node.button });
  timers.tick(60_000);
  assert.equal(node.textContent, 'Tilføjet.Fortryd');
  // Et tryk på knappen fjerner beskeden: fokus må ikke falde ned på <body>.
  node.button.dispatch('click');
  assert.deepEqual(calls, ['fortryd']);
  assert.equal(node.textContent, '');
  assert.equal(doc.activeElement, heading);
});

test('fokus, der forlader beskeden, giver den et par sekunder igen', () => {
  const { doc, node, timers, announce } = setup();
  announce('Tilføjet.', { action: undoAction([]) });
  node.button.focus();
  node.dispatch('focusin');
  timers.tick(30_000);
  doc.activeElement = doc.body;
  node.dispatch('focusout', { relatedTarget: null });
  timers.tick(LINGER_MS);
  assert.equal(node.textContent, '');
});

test('Ctrl/Cmd+Z udløser "Fortryd", mens beskeden står der — og kun ét "Fortryd"', () => {
  const { doc, node, announce } = setup();
  const calls = [];
  announce('Tilføjet.', { action: undoAction(calls) });
  assert.equal(node.button.getAttribute('aria-keyshortcuts'), 'Control+Z Meta+Z');
  assert.equal(doc.key({ key: 'z', ctrlKey: true }), true);
  assert.deepEqual(calls, ['fortryd']);
  assert.equal(node.textContent, '');
  doc.key({ key: 'Z', metaKey: true });
  assert.deepEqual(calls, ['fortryd'], 'beskeden er væk: intet at fortryde');
});

test('Ctrl+Z gør ingenting i et tekstfelt, i et åbent ark eller for en knap, der ikke er et "Fortryd"', () => {
  const { doc, node, announce } = setup();
  const calls = [];
  announce('Tilføjet.', { action: undoAction(calls) });
  const input = Object.assign(doc.createElement('input'), { type: 'text' });
  doc.activeElement = input;
  assert.equal(doc.key({ key: 'z', ctrlKey: true }), false);
  doc.activeElement = doc.body;
  doc.sheetOpen = true;
  assert.equal(doc.key({ key: 'z', ctrlKey: true }), false);
  doc.sheetOpen = false;
  assert.equal(doc.key({ key: 'z', ctrlKey: true, shiftKey: true }), false, 'Shift+Ctrl+Z er "gør om"');
  assert.deepEqual(calls, []);
  announce('Står på hylden.', { action: { label: 'Se hylden', run: () => calls.push('hylde') } });
  assert.equal(node.button.getAttribute('aria-keyshortcuts'), null);
  assert.equal(doc.key({ key: 'z', ctrlKey: true }), false);
  assert.deepEqual(calls, []);
});

test('en besked kan trækkes tilbage — fra køen eller fra skærmen', () => {
  const { node, timers, announce } = setup();
  announce('Tilføjet.', { action: undoAction([]) });
  const first = announce('nyt 1', { polite: true });
  announce('nyt 2', { polite: true });
  first();
  timers.tick(ACTION_MS);
  assert.equal(node.textContent, 'nyt 2');
  const live = announce('nyt 3', { polite: true });
  timers.tick(1000);
  assert.equal(node.textContent, 'nyt 3');
  live();
  assert.equal(node.textContent, '');
});

test('tekstfelter og fortryd-tasten genkendes', () => {
  assert.equal(isTextField({ tagName: 'INPUT', type: 'text' }), true);
  assert.equal(isTextField({ tagName: 'INPUT', type: 'number' }), true);
  assert.equal(isTextField({ tagName: 'INPUT', type: 'checkbox' }), false);
  assert.equal(isTextField({ tagName: 'TEXTAREA' }), true);
  assert.equal(isTextField({ tagName: 'BUTTON' }), false);
  assert.equal(isTextField({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(isTextField(null), false);
  assert.equal(isUndoKey({ key: 'z', ctrlKey: true }), true);
  assert.equal(isUndoKey({ key: 'z', metaKey: true }), true);
  assert.equal(isUndoKey({ key: 'z' }), false);
  assert.equal(isUndoKey({ key: 'z', ctrlKey: true, altKey: true }), false);
});

test('statuslinjen: synkroniserer, offline, synkroniseret — og fuldt lager siges med almindelige ord', () => {
  const lastSync = new Date(2026, 11, 9, 21, 16);
  assert.equal(syncText({ phase: 'syncing', pending: 0 }), 'Synkroniserer…');
  assert.equal(syncText({ phase: 'syncing', pending: 1 }), 'Synkroniserer… 1 ændring afventer');
  assert.equal(syncText({ phase: 'offline', pending: 0 }), 'Offline · alt er gemt på denne enhed');
  assert.equal(syncText({ phase: 'offline', pending: 2 }), 'Offline · 2 ændringer afventer synkronisering · alt er gemt på denne enhed');
  assert.match(syncText({ phase: 'online', pending: 0, lastSync }), /^Familiens fælles logbog er synkroniseret kl\. 21[.:]16$/);
  assert.equal(syncText({ phase: 'online', pending: 0, lastSync, storageFull: true }), 'Enhedens lager er fuldt — nye bøger vises, men kan ikke gemmes på denne enhed');
  assert.equal(syncText({ phase: 'offline', pending: 0, storageFull: true }), 'Offline · alt er gemt på denne enhed', 'offline vinder: så hentes intet nyt');
  assert.equal(syncText({ phase: 'online', pending: 0, lastSync: null }), 'Starter…');
});
