// Forsiden: den store tæller, rumrejsen mod præmien, familiens fire kort, "Ny bog læst?" og logbogen.
// Det er her, raketten letter, når en bog bliver tastet ind — det øjeblik, børnene bruger appen for.
//
// update() kommer ved HVER ændring (egne bøger, synk, andre faner), så hver del husker, hvad den
// sidst viste, og lader være med at tegne om, når intet synligt har ændret sig.
import { familyStats } from '../derive.js';
import { el } from './dom.js';
import { counter } from './kit.js';
import { openPrize } from './sheets.js';
import { createJourney } from './journey.js';
import { createAddCard } from './home-add.js';
import { createLog } from './home-log.js';
import { createPeople } from './home-people.js';
import { createHero } from './home-hero.js';
import { CHEERS, journeyMarks, launchPlan, remainingPages, shareOf } from './home-logic.js';

const BURST_DELAY = 900;
const RIDE_LABEL = 'Flyv med 🚀';
const STOP_LABEL = 'Stop turen';

export function mountHome(root, ctx) {
  const motion = () => !ctx.reducedMotion() && !ctx.still;
  const scrollBehavior = () => (motion() ? 'smooth' : 'auto');
  let state = ctx.state();
  let total = familyStats(state).total;
  let cheer = 0;
  let riding = false;
  let paused = false;
  const timers = new Set();

  /* ---------- tæller og mærkater ---------- */

  const hero = createHero(ctx);
  const big = counter(0);
  big.node.id = 'hero-total';
  hero.node.prepend(big.node);

  /* ---------- rumrejsen ---------- */

  const stage = el('div', { id: 'journey', class: 'journey__stage' });
  // Rejsekortet under scenen: rejsen selv fylder det og viser det kun på smalle skærme.
  const map = el('div', { class: 'journey__map', hidden: true });
  const remaining = el('p', { id: 'remaining', class: 'journey__remaining' });
  const prizeText = el('span', { class: 'home-prize__text' });
  const prize = el('button', { type: 'button', class: 'btn prize', onClick: () => openPrize(ctx) }, ['🎁 ', prizeText]);
  const ride = el('button', { type: 'button', class: 'btn btn--ghost journey__ride', hidden: true, onClick: rideAlong }, RIDE_LABEL);
  const addButton = el('button', { type: 'button', class: 'btn btn--primary', onClick: () => add.focus(motion()) }, '＋ Ny bog læst');
  const actions = el('div', { class: 'journey__actions journey__actions--solo' }, [addButton, prize, ride]);
  const journeySection = el('section', { class: 'journey', 'aria-label': 'Rumrejsen' }, [
    stage,
    map,
    el('div', { class: 'journey__bar' }, [remaining, actions])
  ]);

  let journey = null;

  // Et lille legetøjs-øjeblik: tryk på raketten, og den giver den gas.
  function onRocketTap() {
    journey?.boost();
    ctx.fx.whoosh();
    journey?.say(CHEERS[cheer++ % CHEERS.length]);
  }

  // entrance: første gang flyver raketten fra start til sin plads; ellers står den, hvor den skal.
  function startJourney({ entrance }) {
    const fly = entrance && motion();
    let created = null;
    created = createJourney(stage, {
      share: fly ? 0 : shareOf(total),
      marks: journeyMarks(total),
      startLabel: 'Start',
      goalLabel: 'Præmien',
      mode: ctx.journeyMode(),
      reducedMotion: ctx.reducedMotion(),
      still: ctx.still,
      mapContainer: map,
      onRocketTap,
      // "Flyv med" vises kun, når en tur kan lade sig gøre — og forsvinder, hvis 3D må give op.
      onRideChange: (canRide) => {
        if (created && journey === created) showRide(canRide);
      }
    });
    journey = created;
    created.setPaused(paused);
    created.ready.then(() => {
      if (journey !== created) return;
      // Kom der flere sider imens, flyver den bare videre til det nyeste tal.
      if (fly) created.setShare(shareOf(total), { animate: true });
    });
  }

  // Uden "Flyv med" (2D-banen) får præmie-knappen hele rækken på telefonen.
  function showRide(visible) {
    ride.hidden = !visible;
    actions.classList.toggle('journey__actions--solo', !visible);
  }

  // Under turen hedder knappen "Stop turen" og stopper den; Esc gør det samme. Det er den samme
  // knap hele vejen, så fokus bliver siddende, og tastaturet står samme sted, når turen er forbi.
  // Turen står stille, mens forsiden er skjult, og fortsætter, når man kommer tilbage.
  async function rideAlong() {
    if (riding) {
      journey?.stopRide();
      return;
    }
    if (!journey?.canRide()) return;
    riding = true;
    ride.textContent = STOP_LABEL;
    // Mærket fortæller update.js, at siden ikke må genindlæses lige nu: et barn er på tur.
    ride.dataset.riding = 'true';
    document.addEventListener('keydown', onRideKey);
    try {
      await journey.ride();
    } finally {
      riding = false;
      delete ride.dataset.riding;
      document.removeEventListener('keydown', onRideKey);
      ride.textContent = RIDE_LABEL;
    }
  }

  // Esc stopper turen — men står der et ark åbent, er det arket, Esc skal lukke.
  function onRideKey(event) {
    if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    journey?.stopRide();
  }

  const unsubscribe = ctx.prefs.subscribe(key => {
    if (key !== 'journeyMode') return;
    journey?.destroy();
    showRide(false);
    startJourney({ entrance: false });
  });

  /* ---------- familien, ny bog og logbog ---------- */

  const people = createPeople(ctx, { animate: motion });
  const add = createAddCard(ctx, { afterAdd: () => journeySection.scrollIntoView({ behavior: scrollBehavior(), block: 'center' }) });
  const log = createLog(ctx);

  root.replaceChildren(hero.node, journeySection, people.node, el('section', { class: 'deck' }, [add.node, log.node]));

  /* ---------- tegn ---------- */

  let remainingSignature = '';
  let prizeSignature = null;

  function paintRemaining() {
    const left = remainingPages(total);
    if (left === remainingSignature) return;
    remainingSignature = left;
    remaining.replaceChildren(...(left == null ? ['Målet er nået — præmien er jeres!'] : [el('b', {}, left), ' tilbage til præmien']));
  }

  function paintPrize() {
    if (state.prize === prizeSignature) return;
    prizeSignature = state.prize;
    prizeText.textContent = state.prize || 'Vælg præmien';
    prize.setAttribute('aria-label', state.prize ? `Præmien: ${state.prize}. Tryk for at ændre den` : 'Vælg familiens præmie');
  }

  function paint(change) {
    hero.update(state, total);
    paintRemaining();
    paintPrize();
    journey?.setMarks(journeyMarks(total));
    people.update(state);
    add.update(state);
    log.update(state, change);
  }

  function later(task, delay) {
    const timer = setTimeout(() => {
      timers.delete(timer);
      task();
    }, delay);
    timers.add(timer);
  }

  // Siderne har ændret sig: op = raketten letter, ned = den glider stille tilbage.
  function launch(change) {
    const plan = launchPlan(change, { hidden: document.hidden });
    if (!plan) return;
    if (plan.boost) journey?.boost();
    if (plan.say) journey?.say(plan.say);
    journey?.setShare(plan.share, { animate: true });
    big.set(plan.total, { animate: motion() });
    if (plan.whoosh) ctx.fx.whoosh();
    if (plan.burst) later(() => ctx.fx.burst(plan.burst), BURST_DELAY);
  }

  // Første visning: tælleren ruller op fra 0, og raketten flyver ud fra start. Tal og kort kommer
  // først; rejsen starter sin 3D-scene, når siden har fået sit første billede.
  paint({ added: [] });
  if (motion()) requestAnimationFrame(() => big.set(total));
  else big.set(total, { animate: false });
  startJourney({ entrance: true });

  return {
    update(nextState, change = {}) {
      state = nextState;
      total = familyStats(state).total;
      if (change.totalAfter !== change.totalBefore) launch(change);
      paint(change);
    },
    show() {
      paused = false;
      journey?.setPaused(false);
    },
    hide() {
      paused = true;
      journey?.setPaused(true);
    },
    celebrate(kind, share) {
      journey?.celebrate(kind, share);
    },
    // Til en eventuel oprydning (bruges ikke af skallen i dag).
    destroy() {
      unsubscribe();
      document.removeEventListener('keydown', onRideKey);
      for (const timer of timers) clearTimeout(timer);
      journey?.destroy();
    }
  };
}
