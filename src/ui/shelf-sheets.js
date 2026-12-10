// Boghyldens ark: ny bog, bogmærke, færdig, "mere", ønskebog, ret bog, figur og medalje.
// Arkene ligger uden for visningen, så en synkronisering aldrig river et åbent ark ned.
// De husker kun bogens id og læser frisk tilstand, når man trykker; er bogen forsvundet
// imens, viser handlingens egen fejl sig i arket.
import { AVATARS } from '../config.js';
import { readerStats } from '../derive.js';
import { button, el, fmt, plural, today } from './dom.js';
import { avatar, choicePick, cover, field, medal, openSheet, reactionPick, tube } from './kit.js';
import { errorLine, undoAdd } from './sheets.js';
import { dateProblem } from './home-logic.js';
import { addFields, badgeProgressText, badgeShare, bookmarkMessage, isDuplicate, itemChanges, possessive, readerName, sliderText, stepProgress, wholeNumber } from './shelf-words.js';

const MAX_PAGES = 10_000;
const findItem = (ctx, id) => ctx.state().shelf.find(item => item.id === id && !item.deletedAt && !item.finishedAt) || null;
const activeOf = (ctx, reader) => {
  const stats = readerStats(ctx.state(), reader);
  return stats ? [...stats.reading, ...stats.wish] : [];
};
const sheetClass = (reader, extra = '') => `shelf-sheet reader-${reader}${extra ? ` ${extra}` : ''}`;
const submit = label => el('button', { type: 'submit', class: 'btn btn--primary' }, label);
const cancel = close => button('Fortryd', close, 'btn btn--ghost');
const numberInput = (name, attrs = {}) => el('input', { name, type: 'number', inputmode: 'numeric', step: '1', ...attrs });

// En dobbelt-tap må aldrig sende to gange: knappen slås fra, mens handlingen kører.
function guarded(form, task) {
  const sender = form.querySelector('button[type="submit"]');
  if (sender?.disabled) return;
  if (sender) sender.disabled = true;
  let keep = false;
  try {
    keep = task() === true;
  } finally {
    if (!keep && sender?.isConnected) sender.disabled = false;
  }
}

/* ---------- ny bog ---------- */

// fallback(id): hvor fokus skal hen, når arket lukker — id er den nye bog, hvis den blev sat på hylden.
export function openAddSheet(ctx, reader, status = 'reading', { fallback = null } = {}) {
  const error = errorLine();
  let created = '';
  const progressField = field('Hvilken side er du nået til?', numberInput('progress', { min: '0', max: String(MAX_PAGES), placeholder: '0' }), { hint: '(valgfri)' });
  const choice = choicePick([{ value: 'reading', label: '📖 Læser nu' }, { value: 'wish', label: '🔭 Vil læse' }], {
    value: status,
    label: 'Hvor skal bogen stå?',
    onChange: value => { progressField.hidden = value !== 'reading'; }
  });
  progressField.hidden = status !== 'reading';
  return openSheet({
    title: 'Ny bog på hylden',
    lead: `Den kommer til at stå på ${possessive(readerName(reader))} hylde.`,
    className: sheetClass(reader, 'sheet--form'),
    content: [
      el('div', { class: 'form-grid' }, [
        el('div', { class: 'full' }, [el('div', { class: 'eyebrow' }, 'Hvor skal den stå?'), choice.node]),
        field('Titel', el('input', { name: 'title', maxlength: '160', required: true, autocomplete: 'off', autofocus: true }), { full: true }),
        field('Forfatter', el('input', { name: 'author', maxlength: '120', autocomplete: 'off' }), { hint: '(valgfri)' }),
        field('Sidetal', numberInput('pages', { min: '1', max: String(MAX_PAGES) }), { hint: '(hvis du kender det)' }),
        progressField,
        field('Note', el('input', { name: 'note', maxlength: '500', placeholder: 'Fx lånt af mormor', autocomplete: 'off' }), { hint: '(valgfri)', full: true })
      ]),
      error.node
    ],
    actions: ({ close }) => [cancel(close), submit('Sæt på hylden')],
    fallback: () => fallback?.(created),
    onSubmit(form, { close }) {
      if (!form.reportValidity()) return;
      guarded(form, () => {
        const values = Object.fromEntries(new FormData(form));
        const plan = addFields(values, { reader, status: choice.value, existing: activeOf(ctx, reader) });
        if (plan.error) return error.show(plan.error);
        const result = ctx.actions.addShelfItem(plan.fields);
        if (!result.ok) return error.show(result.error);
        created = result.item.id;
        close();
        ctx.fx.pling();
        ctx.announce(`“${plan.fields.title}” står nu på ${possessive(readerName(reader))} hylde.`);
        return true;
      });
    }
  });
}

