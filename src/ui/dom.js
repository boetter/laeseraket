// Små DOM-hjælpere til brugerfladen.

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

// Attributter der er sande ved blot at være til stede. false betyder "sæt den ikke".
const BOOLEAN = new Set(['disabled', 'hidden', 'required', 'checked', 'selected', 'readonly', 'multiple', 'open', 'novalidate', 'autofocus']);

export function setVars(node, vars) {
  for (const [name, value] of Object.entries(vars)) node.style.setProperty(name, String(value));
  return node;
}

// el('button', { class: 'btn', onClick: fn, vars: { '--hue': 210 } }, 'Tekst')
//
// style og CSS-variabler sættes gennem CSSOM og aldrig som attribut: sidens CSP har en
// streng style-src, som afviser style-attributter — så mister alt sin placering og farve.
export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null) continue;
    if (BOOLEAN.has(key)) {
      if (value !== false) node.setAttribute(key, '');
    } else if (key === 'class') {
      node.className = value;
    } else if (key === 'vars') {
      setVars(node, value);
    } else if (key === 'data') {
      Object.assign(node.dataset, value);
    } else {
      key === 'style' ? node.style.cssText = value : key.startsWith('on') ? node.addEventListener(key.slice(2).toLowerCase(), value) : node.setAttribute(key, value);
    }
  }
  for (const child of [].concat(children)) if (child != null && child !== false) node.append(child);
  return node;
}

export const button = (label, onClick, className = 'btn') => el('button', { type: 'button', class: className, onClick }, label);

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const fmt = number => Math.round(number).toLocaleString('da-DK');
export const plural = (count, one, many) => `${fmt(count)} ${count === 1 ? one : many}`;

// Dagens dato i lokal tid som YYYY-MM-DD (sv-SE skriver datoer i netop det format).
export const today = () => new Date().toLocaleDateString('sv-SE');

// "3. dec" / "3. december 2026" — kl. 12 undgår at datoen skrider over midnat i andre tidszoner.
export const dateLabel = (date, options = { day: 'numeric', month: 'short' }) => new Date(`${date}T12:00:00`).toLocaleDateString('da-DK', options);

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
