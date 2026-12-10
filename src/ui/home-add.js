// "Ny bog læst?" — kortet, der sender raketten afsted.
// Formularen bygges én gang og aldrig igen: en synkronisering midt i et ord må ikke tage
// bogstaver eller fokus fra barnet. Kun figurerne i læser-pillerne og hylde-forslagene
// tegnes om, og forslagene kun når ingen rører ved dem.
import { EMOJIS } from '../config.js';
import { readerStats } from '../derive.js';
import { el, today } from './dom.js';
import { cover, field, reactionPick, readerPick } from './kit.js';
import { undoAdd } from './sheets.js';
import { addedText, chipFill, followToday, hasSameTitle, keepsLink, matchShelfTitle, missingField, readerName, shelfCandidates, shelfSuggestions } from './home-logic.js';

const avatarsOf = state => Object.fromEntries(Object.entries(state.profiles || {}).map(([id, profile]) => [id, profile?.avatar || '']));

// Hvor langt siden skal rulle, for at boksen ({ top, bottom }) står inden for det stykke af skærmen,
// barnet kan se (view), med luft til ringen om feltet: 0, når den allerede gør — så hopper siden
// ikke for ingenting. Er boksen højere end stykket, vises toppen.
export function revealShift(box, view, margin = 20) {
  const top = view.top + margin;
  const bottom = view.bottom - margin;
  if (box.top >= top && box.bottom <= bottom) return 0;
  if (box.top < top || box.bottom - box.top > bottom - top) return box.top - top;
  return box.bottom - bottom;
}

