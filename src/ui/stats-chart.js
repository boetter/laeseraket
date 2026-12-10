// "Sider pr. måned": stablede legetøjsklodser, én søjle pr. måned. Kun DOM og CSS — ingen canvas.
// Søjlerne bygges én gang og opdateres på stedet, så højderne glider fra den gamle værdi til den nye.
import { READERS } from '../config.js';
import { el, fmt, plural, setVars } from './dom.js';
import { avatar } from './kit.js';
import { chartSummary, compactNumber, monthName, planMonths } from './stats-text.js';

const nameOf = id => READERS.find(reader => reader.id === id)?.name || '?';

function legend(state) {
  const items = READERS.map(reader => el('li', { class: `stats-legend__item reader-${reader.id}` }, [
    avatar(reader.id, state.profiles[reader.id]?.avatar || '', { size: 'small' }),
    el('span', {}, reader.name)
  ]));
  return el('ul', { class: 'stats-legend', 'aria-label': 'Farver i diagrammet' }, items);
}

// Skærmlæsere får tallene som en rigtig tabel: måned × læser.
function table(months) {
  const head = el('tr', {}, [el('th', { scope: 'col' }, 'Måned'), ...READERS.map(reader => el('th', { scope: 'col' }, reader.name)), el('th', { scope: 'col' }, 'I alt')]);
  const rows = months.map((month, index) => el('tr', {}, [
    el('th', { scope: 'row' }, monthName(index)),
    ...READERS.map(reader => el('td', {}, fmt(month.byReader[reader.id]))),
    el('td', {}, fmt(month.pages))
  ]));
  return el('table', {}, [el('caption', {}, 'Sider pr. måned for hver læser'), el('thead', {}, head), el('tbody', {}, rows)]);
}

function column() {
  const total = el('span', { class: 'stats-month__total' }, [el('span', { class: 'stats-month__full' }), el('span', { class: 'stats-month__short' })]);
  const bar = el('span', { class: 'stats-month__bar' });
  const label = el('span', { class: 'stats-month__label' });
  const node = el('div', { class: 'stats-month' }, [total, bar, label]);
  return { node, total, bar, label, signature: '' };
}

function paintColumn(part, data, animate) {
  part.node.dataset.month = data.key;
  part.node.className = `stats-month stats-month--${data.when}`;
  part.label.textContent = data.label;
  const shown = data.when !== 'future';
  part.total.children[0].textContent = shown ? fmt(data.total) : '';
  part.total.children[1].textContent = shown ? compactNumber(data.total) : '';
  const signature = data.blocks.map(block => `${block.reader}:${block.pages}`).join(',');
  if (signature !== part.signature) {
    part.signature = signature;
    part.bar.replaceChildren(...data.blocks.map(block => setVars(el('span', { class: `stats-block reader-${block.reader}`, title: `${nameOf(block.reader)}: ${plural(block.pages, 'side', 'sider')}` }), { '--s': block.share })));
  }
  const height = shown ? data.share : 0;
  if (!animate) return setVars(part.bar, { '--h': height });
  requestAnimationFrame(() => requestAnimationFrame(() => setVars(part.bar, { '--h': height })));
  return part.bar;
}

export function monthChart(ctx) {
  const columns = Array.from({ length: 12 }, column);
  const planLine = el('div', { class: 'stats-chart__plan', 'aria-hidden': 'true' }, el('span', { class: 'stats-chart__plan-label' }));
  const plot = el('div', { class: 'stats-chart__plot' }, [planLine, ...columns.map(part => part.node)]);
  const chart = el('div', { class: 'stats-chart', role: 'img' }, plot);
  const legendHost = el('div', { class: 'stats-chart__legend' });
  // Skjult for øjet i en kasse, der klipper: en tabel bliver aldrig smallere end sit indhold, så
  // med sr-only på selve tabellen kunne siden rulle sidelæns på en smal telefon.
  const tableHost = el('div', { class: 'sr-only' });
  const node = el('article', { class: 'card stats-chart-card' }, [legendHost, chart, tableHost]);
  let first = true;

  function update(state, months, now) {
    const plan = planMonths(months, now);
    // Første gang vokser søjlerne op fra bunden — undtagen i still-tilstand og ved reduceret bevægelse.
    const animate = !ctx.reducedMotion();
    columns.forEach((part, index) => {
      if (first && animate) setVars(part.bar, { '--h': 0 });
      paintColumn(part, plan.columns[index], animate);
    });
    first = false;
    setVars(plot, { '--plan': plan.planShare, '--plan-h': plan.planShare });
    planLine.firstChild.textContent = `Plan: ${fmt(plan.plan)} sider om måneden`;
    chart.setAttribute('aria-label', chartSummary(months, now));
    legendHost.replaceChildren(legend(state));
    tableHost.replaceChildren(table(months));
  }

  return { node, update };
}