/* ---------- bogmærket ---------- */

function bookmarkValue(progress, pages) {
  return [`Side ${fmt(progress)} `, pages > 0 ? el('small', {}, `af ${fmt(pages)}`) : null];
}

// fallback(): hvor fokus skal hen, når arket lukker — gemmes bogmærket, tegnes kortet om, og
// knappen, der åbnede arket, er væk.
export function openBookmarkSheet(ctx, id, { fallback = null } = {}) {
  const item = findItem(ctx, id);
  if (!item) return ctx.announce('Bogen står ikke længere på hylden.');
  const pages = item.pages;
  const known = pages > 0;
  const error = errorLine();
  const value = el('p', { class: 'bookmark__value', 'aria-hidden': 'true' }, bookmarkValue(item.progress, pages));
  const number = numberInput('progress', { min: '0', max: String(known ? pages : MAX_PAGES), required: true, value: String(item.progress), autofocus: true, class: 'shelf-mark__number' });
  const slider = known ? el('input', { type: 'range', class: 'slider', min: '0', max: String(pages), step: '1', value: String(item.progress), 'aria-label': 'Flyt bogmærket', 'aria-valuetext': sliderText(item.progress, pages) }) : null;
  const paintSlider = next => {
    if (!slider) return;
    slider.value = String(next);
    slider.setAttribute('aria-valuetext', sliderText(Number(slider.value), pages));
  };
  const pagesInput = known ? null : numberInput('pages', { min: '1', max: String(MAX_PAGES) });

  const paint = (next, source) => {
    paintSlider(next);
    if (source !== number) number.value = String(next);
    value.replaceChildren(...bookmarkValue(next, pages).filter(Boolean));
  };
  number.addEventListener('input', () => {
    const next = wholeNumber(number.value);
    paintSlider(Math.min(next, pages));
    value.replaceChildren(...bookmarkValue(next, pages).filter(Boolean));
  });
  slider?.addEventListener('input', () => paint(Number(slider.value), slider));
  // Et barn, der skriver 120, skal få 120 — ikke 1200 eller 0120 efter det, der stod i feltet.
  // Teksten markeres, hver gang feltet får fokus (når arket åbner, ved et tryk eller med Tab), så
  // det, der skrives, træder i stedet. Safari sætter selv markøren, lige efter at feltet har fået
  // fokus, så der markeres også en gang til bagefter. Ved et tryk sætter browseren markøren, hvor
  // fingeren ramte, så der markeres igen, når fingeren slipper.
  let fresh = false;
  const selectAll = () => { if (document.activeElement === number) number.select(); };
  number.addEventListener('focus', () => {
    selectAll();
    queueMicrotask(selectAll);
    fresh = true;
  });
  number.addEventListener('mouseup', event => {
    if (!fresh) return;
    fresh = false;
    event.preventDefault();
    selectAll();
  });
  // Har barnet skrevet noget, sætter et tryk i feltet markøren som normalt.
  number.addEventListener('input', () => { fresh = false; });
  number.addEventListener('blur', () => { fresh = false; });
  const quick = step => button(`+${step}`, () => paint(stepProgress(number.value, step, pages)), 'btn shelf-mark__step');

  return openSheet({
    title: 'Hvor langt er du nået?',
    lead: item.title,
    className: sheetClass(item.reader, 'sheet--form'),
    content: [
      el('div', { class: 'bookmark' }, [
        value,
        slider,
        el('div', { class: 'bookmark__row shelf-mark__row' }, [
          field('Side', number),
          el('div', { class: 'shelf-mark__steps', role: 'group', 'aria-label': 'Hurtigt frem' }, [quick(10), quick(25), quick(50)])
        ]),
        pagesInput ? field('Hvor mange sider har bogen?', pagesInput, { hint: '(valgfri)' }) : null
      ]),
      error.node
    ],
    actions: ({ close }) => [cancel(close), el('button', { type: 'submit', class: 'btn btn--gold' }, 'Gem bogmærket')],
    fallback,
    onSubmit(form, { close }) {
      if (!form.reportValidity()) return;
      guarded(form, () => {
        const progress = wholeNumber(number.value);
        const newPages = pagesInput ? wholeNumber(pagesInput.value) : 0;
        const finalPages = known ? pages : newPages;
        if (finalPages > 0 && progress > finalPages) return error.show('Du kan ikke være nået længere end bogens sidste side.');
        const changes = newPages > 0 ? { progress, pages: newPages } : { progress };
        const result = ctx.actions.updateShelfItem(id, changes);
        if (!result.ok) return error.show(result.error);
        close();
        ctx.fx.pling();
        const message = bookmarkMessage(progress, finalPages);
        ctx.announce(message.text, message.last ? { action: { label: 'Send bogen afsted 🚀', run: () => openFinishSheet(ctx, id) } } : {});
        return true;
      });
    }
  });
}

