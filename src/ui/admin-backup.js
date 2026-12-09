// Data-sidens backup-kort: hent en kopi, læs en kopi ind (altid med forhåndsvisning først)
// og den engangskopi, enheden gemte lige før boghylderne kom til.
// Importen går gennem ctx.actions.importData, som fletter bog for bog — intet slettes.
import { BACKUP_KEY } from '../config.js';
import { visibleBooks } from '../state.js';
import { button, el, plural } from './dom.js';
import { openSheet } from './kit.js';
import { errorLine } from './sheets.js';
import { backupFileName, buildCsv, importCount, importSummary, looksLikeBackup, unwrapBackup } from './admin-text.js';

const UNREADABLE = 'Filen kunne ikke læses. Er det en kopi fra Læseraketten?';

// Hentes gennem et midlertidigt link til en Blob; adressen frigives igen bagefter.
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = el('a', { href: url, download: name, class: 'sr-only' });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Kun læsning: sikkerhedskopien må aldrig skrives eller slettes herfra.
function storedBackup() {
  try {
    return localStorage.getItem(BACKUP_KEY);
  } catch {
    return null;
  }
}

function openPreview(ctx, candidate) {
  const plan = ctx.actions.previewImport(candidate);
  const count = importCount(plan);
  const error = errorLine();
  return openSheet({
    title: 'Læs kopien ind?',
    className: 'admin-import-sheet',
    content: [
      el('ul', { class: 'admin-import__lines' }, importSummary(plan).map(line => el('li', {}, line))),
      el('p', { class: 'admin-import__safe' }, [el('span', { 'aria-hidden': 'true' }, '🛡️ '), 'Intet bliver slettet eller overskrevet af ældre versioner: filen flettes ind bog for bog.']),
      error.node
    ],
    actions: ({ close }) => [
      button(count ? 'Fortryd' : 'Luk', close, count ? 'btn btn--ghost' : 'btn btn--primary'),
      count ? el('button', { type: 'button', class: 'btn btn--primary', data: { action: 'import-confirm' }, onClick() {
        const result = ctx.actions.importData(candidate);
        if (!result.ok) return error.show(result.error);
        close();
        ctx.fx.pling();
        return ctx.announce(`${plural(result.imported, 'post', 'poster')} er læst ind.`);
      } }, 'Læs ind') : null
    ]
  });
}

async function readFile(ctx, input) {
  const file = input.files?.[0];
  if (!file) return;
  let candidate = null;
  try {
    // Kopien fra før opdateringen ("Hent sikkerhedskopien") pakkes ud, så den kan læses ind som alle andre.
    candidate = unwrapBackup(JSON.parse(await file.text()));
  } catch {
    candidate = null;
  } finally {
    // Samme fil skal kunne vælges igen, fx efter "Fortryd".
    input.value = '';
  }
  if (!looksLikeBackup(candidate)) return ctx.announce(UNREADABLE);
  return openPreview(ctx, candidate);
}

export function backupCard(ctx) {
  const input = el('input', { type: 'file', name: 'import', accept: 'application/json,.json', class: 'sr-only' });
  input.addEventListener('change', () => readFile(ctx, input));
  const safety = el('div', { class: 'admin-block admin-block--old' }, [
    el('h3', { class: 'admin-subtitle' }, 'Kopien fra før opdateringen'),
    el('p', { class: 'card__hint' }, 'Enheden gemte en sikkerhedskopi, lige før boghylderne kom til.'),
    el('div', { class: 'admin-buttons' }, el('button', { type: 'button', class: 'btn btn--ghost', data: { action: 'backup-download' }, onClick() {
      const text = storedBackup();
      if (text != null) download('laeseraket-foer-opdatering.json', text, 'application/json');
    } }, [el('span', { 'aria-hidden': 'true' }, '🗄️'), 'Hent sikkerhedskopien']))
  ]);
  const node = el('article', { class: 'card admin-card admin-backup' }, [
    el('h2', { class: 'card__title' }, [el('span', { class: 'admin-icon', 'aria-hidden': 'true' }, '💾'), 'Backup']),
    el('div', { class: 'admin-block' }, [
      el('h3', { class: 'admin-subtitle' }, 'Hent en kopi'),
      el('p', { class: 'card__hint' }, 'Gem familiens logbog som en fil — fx på computeren eller i en mail til jer selv.'),
      el('div', { class: 'admin-buttons' }, [
        el('button', { type: 'button', class: 'btn btn--gold', data: { action: 'export-json' }, onClick: () => download(backupFileName(), JSON.stringify(ctx.state(), null, 2), 'application/json') }, [el('span', { 'aria-hidden': 'true' }, '📦'), 'Hent alt som fil (JSON)']),
        el('button', { type: 'button', class: 'btn', data: { action: 'export-csv' }, onClick: () => download('laeseraket-boger.csv', buildCsv(visibleBooks(ctx.state())), 'text/csv;charset=utf-8') }, [el('span', { 'aria-hidden': 'true' }, '📊'), 'Hent bogliste til regneark (CSV)'])
      ])
    ]),
    el('div', { class: 'admin-block' }, [
      el('h3', { class: 'admin-subtitle' }, 'Læs en kopi ind'),
      el('p', { class: 'card__hint' }, 'Du ser altid, hvad filen indeholder, før noget bliver ændret.'),
      el('div', { class: 'admin-buttons' }, el('label', { class: 'btn admin-file' }, [input, el('span', { 'aria-hidden': 'true' }, '📂'), 'Vælg en fil…']))
    ]),
    safety
  ]);

  function refresh() {
    safety.hidden = storedBackup() == null;
  }
  refresh();
  return { node, refresh };
}
