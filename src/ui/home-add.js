// "Ny bog læst?" — kortet, der sender raketten afsted.
// Formularen bygges én gang og aldrig igen: en synkronisering midt i et ord må ikke tage
// bogstaver eller fokus fra barnet. Kun figurerne i læser-pillerne og hylde-forslagene
// tegnes om, og forslagene kun når ingen rører ved dem.
import { EMOJIS } from '../config.js';
import { readerStats } from '../derive.js';
import { el, today } from './dom.js';
import { cover, field, reactionPick, readerPick } from './kit.js';
import { trashBook } from './sheets.js';
import { canSubmit, chipFill, matchShelfTitle, readerName, shelfSuggestions } from './home-logic.js';

const avatarsOf = state => Object.fromEntries(Object.entries(state.profiles || {}).map(([id, profile]) => [id, profile?.avatar || '']));

// Figuren i en læser-pille skiftes uden at røre selve knappen (den kan have fokus).
function paintAvatars(pickNode, avatars) {
  for (const pill of pickNode.children) {
    const emoji = avatars[pill.dataset.value] || '';
    const first = pill.firstElementChild;
    const shown = first?.tagName === 'SPAN' ? first.textContent : '';
    if (shown === emoji) continue;
    const next = emoji ? el('span', { 'aria-hidden': 'true' }, emoji) : el('i');
    if (first) first.replaceWith(next);
    else pill.prepend(next);
  }
}

