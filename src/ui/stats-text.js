// Rene hjælpere til statistik-siden: ordlyd, tal og planlægning af søjler og stige.
// Ingen DOM her, så alt kan testes i node (test/stats-view.test.js).
import { GOAL, PERSON_GOAL, RANKS, READERS } from '../config.js';
import { fmt, plural } from './dom.js';

const PLAN = GOAL / 12;

// Små søjler har ikke plads til "1.212": skriv "1,2k" i stedet. Under tusind står tallet som det er.
export function compactNumber(n) {
  const value = Math.max(0, Math.round(Number(n) || 0));
  if (value < 1000) return String(value);
  const thousands = Math.round(value / 100) / 10;
  return `${thousands.toLocaleString('da-DK', { maximumFractionDigits: 1 })}k`;
}

// Medaljens fremskridt i ord, som et barn kan læse. badge = readerStats(...).badges[i]
export function badgeProgressText(badge) {
  if (badge.earned) return 'Opnået! 🎉';
  const { current, target } = badge.progress;
  switch (badge.id) {
    case 'first':
    case 'books5':
    case 'books10':
      return `${fmt(current)} af ${plural(target, 'bog', 'bøger')}`;
    case 'pages1000':
    case 'pages2500':
    case 'goal':
    case 'bonus':
      return `${fmt(current)} af ${fmt(target)} sider — ${fmt(target - current)} sider tilbage`;
    case 'big300':
    case 'big500':
      return current > 0
        ? `Din tykkeste bog har ${fmt(current)} sider. Find en på ${fmt(target)} sider eller mere`
        : `Ingen bøger endnu. Find en på ${fmt(target)} sider eller mere`;
    case 'bookworm':
      return `${fmt(current)} af ${plural(target, 'bog', 'bøger')} på én måned`;
    case 'shelf3':
      return `${fmt(current)} af ${plural(target, 'bog', 'bøger')} på din boghylde`;
    case 'finisher':
      return 'Læs en bog færdig, som står på din boghylde';
    default:
      return `${fmt(current)} af ${fmt(target)}`;
  }
}

// Søjlerne i "Sider pr. måned". months = monthlyPages(state); now = 'YYYY-MM' for i dag.
// Skalaen er den højeste af (største måned, planen), så plan-linjen altid er inde i diagrammet.
export function planMonths(months, now) {
  const top = Math.max(PLAN, ...months.map(month => month.pages));
  return {
    plan: PLAN,
    planShare: PLAN / top,
    columns: months.map(month => ({
      key: month.key,
      label: month.label,
      total: month.pages,
      share: month.pages / top,
      when: month.key < now ? 'past' : month.key === now ? 'now' : 'future',
      blocks: READERS.filter(reader => month.byReader[reader.id] > 0).map(reader => ({
        reader: reader.id,
        pages: month.byReader[reader.id],
        share: month.pages ? month.byReader[reader.id] / month.pages : 0
      }))
    }))
  };
}

const MONTH_NAMES = ['August', 'September', 'Oktober', 'November', 'December', 'Januar', 'Februar', 'Marts', 'April', 'Maj', 'Juni', 'Juli'];

// Skærmlæserens udgave af diagrammet: én sætning pr. måned, der er gået eller er i gang.
export function chartSummary(months, now) {
  const parts = months
    .map((month, index) => ({ month, name: MONTH_NAMES[index] }))
    .filter(({ month }) => month.key <= now)
    .map(({ month, name }) => `${name}: ${plural(month.pages, 'side', 'sider')}.`);
  return ['Sider pr. måned.', ...parts, `Planen er ${fmt(PLAN)} sider om måneden.`].join(' ');
}

export const monthName = index => MONTH_NAMES[index];

// Kapløbet: flest sider først; ved lige mange sider gælder familiens faste rækkefølge.
export function raceOrder(readers) {
  const order = id => READERS.findIndex(reader => reader.id === id);
  return [...readers].sort((a, b) => b.pages - a.pages || order(a.reader.id) - order(b.reader.id));
}

export const raceShare = pages => Math.min(1, Math.max(0, pages) / PERSON_GOAL);

// Rangstigen: hvert trin med de læsere, der står på det lige nu.
// readers = [{ id, level, avatar }]
export function ladderSteps(readers) {
  const top = Math.max(0, ...readers.map(reader => reader.level));
  return RANKS.map(rank => ({
    ...rank,
    holders: readers.filter(reader => reader.level === rank.level).map(reader => reader.id),
    reached: rank.level <= top
  }));
}

// "2 trin til Rumhelt": det, et barn gerne vil vide om sig selv.
export function nextRankText(name, stats) {
  if (!stats.nextRank) return `${name} er Univers-legende! 🌌`;
  return `${name}: ${fmt(stats.nextRank.remaining)} sider til ${stats.nextRank.title}`;
}

// Tempoet i ord. p = pace(total)
export function paceSentence(total, p) {
  if (total >= GOAL) return 'I har nået målet på 20.000 sider! 🎉';
  if (p.diff > 0) return `I er ${plural(p.diff, 'side', 'sider')} foran planen`;
  if (p.diff === 0) return `I følger planen helt præcist — ≈ ${fmt(p.daily)} sider om dagen bringer jer i mål`;
  return `I er ${plural(-p.diff, 'side', 'sider')} efter planen — ≈ ${fmt(p.daily)} sider om dagen bringer jer i mål`;
}

// De fire milepæle med "N sider tilbage" på den næste.
export function milestoneSteps(list, total) {
  const next = list.find(item => !item.reached);
  return list.map(item => ({ ...item, next: item === next, remaining: Math.max(0, item.pages - total) }));
}
