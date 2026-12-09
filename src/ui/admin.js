// Data: forældrenes side — og siden, der viser dem, at familiens data er i sikkerhed.
// Alle ændringer går gennem ctx.actions; siden læser kun selv fra lageret (afviste ændringer
// og sikkerhedskopien). Hver del opdateres for sig, så et åbent ark eller filvælgeren aldrig nulstilles.
import { visibleBooks, visibleShelf } from '../state.js';
import { loadRejected, versionKey } from '../sync.js';
import { el, plural } from './dom.js';
import { choicePick, cover } from './kit.js';
import { backupCard } from './admin-backup.js';
import { bookMeta, metaLine, rejectedTitle, shelfMeta, syncText, trashedBooks, trashedShelf, whenText } from './admin-text.js';

const JOURNEY_MODES = [{ value: 'auto', label: '✨ Automatisk' }, { value: '3d', label: '🪐 3D' }, { value: '2d', label: '🛤️ Enkel bane' }];

const cardTitle = (icon, text) => el('h2', { class: 'card__title' }, [el('span', { class: 'admin-icon', 'aria-hidden': 'true' }, icon), text]);
const line = (icon, content) => el('li', { class: 'admin-promise' }, [el('span', { class: 'admin-promise__icon', 'aria-hidden': 'true' }, icon), el('span', {}, content)]);

/* ---------- 1. tryghed og synkronisering ---------- */

function safetyCard(ctx) {
  const syncLine = el('b', { class: 'admin-sync' });
  const syncButton = el('button', { type: 'button', class: 'btn', data: { action: 'sync-now' } }, [el('span', { 'aria-hidden': 'true' }, '🔄'), 'Synkronisér nu']);
  const warning = el('div', { class: 'admin-warning', role: 'alert', hidden: true });
  syncButton.addEventListener('click', async () => {
    syncButton.disabled = true;
    const status = await ctx.store.sync();
    paint(ctx.store.status());
    ctx.announce(status.phase === 'online' ? 'Alt er synkroniseret med familiens fælles logbog.' : 'Ingen forbindelse lige nu — alt er gemt på denne enhed.');
  });
  const node = el('article', { class: 'card card--tint admin-card admin-safe' }, [
    cardTitle('🛡️', 'Jeres data er i sikkerhed'),
    el('ul', { class: 'admin-promises' }, [
      line('📱', 'Alt gemmes på denne enhed med det samme'),
      line('☁️', ['… og i familiens fælles logbog, så alle enheder ser det samme. ', syncLine]),
      line('🗑️', 'Slettede bøger ligger i papirkurven og kan gendannes')
    ]),
    el('div', { class: 'admin-buttons' }, syncButton),
    warning
  ]);
  let rejectedSignature = '';

  function paintWarning(count) {
    // Kun ægte ændringer vises — samme regel som tallet i advarslen (skrald i listen tælles ikke).
    const entries = count ? loadRejected().filter(entry => versionKey(entry?.operation)) : [];
    const signature = JSON.stringify(entries.map(entry => [entry?.operation?.operationId, entry?.at]));
    warning.hidden = !count;
    if (signature === rejectedSignature) return;
    rejectedSignature = signature;
    warning.replaceChildren(
      el('p', { class: 'admin-warning__lead' }, `⚠️ ${plural(count, 'ændring', 'ændringer')} kunne ikke gemmes i familiens fælles logbog endnu. De ligger trygt på denne enhed, og appen prøver selv igen senere.`),
      el('ul', { class: 'admin-warning__list' }, [...entries].reverse().map(entry => el('li', {}, [
        el('b', {}, rejectedTitle(entry?.operation)),
        entry?.error ? el('span', {}, ` — ${entry.error}`) : null,
        whenText(entry?.at) ? el('small', {}, ` · ${whenText(entry.at)}`) : null
      ])))
    );
  }

  function paint(status) {
    syncLine.textContent = syncText(status);
    syncLine.dataset.phase = status.phase;
    syncButton.disabled = status.phase === 'syncing';
    paintWarning(status.rejected || 0);
  }

  return { node, paint };
}

/* ---------- 3. visning ---------- */

function displayCard(ctx) {
  const mode = choicePick(JOURNEY_MODES, { value: ctx.prefs.get('journeyMode') || 'auto', label: 'Rumrejsen på forsiden', onChange: value => ctx.prefs.set('journeyMode', value) });
  // Ændres valget et andet sted på enheden, følger knapperne med.
  ctx.prefs.subscribe?.((key, value) => { if (key === 'journeyMode' && mode.value !== value) mode.value = value; });
  const sound = el('button', { type: 'button', class: 'btn admin-sound', data: { action: 'sound' } });
  sound.addEventListener('click', () => {
    const muted = !ctx.state().muted;
    ctx.actions.setMuted(muted);
    if (!muted) ctx.fx.pop();
  });
  const node = el('article', { class: 'card admin-card admin-display' }, [
    cardTitle('🎛️', 'Visning'),
    el('div', { class: 'admin-block' }, [el('h3', { class: 'admin-subtitle' }, 'Rumrejsen på forsiden'), mode.node, el('p', { class: 'card__hint' }, 'Enkel bane sparer strøm på ældre enheder.')]),
    el('div', { class: 'admin-block' }, [el('h3', { class: 'admin-subtitle' }, 'Lyd'), sound])
  ]);
  function paint(state) {
    sound.textContent = state.muted ? '🔇 Lyd er slået fra' : '🔊 Lyd er slået til';
    sound.setAttribute('aria-pressed', String(!state.muted));
  }
  return { node, paint };
}

