// Statistik: familiens læsning som legetøj og diagrammer, et barn kan læse.
// Alle tal kommer fra src/derive.js; siden regner ikke selv noget ud.
// Hver sektion har sin egen signatur og bygges kun om, når dens tal faktisk har ændret sig —
// så en synkronisering uden nyt ikke får rørene til at blinke eller fokus til at forsvinde.
import { READERS } from '../config.js';
import { familyStats, milestones, monthlyPages, pace, readerStats } from '../derive.js';
import { $, el, today } from './dom.js';
import { monthChart } from './stats-chart.js';
import { journey, ladder, medalBoard, race, tiles } from './stats-sections.js';

// Tippet står med lille skrift lige efter overskriften. For en skærmlæser skal der være en pause
// imellem, ellers lyder det som ét ord ("5.000tryk"); kommaet ses ikke.
const title = (text, small = '') => el('h2', { class: 'section-title' }, small ? [text, el('span', { class: 'sr-only' }, ', '), el('small', {}, small)] : text);

// Den knap, der har fokus, findes igen i den nye udgave af sektionen (samme læser, samme medalje).
function focusKey(host) {
  const active = document.activeElement;
  if (!active || !host.contains(active)) return null;
  return { reader: active.closest('[data-reader]')?.dataset.reader || '', badge: active.dataset.badge || '' };
}

function refocus(host, key) {
  if (!key) return;
  const selector = key.badge ? `[data-reader="${key.reader}"] [data-badge="${key.badge}"]` : `[data-reader="${key.reader}"]`;
  const target = key.reader ? $(selector, host) : null;
  if (target) target.focus({ preventScroll: true });
}

function slot() {
  const host = el('div', { class: 'stats-slot' });
  let signature = null;
  return {
    host,
    // build() kaldes kun, når signaturen er ny.
    render(nextSignature, build) {
      if (nextSignature === signature) return false;
      signature = nextSignature;
      const key = focusKey(host);
      host.replaceChildren(build());
      refocus(host, key);
      return true;
    }
  };
}

export function mountStats(root, ctx) {
  const slots = { tiles: slot(), race: slot(), ladder: slot(), medals: slot(), journey: slot() };
  const chart = monthChart(ctx);
  const shares = {};
  const empty = el('div', { class: 'empty-state stats-empty' }, [
    el('span', { class: 'empty-state__icon', 'aria-hidden': 'true' }, '📊'),
    el('b', {}, 'Ingen bøger endnu'),
    'Statistikken vågner, når den første bog er læst.'
  ]);
  const sections = el('div', { class: 'stats-sections' }, [
    title('Sider pr. måned'), chart.node,
    title('Kapløbet mod 5.000', 'tryk for at se boghylden'), slots.race.host,
    title('Rangstigen'), slots.ladder.host,
    title('Medaljetavlen', 'tryk på en medalje'), slots.medals.host,
    title('Hele rejsen'), slots.journey.host
  ]);
  root.classList.add('stats-view');
  root.replaceChildren(title('Nøgletal'), slots.tiles.host, empty, sections);
  let chartSignature = null;

  function render(state) {
    const family = familyStats(state);
    const readers = READERS.map(reader => readerStats(state, reader.id));
    const avatars = Object.fromEntries(readers.map(stats => [stats.reader.id, stats.profile?.avatar || '']));
    const hasBooks = family.bookCount > 0;
    empty.hidden = hasBooks;
    sections.hidden = !hasBooks;

    slots.tiles.render(JSON.stringify([family.total, family.bookCount, family.biggest?.id, family.biggest?.title, family.biggest?.pages, family.topReader?.reader.id, family.topReader?.pages, avatars]), () => tiles(family, avatars));
    if (!hasBooks) return;

    const months = monthlyPages(state);
    const now = today().slice(0, 7);
    const nextChart = JSON.stringify([months, now, avatars]);
    if (nextChart !== chartSignature) {
      chartSignature = nextChart;
      chart.update(state, months, now);
    }
    const people = readers.map(stats => [stats.reader.id, stats.pages, stats.bookCount, stats.rank.level, avatars[stats.reader.id]]);
    slots.race.render(JSON.stringify(people), () => race(readers, shares, ctx));
    slots.ladder.render(JSON.stringify(people.map(person => [...person, readers.find(stats => stats.reader.id === person[0]).nextRank?.remaining])), () => ladder(readers));
    slots.medals.render(JSON.stringify(readers.map(stats => [avatars[stats.reader.id], stats.badges.map(badge => [badge.earned, badge.progress.current])])), () => medalBoard(readers));
    const p = pace(family.total);
    slots.journey.render(JSON.stringify([family.total, p.diff, p.daily]), () => journey(milestones(family.total), family.total, p));
  }

  render(ctx.state());

  return {
    update(state) {
      render(state);
    },
    // Ved hvert besøg tjekkes datoen: en ny måned flytter "i dag"-søjlen, selv uden nye bøger.
    show() {
      render(ctx.state());
    },
    hide() {}
  };
}