/* ---------- færdig ---------- */

export function openFinishSheet(ctx, id, { fallback = null } = {}) {
  const item = findItem(ctx, id);
  if (!item) return ctx.announce('Bogen står ikke længere på hylden.');
  const error = errorLine();
  const reaction = reactionPick();
  const date = el('input', { name: 'date', type: 'date', required: true, value: today(), max: today() });
  return openSheet({
    title: 'Færdig! 🚀',
    lead: 'Sejt! Siderne sendes afsted mod præmien.',
    className: sheetClass(item.reader, 'sheet--form shelf-finish'),
    content: [
      el('div', { class: 'shelf-finish__book' }, [cover(item, { size: 'small' }), el('div', { class: 'shelf-finish__text' }, [el('b', {}, item.title), item.author ? el('span', {}, item.author) : null])]),
      el('div', { class: 'form-grid' }, [
        field('Sidetal', numberInput('pages', { min: '1', max: String(MAX_PAGES), required: true, value: item.pages > 0 ? String(item.pages) : '', autofocus: true })),
        field('Færdig den', date),
        el('div', { class: 'full' }, [el('div', { class: 'eyebrow' }, 'Hvad synes du?'), reaction.node]),
        field('Kommentar', el('textarea', { name: 'comment', maxlength: '500', rows: '2', placeholder: 'Den bedste bog i år!' }), { hint: '(valgfri)', full: true })
      ]),
      error.node
    ],
    actions: ({ close }) => [cancel(close), submit('Send siderne afsted 🚀')],
    fallback,
    onSubmit(form, { close }) {
      // Dagen kan være skiftet, mens arket stod åbent.
      date.max = today();
      if (!form.reportValidity()) return;
      guarded(form, () => {
        const values = Object.fromEntries(new FormData(form));
        const problem = dateProblem(values.date, today());
        if (problem) return error.show(problem);
        const result = ctx.actions.finishFromShelf(id, { pages: wholeNumber(values.pages), date: values.date, emoji: reaction.value, comment: String(values.comment ?? '').trim() });
        if (!result.ok) return error.show(result.error);
        close();
        // Belønningen er raketten på forsiden: den og fejringerne fortæller selv, hvad der skete.
        ctx.navigate('home');
        ctx.announce(`“${result.book.title}” er sendt afsted.`, { action: { label: 'Fortryd', undo: true, run: () => undoAdd(ctx, result) } });
        return true;
      });
    }
  });
}

