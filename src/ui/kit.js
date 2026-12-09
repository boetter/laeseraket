// Byggeklodserne til designsystemet i css/kit.css. Hver funktion returnerer et
// DOM-element; ingen af dem kender til appens tilstand. Se dem samlet på dev/kit.html.
import { EMOJIS, READERS } from '../config.js';
import { clamp, el, fmt, setVars } from './dom.js';

/* ---------- bogens udseende ---------- */

const PATTERNS = ['stars', 'stripes', 'dots', 'waves', 'zigzag', 'moons'];
// Udvalgte farvetoner, der står godt mod det mørke rum (ingen mudrede gulgrønne).
const HUES = [4, 18, 32, 44, 140, 165, 190, 208, 228, 262, 290, 328];

function hash(text) {
  let value = 0x811c9dc5;
  for (const char of String(text)) {
    value ^= char.codePointAt(0);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value;
}

// Samme titel giver samme omslag på alle enheder: farve, mønster og højde udledes af titlen.
export function look(title) {
  const value = hash(String(title).trim().toLocaleLowerCase('da'));
  return {
    hue: HUES[value % HUES.length],
    pattern: PATTERNS[(value >>> 9) % PATTERNS.length],
    tall: ((value >>> 14) % 100) / 100
  };
}

// Titlen skaleres ned, hvis dens længste ord ellers ikke kan stå på én linje
// (9 tegn passer ved fuld størrelse).
export function fit(title) {
  const longest = Math.max(1, ...String(title).split(/[\s-]+/).map(word => word.length));
  return clamp(9 / longest, .62, 1);
}

const spineThickness = pages => Math.round(clamp(10 + pages * .085, 18, 64));
const bookThickness = pages => Math.round(clamp(10 + pages * .07, 18, 60));

/* ---------- små dele ---------- */

export const chip = (content, variant = '') => el('span', { class: `chip${variant ? ` chip--${variant}` : ''}` }, content);

export function setShare(node, share) {
  node.style.setProperty('--share', String(clamp(Number(share) || 0, 0, 1)));
  return node;
}

// Glasrør med lysende væske. Farven følger nærmeste .reader-*-klasse.
// from: den andel røret viste før — så stiger væsken synligt, selv om elementet er nyt.
export function tube(share, { slim = false, label = '', from = null } = {}) {
  const node = el('div', { class: `tube${slim ? ' tube--slim' : ''}`, role: 'img', 'aria-label': label || `${Math.round(clamp(share, 0, 1) * 100)} %` }, el('i'));
  if (from == null || from === share) return setShare(node, share);
  setShare(node, from);
  requestAnimationFrame(() => requestAnimationFrame(() => setShare(node, share)));
  return node;
}

const readerName = id => READERS.find(reader => reader.id === id)?.name || '?';

// Astronauthjelm med læserens valgte figur — eller forbogstavet, indtil man har valgt en.
export function avatar(readerId, emoji = '', { size = '' } = {}) {
  return el('div', { class: `avatar reader-${readerId}${size ? ` avatar--${size}` : ''}`, 'aria-hidden': 'true' }, emoji || readerName(readerId)[0]);
}

// Rang: et lille skjold med niveau-tallet og titlen ved siden af.
export function rankBadge(rank) {
  return el('span', { class: 'rank' }, [el('span', { class: 'rank__level', 'aria-hidden': 'true' }, String(rank.level)), el('span', {}, rank.title), el('span', { class: 'sr-only' }, ` (niveau ${rank.level})`)]);
}

// En medalje er en mønt: guld når den er opnået, mørk når den stadig er låst.
// badge = { emoji, title, description?, earned }
export function medal(badge, { size = '', fresh = false, onClick = null } = {}) {
  const classes = ['medal', badge.earned ? '' : 'medal--locked', size ? `medal--${size}` : '', fresh ? 'medal--new' : ''].filter(Boolean).join(' ');
  const label = `${badge.title}: ${badge.earned ? 'opnået' : 'endnu ikke opnået'}`;
  const face = el('span', { 'aria-hidden': 'true' }, badge.emoji);
  if (onClick) return el('button', { type: 'button', class: classes, title: badge.title, 'aria-label': label, onClick }, face);
  return el('span', { class: classes, role: 'img', title: badge.title, 'aria-label': label }, face);
}

export const medalRow = (badges, options = {}) => el('div', { class: 'medals' }, badges.map(badge => medal(badge, options)));

/* ---------- vælgere ---------- */

// En række knapper, hvor præcis én er trykket ned (aria-pressed).
// options = [{ value, label, className? }]
function pressedGroup(className, options, { value = '', onChange = () => {}, label = '' } = {}) {
  let current = value;
  const node = el('div', { class: className, role: 'group', 'aria-label': label || null });
  const paint = () => { for (const item of node.children) item.setAttribute('aria-pressed', String(item.dataset.value === current)); };
  for (const option of options) {
    const item = el('button', { type: 'button', class: option.className || '', data: { value: option.value }, 'aria-label': option.ariaLabel || null }, option.label);
    item.addEventListener('click', () => {
      if (current === option.value) return;
      current = option.value;
      paint();
      onChange(current);
    });
    node.append(item);
  }
  paint();
  return {
    node,
    get value() { return current; },
    set value(next) { current = next; paint(); }
  };
}

// Hvem? Fire piller i familiens farver. avatars = { [readerId]: emoji } er valgfri.
export function readerPick({ value = '', onChange, avatars = {}, label = 'Vælg læser' } = {}) {
  const options = READERS.map(reader => ({
    value: reader.id,
    className: `btn reader-${reader.id}`,
    label: [avatars[reader.id] ? el('span', { 'aria-hidden': 'true' }, avatars[reader.id]) : el('i'), reader.name]
  }));
  return pressedGroup('pick', options, { value, onChange, label });
}

// Valg mellem få muligheder, fx status på en hyldebog. options = [{ value, label }]
export function choicePick(options, settings = {}) {
  return pressedGroup('pick', options.map(option => ({ ...option, className: 'btn' })), settings);
}

export function reactionPick({ value = EMOJIS[0], onChange, label = 'Hvad synes du?' } = {}) {
  const options = EMOJIS.map(emoji => ({ value: emoji, className: 'reaction', label: emoji, ariaLabel: `Vælg reaktionen ${emoji}` }));
  return pressedGroup('reactions', options, { value, onChange, label });
}

/* ---------- den store tæller ---------- */

// Rulletæller: hvert ciffer er en hjul-kolonne 0–9, der ruller på plads når tallet ændrer sig.
// Tælleren er pynt (aria-hidden) — tallet skal også stå som almindelig tekst ved siden af.
export function counter(initial = 0) {
  const node = el('div', { class: 'counter counter--roll', 'aria-hidden': 'true' });
  let reels = []; // fra højre mod venstre: reels[0] er enerne

  const reel = () => {
    const strip = el('span', { class: 'counter__reel' }, Array.from({ length: 10 }, (_, digit) => el('span', {}, String(digit))));
    return { strip, column: el('span', { class: 'counter__digit' }, strip) };
  };

  function set(value, { animate = true } = {}) {
    const target = Math.max(0, Math.round(Number(value) || 0));
    const digits = String(target).split('').reverse();
    const rebuilt = digits.length !== reels.length;
    node.dataset.value = String(target); // tallet, hjulene er på vej til — så test ikke skal vente på animationen
    if (rebuilt) {
      while (reels.length < digits.length) reels.push(reel());
      reels.length = digits.length;
      const columns = [];
      reels.forEach((entry, index) => {
        // tusindtalsseparator efter hvert tredje ciffer, set fra højre
        if (index > 0 && index % 3 === 0) columns.unshift(el('span', { class: 'counter__sep' }, '.'));
        columns.unshift(entry.column);
      });
      node.replaceChildren(...columns);
    }
    if (!animate) node.classList.add('counter--still');
    else if (rebuilt) void node.offsetWidth; // nye hjul skal have deres startposition, før de ruller
    reels.forEach((entry, index) => {
      entry.strip.style.setProperty('transition-delay', `${index * 70}ms`);
      entry.strip.style.setProperty('transform', `translateY(${-Number(digits[index])}em)`);
    });
    if (!animate) {
      void node.offsetWidth;
      node.classList.remove('counter--still');
    }
  }

  set(initial, { animate: false });
  return { node, set };
}

/* ---------- bøger ---------- */

// Forside ud (skrå projektion). book = { title, author? }
// size: '' | 'small' | 'tiny'. wish: hologram. onClick gør den til en knap.
export function cover(book, { size = '', wish = false, onClick = null, label = '' } = {}) {
  const { hue, pattern } = look(book.title);
  const classes = ['cover', `pat-${pattern}`, size ? `cover--${size}` : '', wish ? 'cover--wish' : ''].filter(Boolean).join(' ');
  const children = size === 'tiny' ? [] : [el('span', { class: 'cover__title' }, book.title), el('span', { class: 'cover__author' }, book.author || '')];
  const node = onClick
    ? el('button', { type: 'button', class: classes, 'aria-label': label || book.title, onClick }, children)
    : el('span', { class: classes, 'aria-hidden': size === 'tiny' ? 'true' : null }, children);
  return setVars(node, { '--hue': hue, '--fit': fit(book.title) });
}

// Ryggen ud: tykkelsen følger sidetallet, højden varierer lidt fra bog til bog.
// book = { title, pages, emoji? }
export function spine(book, { onClick = null, label = '' } = {}) {
  const { hue, tall } = look(book.title);
  const thickness = spineThickness(book.pages);
  const classes = `spine${thickness < 30 ? ' spine--thin' : ''}`;
  const children = [el('span', { class: 'spine__title' }, book.title), book.emoji ? el('span', { class: 'spine__sticker', 'aria-hidden': 'true' }, book.emoji) : null];
  const text = label || `${book.title}, ${fmt(book.pages)} sider`;
  const node = onClick
    ? el('button', { type: 'button', class: classes, title: book.title, 'aria-label': text, onClick }, children)
    : el('span', { class: classes, title: book.title, role: 'img', 'aria-label': text }, children);
  node.dataset.width = String(thickness);
  return setVars(node, { '--hue': hue, '--t': `${thickness}px`, '--h': `${Math.round(124 + tall * 36)}px` });
}

// Hovedbogen i rigtig 3D med bogmærke. Den kan drejes med mus eller finger.
// book = { title, author?, pages, progress? } — pages 0 betyder "ukendt sidetal".
export function book3d(book, { sway = false } = {}) {
  const { hue, pattern } = look(book.title);
  const share = book.pages > 0 ? clamp((book.progress || 0) / book.pages, 0, 1) : 0;
  const volume = el('div', { class: `book3d pat-${pattern}${sway ? ' book3d--sway' : ''}` }, [
    el('span', { class: 'book3d__back' }),
    el('span', { class: 'book3d__spine' }),
    el('span', { class: 'book3d__pages' }),
    el('span', { class: 'book3d__top' }),
    el('span', { class: 'book3d__mark' }),
    setVars(el('span', { class: 'book3d__front' }, [el('span', { class: 'book3d__title' }, book.title), el('span', { class: 'book3d__author' }, book.author || '')]), { '--fit': fit(book.title) })
  ]);
  setVars(volume, { '--hue': hue, '--t': `${bookThickness(book.pages || 180)}px`, '--share': share });
  const stage = el('div', { class: 'stage3d', 'aria-hidden': 'true' }, volume);

  // Drej bogen: vandret bevægelse hen over scenen vipper den mellem ryg og forside.
  const tilt = event => {
    const box = stage.getBoundingClientRect();
    const x = clamp((event.clientX - box.left) / Math.max(1, box.width), 0, 1);
    volume.classList.remove('book3d--sway');
    volume.style.setProperty('--tilt', `${Math.round(62 - x * 74)}deg`);
  };
  stage.addEventListener('pointermove', tilt);
  stage.addEventListener('pointerleave', () => {
    volume.style.removeProperty('--tilt');
    if (sway) volume.classList.add('book3d--sway');
  });
  return stage;
}

/* ---------- reolen ---------- */

const ROW_PADDING = 52;   // .shelf__row: 22px til venstre + 30px til højre
const SPINE_GAP = 2;
const SPINE_DEPTH = 13;   // den skrå forside, der stikker ud til højre for sidste ryg
const COVER_WIDTH = 104;  // 92px bred + 12px dybde
const COVER_GAP = 10;

// Fordeler bøgerne på så mange hylder, der skal til — bredden måles, så reolen passer
// til både telefon og stor skærm. Hver hylde er en række + en hyldeplade.
// nodes: elementer fra spine() eller cover(). covers: true for forside-ud-rækker.
export function shelfRows(nodes, { covers = false, label = '', empty = '' } = {}) {
  const host = el('div', { class: 'shelf' });
  const widthOf = node => covers ? COVER_WIDTH : Number(node.dataset.width) || 30;
  const gap = covers ? COVER_GAP : SPINE_GAP;
  let lastSignature = null;

  function layout(width) {
    const room = Math.max(120, width - ROW_PADDING - (covers ? 0 : SPINE_DEPTH));
    const rows = [[]];
    let used = 0;
    for (const node of nodes) {
      const size = widthOf(node);
      if (rows.at(-1).length && used + gap + size > room) { rows.push([]); used = 0; }
      used += (rows.at(-1).length ? gap : 0) + size;
      rows.at(-1).push(node);
    }
    // Byg kun om, når fordelingen faktisk ændrer sig, så fokus og hover ikke forstyrres.
    const signature = rows.map(row => row.length).join(',');
    if (signature === lastSignature) return;
    lastSignature = signature;
    const parts = [];
    rows.forEach((row, index) => {
      const content = row.length ? row : [el('p', { class: 'shelf__empty' }, empty)];
      parts.push(el('div', { class: `shelf__row${covers ? ' shelf__row--covers' : ''}` }, content));
      parts.push(el('div', { class: 'shelf__plank' }, index === rows.length - 1 && label ? el('span', { class: 'shelf__label' }, label) : null));
    });
    host.replaceChildren(...parts);
  }

  layout(320); // smal start, så reolen aldrig presser siden bredere; ResizeObserver retter til den rigtige bredde
  if (typeof ResizeObserver === 'function') new ResizeObserver(entries => layout(entries[0].contentRect.width)).observe(host);
  return host;
}

/* ---------- dialoger ---------- */

// Et ark, der popper frem (på telefon: en skuffe fra bunden). Lukker på Esc, på klik uden for
// arket og via close(); fokus sendes tilbage til det element, der åbnede det.
//   content / actions: elementer — eller en funktion, der får { dialog, close } og returnerer dem.
//   onSubmit(form, { dialog, close }): gør arket til en formular; knappen med type="submit" sender.
let sheets = 0;
export function openSheet({ title, lead = '', content = [], actions = [], className = '', onSubmit = null, onClose = () => {} }) {
  const opener = document.activeElement;
  const id = `sheet-title-${++sheets}`;
  const dialog = el('dialog', { class: `sheet${className ? ` ${className}` : ''}`, 'aria-labelledby': id });
  const close = () => { if (dialog.open) dialog.close(); };
  const api = { dialog, close, form: null };
  const resolve = part => [].concat(typeof part === 'function' ? part(api) : part).filter(Boolean);
  const buttons = resolve(actions);
  const parts = [
    el('h2', { class: 'sheet__title', id }, title),
    lead ? el('p', { class: 'sheet__lead' }, lead) : null,
    el('div', { class: 'sheet__body' }, resolve(content)),
    buttons.length ? el('div', { class: 'sheet__actions' }, buttons) : null
  ].filter(Boolean);
  if (onSubmit) {
    api.form = el('form', { novalidate: true }, parts);
    api.form.addEventListener('submit', event => { event.preventDefault(); onSubmit(api.form, api); });
    dialog.append(api.form);
  } else {
    dialog.append(...parts);
  }
  // Et klik på selve <dialog> rammer enten arkets kant (indenfor) eller baggrunden (udenfor).
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    if (!inside) close();
  });
  dialog.addEventListener('close', () => {
    dialog.remove();
    onClose();
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  });
  document.body.append(dialog);
  dialog.showModal();
  return api;
}

// Et felt med ledetekst: field('Titel', el('input', { name: 'title' }))
export function field(label, control, { hint = '', full = false } = {}) {
  return el('label', { class: `field${full ? ' full' : ''}` }, [el('span', {}, hint ? [label, ' ', el('small', {}, hint)] : label), control]);
}
