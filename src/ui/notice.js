import { button, el, plural } from './dom.js';

// Den lille besked nederst på skærmen ("Bogen er tilføjet") — med en valgfri knap,
// fx "Fortryd". node er et tomt element med role="status", så skærmlæsere læser den op.
//
// Høflige beskeder (polite: true, fx nyt fra familien) skubber aldrig en besked med en knap væk:
// barnet skal kunne nå sit "Fortryd". De venter i kø og vises bagefter, én ad gangen.
export const POLITE_MAX = 3;
// Med en knap bliver beskeden stående længere, så man kan nå den.
export const ACTION_MS = 9000;
// Så længe bliver beskeden, når fingeren, musen eller fokus har forladt den igen.
export const LINGER_MS = 4000;
// Ctrl/Cmd+Z virker ikke i felter, hvor man skriver: dér fortryder browseren selv det skrevne.
const NOT_TEXT = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image']);

export const isTextField = target => Boolean(target?.isContentEditable)
  || ['TEXTAREA', 'SELECT'].includes(target?.tagName)
  || (target?.tagName === 'INPUT' && !NOT_TEXT.has(String(target.type || 'text').toLowerCase()));

// Er tastetrykket Ctrl+Z (Cmd+Z på Mac) — og ikke Shift+Ctrl+Z, som gør om?
export const isUndoKey = event => String(event?.key).toLowerCase() === 'z' && Boolean(event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey;

// home(): et sted at sætte fokus, når beskeden forsvinder, mens fokus står i den (fx visningens
// overskrift) — ellers ryger fokus til toppen af siden.
export function createNotice(node, { home = () => null, doc = globalThis.document, timers = globalThis } = {}) {
  let timer = 0;
  let live = null;      // { message, action, duration } — den besked, der står nu
  const waiting = [];   // høflige beskeder, der venter på, at en knap er væk
  let pointer = false;
  let focused = false;

  function stopTimer() {
    timers.clearTimeout(timer);
    timer = 0;
  }

  function startTimer(ms) {
    stopTimer();
    // Mens nogen peger på beskeden eller står i den med fokus, bliver den.
    if (live && !pointer && !focused) timer = timers.setTimeout(expire, ms);
  }

  function clear() {
    stopTimer();
    const hadFocus = Boolean(doc?.activeElement && node.contains?.(doc.activeElement));
    live = null;
    focused = false;
    node.replaceChildren();
    if (hadFocus) home()?.focus?.({ preventScroll: true });
  }

  function expire() {
    clear();
    showNext();
  }

  function showNext() {
    if (!live && waiting.length) show(waiting.shift());
  }

  function press(entry) {
    clear();
    entry.action.run();
    showNext();
  }

  function show(entry) {
    clear();
    live = entry;
    const parts = [el('span', {}, entry.message)];
    if (entry.action) {
      const pressButton = button(entry.action.label, () => press(entry), 'btn btn--small btn--gold');
      if (entry.action.undo) pressButton.setAttribute('aria-keyshortcuts', 'Control+Z Meta+Z');
      parts.push(pressButton);
    }
    node.replaceChildren(...parts);
    startTimer(entry.action ? Math.max(entry.duration, ACTION_MS) : entry.duration);
  }

  function leave() {
    if (!pointer) return;
    pointer = false;
    startTimer(LINGER_MS);
  }
  node.addEventListener('pointerenter', () => { pointer = true; stopTimer(); });
  node.addEventListener('pointerleave', leave);
  // Safari melder ikke pointerleave, når det, musen stod på (knappen, der lige blev trykket), er
  // fjernet imens. Så ville beskeden blive stående for evigt — og nyt fra familien aldrig komme frem.
  // Den næste bevægelse uden for beskeden tæller derfor også som "musen er væk".
  doc?.addEventListener?.('pointermove', event => {
    if (pointer && !node.contains?.(event.target)) leave();
  }, { passive: true });
  node.addEventListener('focusin', () => { focused = true; stopTimer(); });
  node.addEventListener('focusout', event => {
    if (event.relatedTarget && node.contains?.(event.relatedTarget)) return;
    focused = false;
    startTimer(LINGER_MS);
  });

  doc?.addEventListener?.('keydown', event => {
    if (!isUndoKey(event) || !live?.action?.undo) return;
    if (isTextField(event.target) || isTextField(doc.activeElement) || doc.querySelector('dialog[open]')) return;
    event.preventDefault();
    press(live);
  });

  // action = { label, run, undo }: undo: true gør knappen til et "Fortryd", som også Ctrl/Cmd+Z udløser.
  // Svaret er en funktion, der trækker beskeden tilbage igen (fjerner den fra køen eller fra skærmen).
  return function announce(message, { action = null, duration = 5000, polite = false } = {}) {
    if (!message) {
      clear();
      showNext();
      return () => {};
    }
    const entry = { message, action, duration };
    if (polite && (live?.action || waiting.length)) {
      waiting.push(entry);
      waiting.splice(0, Math.max(0, waiting.length - POLITE_MAX));
    } else {
      show(entry);
    }
    return () => {
      const index = waiting.indexOf(entry);
      if (index >= 0) waiting.splice(index, 1);
      if (live === entry) expire();
    };
  };
}

// Statuslinjen øverst: hvor langt synkroniseringen med familiens fælles logbog er.
// Kan enheden ikke gemme det, den hentede (fuldt lager), vises bøgerne alligevel — og det står her.
export function syncText({ phase, pending = 0, lastSync = null, storageFull = false }) {
  const changes = plural(pending, 'ændring', 'ændringer');
  if (phase === 'syncing') return `Synkroniserer…${pending ? ` ${changes} afventer` : ''}`;
  if (phase === 'offline') return `Offline · ${pending ? `${changes} afventer synkronisering · ` : ''}alt er gemt på denne enhed`;
  if (phase === 'online' && storageFull) return 'Enhedens lager er fuldt — nye bøger vises, men kan ikke gemmes på denne enhed';
  if (phase === 'online' && lastSync) return `Familiens fælles logbog er synkroniseret kl. ${lastSync.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' })}`;
  return 'Starter…';
}