// Det stykke af siden, der kan ses lige nu: uden skærmtastaturet og uden bundbjælken med fanerne,
// der ligger fast over siden på telefoner.
function visibleArea() {
  const viewport = window.visualViewport;
  const top = viewport ? viewport.offsetTop : 0;
  let bottom = top + (viewport ? viewport.height : innerHeight);
  const bar = document.querySelector('.tabs');
  if (bar && getComputedStyle(bar).position === 'fixed') bottom = Math.min(bottom, bar.getBoundingClientRect().top);
  return { top, bottom };
}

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
  let candidates = [];   // alle læserens hyldebøger — en titel kobles også til dem, der ikke vises
  let suggestionSignature = '';
  let dirty = false;

  const who = readerPick({ avatars: avatarsOf(ctx.state()), label: 'Hvem har læst den?', onChange: changeReader });
  const reaction = reactionPick({ value: EMOJIS[0] });
  const inputs = {
    title: el('input', { name: 'title', maxlength: '160', required: true, autocomplete: 'off', placeholder: 'Fx Mumitroldene og den store oversvømmelse' }),
    author: el('input', { name: 'author', maxlength: '120', autocomplete: 'off' }),
    pages: el('input', { name: 'pages', type: 'number', inputmode: 'numeric', min: '1', max: '10000', required: true, placeholder: '180' }),
    date: el('input', { name: 'date', type: 'date', required: true, value: today(), max: today() }),
    comment: el('input', { name: 'comment', maxlength: '500', autocomplete: 'off', placeholder: 'Den bedste bog i år!' })
  };
  // Knappen slås aldrig fra: et barn, der trykker, skal få at vide, hvad der mangler. Den ser bare
  // slukket ud (aria-disabled), indtil alt er udfyldt.
  const submit = el('button', { type: 'submit', class: 'btn btn--primary btn--big btn--block add__submit', 'aria-disabled': 'true', 'aria-describedby': 'add-missing' }, 'Send siderne afsted 🚀');
  const missing = el('p', { id: 'add-missing', class: 'add__missing', role: 'alert', hidden: true });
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
    missing,
    el('p', { class: 'add__later' }, ['Ikke færdig endnu? ', later])
  ]);
  const whoLabel = el('div', { class: 'eyebrow add__who' }, 'Hvem har læst den?');
  const node = el('article', { class: 'card add' }, [
    el('h2', { class: 'card__title' }, 'Ny bog læst?'),
    el('p', { class: 'card__hint' }, 'Siderne skubber raketten mod præmien.'),
    whoLabel,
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
  // Linjen forsvinder, så snart det, den beder om, er gjort — også selv om noget andet
  // stadig mangler: har barnet valgt en læser, må der ikke blive stående "Vælg først, hvem der har
  // læst bogen". Det næste, der mangler, siges ved næste tryk på knappen.
  let asked = '';   // det felt, linjen taler om lige nu
  let askedAt = 0;
  // Et dobbelttryk: det første tryk sender bogen og tømmer formularen, det næste rammer den nu
  // slukkede knap. Så længe efter et tryk, der virkede, tæller et tryk mere ikke — ellers stod der
  // "Skriv bogens titel." lige under "… er tilføjet", og barnet blev trukket ned fra raketten igen.
  const ECHO_MS = 1500;
  let sentAt = -Infinity;
  const echo = () => performance.now() - sentAt < ECHO_MS;
  function paintSubmit() {
    const gap = missingField(values(), today());
    submit.setAttribute('aria-disabled', String(Boolean(gap)));
    if (!asked) return;
    if (gap && gap.field === asked) {
      if (missing.textContent !== gap.message) missing.textContent = gap.message;
      return;
    }
    asked = '';
    missing.hidden = true;
    missing.textContent = '';
    for (const ring of node.querySelectorAll('.add__ask')) ring.classList.remove('add__ask');
  }

  // Det, linjen taler om: læser-knapperne eller hele feltet med sin ledetekst.
  const aboutOf = field => (field === 'reader' ? who.node : inputs[field]?.closest('.field'));

  // Linjen og det, den taler om, skal kunne ses: på en telefon ligger knappen langt under felterne,
  // og et tryk viser ingen fokusring. Siden rulles kun, hvis noget af det er skjult.
  function reveal() {
    const about = aboutOf(asked);
    if (!about) return;
    const parts = [asked === 'reader' ? whoLabel : about, about, missing].map(part => part.getBoundingClientRect());
    const box = { top: Math.min(...parts.map(rect => rect.top)), bottom: Math.max(...parts.map(rect => rect.bottom)) };
    const shift = revealShift(box, visibleArea());
    if (shift) scrollBy({ top: shift, behavior: ctx.still || ctx.reducedMotion() ? 'auto' : 'smooth' });
  }
  // Skærmtastaturet, der kommer op, når fokus lander i et felt, kan dække linjen lige under feltet.
  window.visualViewport?.addEventListener('resize', () => {
    if (asked && performance.now() - askedAt < 1500) reveal();
  });

  function showMissing(gap) {
    for (const ring of node.querySelectorAll('.add__ask')) ring.classList.remove('add__ask');
    asked = gap.field;
    askedAt = performance.now();
    const about = aboutOf(gap.field);
    // Linjen står lige under det, den taler om, og det får en venlig ring, til barnet har gjort det.
    if (about) {
      about.after(missing);
      void about.offsetWidth;   // ringen pulser igen ved næste tryk
      about.classList.add('add__ask');
    }
    missing.textContent = gap.message;
    missing.hidden = false;
    const target = gap.field === 'reader' ? who.node.querySelector('button') : inputs[gap.field];
    target?.focus({ preventScroll: true });
    reveal();
  }

  // Datofeltet viser dagen i dag, som den er nu — ikke dagen, siden blev hentet.
  function freshDate() {
    const next = followToday(inputs.date, today());
    inputs.date.defaultValue = next.defaultValue;
    inputs.date.value = next.value;
    inputs.date.max = next.max;
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) freshDate(); });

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
    const stats = reader ? readerStats(state, reader) : null;
    suggestions = shelfSuggestions(stats);
    candidates = shelfCandidates(stats);
    // En hyldebog, der er fjernet fra hylden (fx på en anden enhed), kan ikke længere kobles på.
    // Er den derimod sendt afsted som læst bog, bliver koblingen: så siger "Send" nej i stedet for
    // at tælle siderne to gange.
    if (linkedId && !keepsLink(state, linkedId, reader)) linkedId = '';
    const signature = JSON.stringify([reader, suggestions.map(item => [item.id, item.title, item.author, item.pages])]);
    if (signature === suggestionSignature) return;
    // Barnet trykker eller har fokus i forslagene lige nu: tegn dem, når det har sluppet.
    if (shelfBox.contains(document.activeElement)) {
      dirty = true;
      return;
    }
    suggestionSignature = signature;
    dirty = false;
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
    // Titlen kan være skrevet, før læseren blev valgt: den kobles til den nye læsers hylde.
    if (inputs.title.value.trim()) matchTitle();
    ctx.fx.pop();
    paintSubmit();
  }

  function matchTitle() {
    const match = matchShelfTitle(candidates, inputs.title.value);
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
  }
  inputs.title.addEventListener('input', matchTitle);
  inputs.pages.addEventListener('input', () => { pagesFromChip = false; });
  form.addEventListener('input', paintSubmit);
  form.addEventListener('focusin', freshDate);

  /* ---------- send og læg på hylden ---------- */

  function reset() {
    sentAt = performance.now();
    form.reset();
    freshDate();
    reaction.value = EMOJIS[0];
    linkedId = '';
    pagesFromChip = false;
    paintPressed();
    paintSubmit();
    // Fokus bliver på knappen, så tastaturet ikke kastes op til toppen af siden — og stod det i et
    // felt (Enter), flyttes det til knappen, så skærmtastaturet ikke springer op igen.
    const active = document.activeElement;
    if (active instanceof HTMLElement && node.contains(active) && active.matches('input, textarea')) submit.focus({ preventScroll: true });
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const fields = values();
    const gap = missingField(fields, today());
    if (gap) return echo() ? undefined : showMissing(gap);
    const again = hasSameTitle(ctx.state().books, { id: linkedId, reader: fields.reader, title: fields.title });
    const result = ctx.actions.addBook(fields, { shelfItemId: linkedId || '' });
    if (result.already) {
      // Bogen er allerede sendt afsted (fx fra en anden enhed): siderne tæller med, og en udfyldt
      // formular ville bare invitere til et tryk mere.
      reset();
      return ctx.announce(result.error);
    }
    if (!result.ok) return ctx.announce(result.error);
    const book = result.book;
    reset();
    afterAdd();
    ctx.announce(addedText(book, { again }), { action: { label: 'Fortryd', undo: true, run: () => undoAdd(ctx, result) } });
  });

  later.addEventListener('click', () => {
    const fields = values();
    if (!fields.reader || !fields.title.trim()) {
      if (echo()) return undefined;
      (fields.reader ? inputs.title : who.node.querySelector('button')).focus();
      return ctx.announce('Vælg hvem der læser, og skriv bogens titel først.');
    }
    const name = readerName(fields.reader);
    const showShelf = { label: 'Se hylden', run: () => ctx.navigate('shelf', fields.reader) };
    // Bogen står der allerede: en kopi ville kun forvirre.
    if (linkedId || matchShelfTitle(candidates, fields.title)) return ctx.announce(`“${fields.title.trim()}” står allerede på ${name}s boghylde.`, { action: showShelf });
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