// afterAdd(): forsiden ruller op til raketten, så barnet ser den lette.
export function createAddCard(ctx, { afterAdd }) {
  let linkedId = '';
  let pagesFromChip = false;
  let suggestions = [];
  let suggestionSignature = '';
  let dirty = false;

  const who = readerPick({ avatars: avatarsOf(ctx.state()), label: 'Hvem har læst den?', onChange: changeReader });
  const reaction = reactionPick({ value: EMOJIS[0] });
  const inputs = {
    title: el('input', { name: 'title', maxlength: '160', required: true, autocomplete: 'off', placeholder: 'Fx Mumitroldene og den store oversvømmelse' }),
    author: el('input', { name: 'author', maxlength: '120', autocomplete: 'off' }),
    pages: el('input', { name: 'pages', type: 'number', inputmode: 'numeric', min: '1', max: '10000', required: true, placeholder: '180' }),
    date: el('input', { name: 'date', type: 'date', required: true, value: today() }),
    comment: el('input', { name: 'comment', maxlength: '500', autocomplete: 'off', placeholder: 'Den bedste bog i år!' })
  };
  const submit = el('button', { type: 'submit', class: 'btn btn--primary btn--big btn--block add__submit', disabled: true }, 'Send siderne afsted 🚀');
  const later = el('button', { type: 'button', class: 'linklike home-add__later' }, 'Læg bogen på din boghylde');
  const shelfBox = el('div', { class: 'add__shelf', hidden: true });
  const form = el('form', { id: 'add-form', novalidate: true }, [
    el('div', { class: 'form-grid' }, [
      field('Titel', inputs.title, { full: true }),
      field('Forfatter', inputs.author, { hint: '(valgfri)' }),
      field('Sidetal', inputs.pages),
      field('Færdig den', inputs.date),
      el('div', { class: 'full' }, [el('div', { class: 'eyebrow' }, 'Hvad synes du?'), reaction.node]),
      field('Kommentar', inputs.comment, { hint: '(valgfri)', full: true })
    ]),
    submit,
    el('p', { class: 'add__later' }, ['Ikke færdig endnu? ', later])
  ]);
  const node = el('article', { class: 'card add' }, [
    el('h2', { class: 'card__title' }, 'Ny bog læst?'),
    el('p', { class: 'card__hint' }, 'Siderne skubber raketten mod præmien.'),
    el('div', { class: 'eyebrow add__who' }, 'Hvem har læst den?'),
    who.node,
    shelfBox,
    form
  ]);

  const values = () => ({
    reader: who.value,
    title: inputs.title.value,
    author: inputs.author.value,
    pages: inputs.pages.value,
    date: inputs.date.value,
    comment: inputs.comment.value,
    emoji: reaction.value
  });
  const paintSubmit = () => { submit.disabled = !canSubmit(values()); };

  /* ---------- forslag fra hylden ---------- */

  function paintPressed() {
    for (const chip of shelfBox.querySelectorAll('.shelf-chip')) chip.setAttribute('aria-pressed', String(chip.dataset.id === linkedId));
  }

  function link(id) {
    linkedId = id;
    paintPressed();
  }

  function tapChip(item) {
    if (linkedId === item.id) return link('');
    const fill = chipFill(item, { pages: inputs.pages.value }, pagesFromChip);
    inputs.title.value = fill.title;
    inputs.author.value = fill.author;
    if ('pages' in fill) {
      inputs.pages.value = fill.pages;
      pagesFromChip = true;
    }
    link(item.id);
    ctx.fx.pop();
    paintSubmit();
  }

  function renderSuggestions(state) {
    const reader = who.value;
    suggestions = reader ? shelfSuggestions(readerStats(state, reader)) : [];
    const signature = JSON.stringify([reader, suggestions.map(item => [item.id, item.title, item.author, item.pages])]);
    if (signature === suggestionSignature) return;
    // Barnet trykker eller har fokus i forslagene lige nu: tegn dem, når det har sluppet.
    if (shelfBox.contains(document.activeElement)) {
      dirty = true;
      return;
    }
    suggestionSignature = signature;
    dirty = false;
    // En hyldebog, der er læst færdig eller fjernet (fx på en anden enhed), kan ikke længere kobles på.
    if (linkedId && !suggestions.some(item => item.id === linkedId)) linkedId = '';
    shelfBox.hidden = !suggestions.length;
    shelfBox.className = `add__shelf${reader ? ` reader-${reader}` : ''}`;
    shelfBox.replaceChildren(
      el('span', { class: 'add__shelf-label' }, 'Er det en af dem fra din hylde?'),
      ...suggestions.map(item => el('button', {
        type: 'button', class: 'shelf-chip', data: { id: item.id }, 'aria-pressed': String(item.id === linkedId), onClick: () => tapChip(item)
      }, [cover(item, { size: 'tiny' }), el('span', {}, item.title)]))
    );
  }
  shelfBox.addEventListener('focusout', () => {
    // Fokus kan flytte til en anden chip i samme boks: vent et øjeblik og se efter.
    setTimeout(() => { if (dirty && !shelfBox.contains(document.activeElement)) renderSuggestions(ctx.state()); }, 0);
  });

  function changeReader() {
    linkedId = '';
    renderSuggestions(ctx.state());
    ctx.fx.pop();
    paintSubmit();
  }

  inputs.title.addEventListener('input', () => {
    const match = matchShelfTitle(suggestions, inputs.title.value);
    if (match) {
      if (!inputs.author.value.trim() && match.author) inputs.author.value = match.author;
      if (!inputs.pages.value.trim() && match.pages > 0) {
        inputs.pages.value = String(match.pages);
        pagesFromChip = true;
      }
      link(match.id);
    } else if (linkedId) {
      link('');
    }
  });
  inputs.pages.addEventListener('input', () => { pagesFromChip = false; });
  form.addEventListener('input', paintSubmit);

  /* ---------- send og læg på hylden ---------- */

  function reset() {
    form.reset();
    inputs.date.value = today();
    reaction.value = EMOJIS[0];
    linkedId = '';
    pagesFromChip = false;
    paintPressed();
    paintSubmit();
    if (document.activeElement instanceof HTMLElement && node.contains(document.activeElement)) document.activeElement.blur();
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const fields = values();
    if (!canSubmit(fields)) return;
    const result = ctx.actions.addBook(fields, { shelfItemId: linkedId || '' });
    if (!result.ok) return ctx.announce(result.error);
    const book = result.book;
    reset();
    afterAdd();
    ctx.announce(`“${book.title}” er tilføjet.`, { action: { label: 'Fortryd', run: () => trashBook(ctx, book) } });
  });

  later.addEventListener('click', () => {
    const fields = values();
    if (!fields.reader || !fields.title.trim()) {
      (fields.reader ? inputs.title : who.node.querySelector('button')).focus();
      return ctx.announce('Vælg hvem der læser, og skriv bogens titel først.');
    }
    const name = readerName(fields.reader);
    const showShelf = { label: 'Se hylden', run: () => ctx.navigate('shelf', fields.reader) };
    // Bogen står der allerede: en kopi ville kun forvirre.
    if (linkedId) return ctx.announce(`“${fields.title.trim()}” står allerede på ${name}s boghylde.`, { action: showShelf });
    const result = ctx.actions.addShelfItem({ reader: fields.reader, status: 'reading', title: fields.title, author: fields.author, pages: Number(fields.pages) || 0 });
    if (!result.ok) return ctx.announce(result.error);
    reset();
    ctx.fx.pling();
    ctx.announce(`“${result.item.title}” står nu på ${name}s boghylde.`, { action: showShelf });
  });

  return {
    node,
    update(state) {
      paintAvatars(who.node, avatarsOf(state));
      renderSuggestions(state);
    },
    // "＋ Ny bog læst": rul kortet frem og læg fingeren på første læser.
    focus(smooth) {
      node.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
      who.node.querySelector('button')?.focus({ preventScroll: true });
    }
  };
}