/* ---------- ret, flyt og fjern ---------- */

export function openEditSheet(ctx, id, { fallback = null } = {}) {
  const item = findItem(ctx, id);
  if (!item) return ctx.announce('Bogen står ikke længere på hylden.');
  const error = errorLine();
  return openSheet({
    title: 'Ret bogen',
    className: sheetClass(item.reader, 'sheet--form'),
    content: [
      el('div', { class: 'form-grid' }, [
        field('Titel', el('input', { name: 'title', maxlength: '160', required: true, value: item.title, autocomplete: 'off', autofocus: true }), { full: true }),
        field('Forfatter', el('input', { name: 'author', maxlength: '120', value: item.author, autocomplete: 'off' }), { hint: '(valgfri)' }),
        field('Sidetal', numberInput('pages', { min: '1', max: String(MAX_PAGES), value: item.pages > 0 ? String(item.pages) : '' }), { hint: '(hvis du kender det)' }),
        field('Note', el('input', { name: 'note', maxlength: '500', value: item.note, autocomplete: 'off' }), { hint: '(valgfri)', full: true })
      ]),
      error.node
    ],
    actions: ({ close }) => [cancel(close), submit('Gem')],
    fallback,
    onSubmit(form, { close }) {
      if (!form.reportValidity()) return;
      guarded(form, () => {
        const values = Object.fromEntries(new FormData(form));
        const title = String(values.title).trim();
        if (!title) return error.show('Bogen skal have en titel.');
        if (isDuplicate(activeOf(ctx, item.reader), title, id)) return error.show('Den bog står allerede på din hylde.');
        const changes = itemChanges(item, values);
        const result = Object.keys(changes).length ? ctx.actions.updateShelfItem(id, changes) : { ok: true };
        if (!result.ok) return error.show(result.error);
        close();
        ctx.announce(`“${title}” er rettet.`);
        return true;
      });
    }
  });
}

export function removeItem(ctx, id) {
  const item = findItem(ctx, id);
  const result = ctx.actions.removeShelfItem(id);
  if (!result.ok) return ctx.announce(result.error);
  return ctx.announce(`“${item?.title || result.item.title}” er fjernet fra hylden.`, {
    action: {
      label: 'Fortryd',
      undo: true,
      run() {
        const restored = ctx.actions.restoreShelfItem(id);
        ctx.announce(restored.ok ? `“${restored.item.title}” står på hylden igen.` : restored.error);
      }
    }
  });
}

function moveTo(ctx, id, status) {
  const result = ctx.actions.updateShelfItem(id, { status });
  if (!result.ok) return ctx.announce(result.error);
  if (status === 'reading') {
    ctx.fx.pling();
    return ctx.announce(`God læselyst! “${result.item.title}” er flyttet til Læser nu.`);
  }
  return ctx.announce(`“${result.item.title}” står nu på ønskehylden.`);
}

// Knapper i arket lukker det først, så fokus kommer tilbage til siden, før næste ark åbner.
const then = (close, task) => () => { close(); task(); };

