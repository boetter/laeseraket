// Dialoger, som flere visninger deler: detaljer om en læst bog, redigering, sletning med
// fortryd og familiens præmie. Alle ændringer går gennem ctx.actions.
import { GOAL, READERS } from '../config.js';
import { button, dateLabel, el, fmt, plural, today } from './dom.js';
import { cover, field, openSheet, reactionPick, readerPick } from './kit.js';
import { changedFields, dateProblem } from './home-logic.js';

const readerName = id => READERS.find(reader => reader.id === id)?.name || '?';
const avatarsOf = state => Object.fromEntries(Object.entries(state.profiles).map(([id, profile]) => [id, profile.avatar]));

// Fejl fra en handling vises i selve arket, så man kan rette og prøve igen.
export function errorLine() {
  const node = el('p', { class: 'sheet__error', role: 'alert', hidden: true });
  return {
    node,
    show(message) {
      node.textContent = message;
      node.hidden = !message;
    }
  };
}

// Slet = flyt til papirkurven. Beskeden nederst har en Fortryd-knap.
export function trashBook(ctx, book) {
  const result = ctx.actions.trashBook(book.id);
  if (!result.ok) return ctx.announce(result.error);
  return ctx.announce(`“${book.title}” er flyttet til papirkurven.`, {
    action: {
      label: 'Fortryd',
      undo: true,
      run() {
        const restored = ctx.actions.restoreBook(book.id);
        ctx.announce(restored.ok ? `“${book.title}” er tilbage i logbogen.` : restored.error);
      }
    }
  });
}

// "Fortryd" lige efter en bog er sendt afsted (result er svaret fra addBook eller finishFromShelf).
// Kom bogen fra hylden, sættes den tilbage dér med bogmærket, hvor det stod — ellers ville
// den hverken stå på hylden eller i logbogen. En bog, der blev tastet direkte, flyttes til
// papirkurven, hvor den kan hentes igen.
export function undoAdd(ctx, result) {
  if (!result.item) return trashBook(ctx, result.book);
  const reopened = ctx.actions.reopenShelfItem(result.book.id, result.before);
  return ctx.announce(reopened.ok ? `“${reopened.item.title}” står på hylden igen.` : reopened.error);
}

// Bogen slås op på ny, hver gang den åbnes: en liste eller en reol kan være tegnet, før bogen blev
// rettet (her eller på en anden enhed), og en gammel kopi må aldrig blive grundlaget for en rettelse.
const findBook = (ctx, id) => ctx.state().books.find(book => book.id === id && !book.deletedAt) || null;
const GONE = 'Bogen findes ikke længere i logbogen.';

// fallback(): hvor fokus skal hen, hvis det, der åbnede arket, er væk bagefter (se openSheet).
export function openBookDetail(ctx, id, { fallback = null } = {}) {
  const book = findBook(ctx, id);
  if (!book) return ctx.announce(GONE);
  const facts = [plural(book.pages, 'side', 'sider'), readerName(book.reader), dateLabel(book.date, { day: 'numeric', month: 'long', year: 'numeric' })];
  return openSheet({
    title: book.title,
    lead: book.author || 'Ukendt forfatter',
    className: `sheet--book reader-${book.reader}`,
    content: [
      el('div', { class: 'book-detail' }, [
        cover(book),
        el('div', { class: 'book-detail__text' }, [
          el('div', { class: 'book-detail__reaction', role: 'img', 'aria-label': `Reaktion: ${book.emoji}` }, book.emoji),
          el('p', { class: 'book-detail__facts' }, facts.join(' · ')),
          book.comment ? el('p', { class: 'book-detail__comment' }, `“${book.comment}”`) : null
        ])
      ])
    ],
    actions: ({ close }) => [
      button('Slet', () => { close(); trashBook(ctx, findBook(ctx, id) || book); }, 'btn btn--ghost btn--danger'),
      button('Redigér', () => { close(); openBookEditor(ctx, id, { fallback }); }, 'btn'),
      button('Luk', close, 'btn btn--primary safe-close')
    ],
    // "Luk" og ikke "Slet" har fokus: to tryk på Enter må aldrig smide en bog i papirkurven.
    focus: ({ dialog }) => dialog.querySelector('.safe-close'),
    fallback
  });
}

export function openBookEditor(ctx, id, { fallback = null } = {}) {
  const book = findBook(ctx, id);
  if (!book) return ctx.announce(GONE);
  // Det, formularen blev fyldt med: kun felter, der er ændret i forhold til det, sendes (se editBook).
  const initial = { title: book.title, author: book.author, pages: book.pages, date: book.date, comment: book.comment, reader: book.reader, emoji: book.emoji };
  const who = readerPick({ value: book.reader, avatars: avatarsOf(ctx.state()), label: 'Hvem har læst den?' });
  const reaction = reactionPick({ value: book.emoji });
  const error = errorLine();
  const day = today();
  return openSheet({
    title: 'Redigér bog',
    className: 'sheet--form',
    content: [
      el('div', { class: 'form-grid' }, [
        field('Titel', el('input', { name: 'title', maxlength: '160', required: true, value: book.title }), { full: true }),
        field('Forfatter', el('input', { name: 'author', maxlength: '120', value: book.author }), { hint: '(valgfri)' }),
        field('Sidetal', el('input', { name: 'pages', type: 'number', inputmode: 'numeric', min: '1', max: '10000', required: true, value: String(book.pages) })),
        field('Færdig den', el('input', { name: 'date', type: 'date', required: true, value: book.date, max: book.date > day ? book.date : day })),
        el('div', { class: 'full' }, [el('div', { class: 'eyebrow' }, 'Hvem har læst den?'), who.node]),
        el('div', { class: 'full' }, [el('div', { class: 'eyebrow' }, 'Hvad synes du?'), reaction.node]),
        field('Kommentar', el('textarea', { name: 'comment', maxlength: '500', rows: '2' }, book.comment), { hint: '(valgfri)', full: true })
      ]),
      error.node
    ],
    actions: ({ close }) => [button('Fortryd', close, 'btn btn--ghost'), el('button', { type: 'submit', class: 'btn btn--primary' }, 'Gem bog')],
    fallback,
    onSubmit(form, { close }) {
      if (!form.reportValidity()) return;
      const values = Object.fromEntries(new FormData(form));
      const changes = changedFields(initial, { ...values, reader: who.value, emoji: reaction.value });
      // En dato ude i fremtiden afvises kun, når den er valgt her: en gammel bog skal kunne rettes i et andet felt.
      const problem = 'date' in changes ? dateProblem(changes.date, today()) : '';
      if (problem) return error.show(problem);
      const result = ctx.actions.editBook(id, changes);
      if (!result.ok) return error.show(result.error);
      close();
      ctx.announce('Bogen er opdateret.');
    }
  });
}

export function openPrize(ctx) {
  const error = errorLine();
  return openSheet({
    title: 'Familiens præmie',
    lead: `Hvad venter på jer ved ${fmt(GOAL)} sider?`,
    className: 'sheet--form',
    content: [
      field('Præmien', el('input', { name: 'prize', maxlength: '200', placeholder: 'Fx en tur i sommerland', value: ctx.state().prize, autofocus: true }), { full: true }),
      error.node
    ],
    actions: ({ close }) => [button('Fortryd', close, 'btn btn--ghost'), el('button', { type: 'submit', class: 'btn btn--gold' }, 'Gem præmien')],
    onSubmit(form, { close }) {
      const result = ctx.actions.setPrize(form.elements.prize.value);
      if (!result.ok) return error.show(result.error);
      close();
      ctx.announce('Præmien er gemt.');
    }
  });
}