/* ---------- 4. papirkurv ---------- */

function trashRow(item, meta, label, onRestore) {
  return el('li', { class: `admin-trash__row reader-${item.reader}`, data: { id: item.id } }, [
    cover(item, { size: 'tiny' }),
    el('span', { class: 'admin-trash__text' }, [el('b', { class: 'admin-trash__title' }, item.title), el('span', { class: 'admin-trash__meta' }, meta)]),
    el('button', { type: 'button', class: 'btn btn--small btn--good', 'aria-label': `${label}: ${item.title}`, onClick: onRestore }, label)
  ]);
}

function trashCard(ctx) {
  const heading = cardTitle('🗑️', 'Papirkurv');
  heading.tabIndex = -1;
  const list = el('div', { class: 'admin-trash__lists' });
  const node = el('article', { class: 'card admin-card admin-trash' }, [heading, list, el('p', { class: 'card__hint admin-trash__note' }, 'Slettede bøger bliver liggende her, så de altid kan hentes tilbage.')]);
  let signature = null;

  // Når en række forsvinder, flyttes fokus til nabo-knappen, så tastaturet ikke taber tråden.
  // Et tryk kan ændre familiens tal, så beskeden har altid en "Fortryd", der lægger posten tilbage
  // i papirkurven — som alle andre ændringer i appen.
  function restore(id, run, message, undo) {
    const rows = [...list.querySelectorAll('[data-id]')];
    const index = rows.findIndex(row => row.dataset.id === id);
    const result = run();
    if (!result.ok) return ctx.announce(result.error);
    ctx.fx.pop();
    ctx.announce(message, { action: { label: 'Fortryd', undo: true, run: undo } });
    const left = [...list.querySelectorAll('[data-id]')].filter(row => row.dataset.id !== id);
    const next = left[index] || left[index - 1] || null;
    return (next?.querySelector('button') || heading).focus({ preventScroll: true });
  }

  const regret = (result, message) => ctx.announce(result.ok ? message : result.error);

  function paint(state) {
    const books = trashedBooks(state.books);
    const shelf = trashedShelf(state.shelf);
    const next = JSON.stringify([books.map(book => [book.id, book.updatedAt]), shelf.map(item => [item.id, item.updatedAt])]);
    if (next === signature) return;
    signature = next;
    const parts = [];
    if (books.length) {
      parts.push(el('ul', { class: 'admin-trash__list', 'aria-label': 'Slettede bøger' }, books.map(book => trashRow(book, bookMeta(book), 'Gendan',
        () => restore(book.id, () => ctx.actions.restoreBook(book.id), `“${book.title}” er tilbage i logbogen.`,
          () => regret(ctx.actions.trashBook(book.id), `“${book.title}” ligger i papirkurven igen.`))))));
    }
    if (shelf.length) {
      parts.push(el('h3', { class: 'admin-subtitle' }, 'Fjernet fra boghylderne'));
      parts.push(el('ul', { class: 'admin-trash__list' }, shelf.map(item => trashRow(item, shelfMeta(item), 'Sæt tilbage',
        () => restore(item.id, () => ctx.actions.restoreShelfItem(item.id), `“${item.title}” står på hylden igen.`,
          () => regret(ctx.actions.removeShelfItem(item.id), `“${item.title}” ligger i papirkurven igen.`))))));
    }
    if (!parts.length) parts.push(el('p', { class: 'admin-trash__empty' }, [el('span', { 'aria-hidden': 'true' }, '✨ '), 'Papirkurven er tom.']));
    list.replaceChildren(...parts);
  }
  return { node, paint };
}

/* ---------- siden ---------- */

export function mountAdmin(root, ctx) {
  const safe = safetyCard(ctx);
  const backup = backupCard(ctx);
  const display = displayCard(ctx);
  const trash = trashCard(ctx);
  const meta = el('p', { class: 'admin-meta' });
  root.classList.add('admin-view');
  root.replaceChildren(el('div', { class: 'admin-grid' }, [safe.node, backup.node, display.node, trash.node]), meta);

  function paintMeta(state, status) {
    meta.textContent = metaLine({ books: visibleBooks(state).length, shelf: visibleShelf(state).length, pending: status.pending });
  }

  function render(state) {
    display.paint(state);
    trash.paint(state);
    paintMeta(state, ctx.store.status());
  }

  function status(next) {
    safe.paint(next);
    paintMeta(ctx.state(), next);
  }

  render(ctx.state());
  status(ctx.store.status());

  return {
    update(state) {
      render(state);
    },
    show() {
      backup.refresh();
      render(ctx.state());
      status(ctx.store.status());
    },
    hide() {},
    status
  };
}