export function openMoreSheet(ctx, id, { fallback = null } = {}) {
  const item = findItem(ctx, id);
  if (!item) return ctx.announce('Bogen står ikke længere på hylden.');
  return openSheet({
    title: item.title,
    lead: item.author || '',
    className: sheetClass(item.reader, 'shelf-choices'),
    content: ({ close }) => [
      el('div', { class: 'shelf-choices__list' }, [
        button('✏️ Ret bogen', then(close, () => openEditSheet(ctx, id, { fallback })), 'btn btn--big btn--block shelf-choices__first'),
        button('🔭 Flyt til ønskehylden', then(close, () => moveTo(ctx, id, 'wish')), 'btn btn--big btn--block'),
        button('🗑️ Fjern fra hylden', then(close, () => removeItem(ctx, id)), 'btn btn--big btn--block btn--danger')
      ])
    ],
    actions: ({ close }) => [button('Luk', close, 'btn btn--ghost')],
    focus: ({ dialog }) => dialog.querySelector('.shelf-choices__first'),
    fallback
  });
}

export function openWishSheet(ctx, id, { fallback = null } = {}) {
  const item = findItem(ctx, id);
  if (!item) return ctx.announce('Bogen står ikke længere på hylden.');
  return openSheet({
    title: item.title,
    lead: item.author || 'Ukendt forfatter',
    className: sheetClass(item.reader, 'sheet--book'),
    content: [
      el('div', { class: 'book-detail shelf-wish' }, [
        cover(item, { wish: true }),
        el('div', { class: 'book-detail__text' }, [
          el('p', { class: 'book-detail__facts' }, item.pages > 0 ? plural(item.pages, 'side', 'sider') : 'Sidetal ukendt'),
          item.note ? el('p', { class: 'book-detail__comment' }, `“${item.note}”`) : null,
          el('p', { class: 'shelf-wish__hint' }, 'Den står og venter på dig på ønskehylden.')
        ])
      ])
    ],
    actions: ({ close }) => [
      button('🗑️ Fjern', then(close, () => removeItem(ctx, id)), 'btn btn--ghost'),
      button('✏️ Ret', then(close, () => openEditSheet(ctx, id, { fallback })), 'btn'),
      button('📖 Jeg er gået i gang!', then(close, () => moveTo(ctx, id, 'reading')), 'btn btn--primary shelf-wish__start')
    ],
    // Den glade knap og ikke "Fjern" har fokus, når arket åbner.
    focus: ({ dialog }) => dialog.querySelector('.shelf-wish__start'),
    fallback
  });
}

/* ---------- figur og medaljer ---------- */

export function openAvatarSheet(ctx, reader) {
  const current = ctx.state().profiles[reader]?.avatar || '';
  return openSheet({
    title: 'Vælg din figur',
    lead: 'Hvem skal flyve med på din rumrejse?',
    className: sheetClass(reader),
    content: ({ close }) => [
      el('div', { class: 'avatar-grid shelf-avatars' }, AVATARS.map(emoji => el('button', {
        type: 'button',
        'aria-label': `Vælg figuren ${emoji}`,
        'aria-pressed': String(emoji === current),
        data: { avatar: emoji },
        onClick() {
          const result = ctx.actions.setAvatar(reader, emoji);
          if (!result.ok) return ctx.announce(result.error);
          ctx.fx.pling();
          close();
          return ctx.announce(`Ny figur: ${emoji}`);
        }
      }, avatar(reader, emoji, { size: 'big' }))))
    ],
    actions: ({ close }) => [button('Luk', close, 'btn btn--ghost')],
    focus: ({ dialog }) => dialog.querySelector('[aria-pressed="true"]') || dialog.querySelector('.shelf-avatars button')
  });
}

export function openMedalSheet(ctx, reader, badge) {
  const words = badgeProgressText(badge);
  return openSheet({
    title: badge.title,
    lead: badge.description,
    className: sheetClass(reader, 'shelf-medal'),
    content: [
      el('div', { class: 'shelf-medal__body' }, [
        medal(badge, { size: 'big' }),
        el('p', { class: 'shelf-medal__words' }, words),
        badge.earned ? null : tube(badgeShare(badge), { slim: true, label: words })
      ])
    ],
    actions: ({ close }) => [button('Luk', close, 'btn btn--primary')],
    focus: ({ dialog }) => dialog.querySelector('.sheet__actions .btn')
  });
}
