// Fejringerne: de øjeblikke, der får børnene til at læse én bog mere.
//
// main.js kalder handle(change, state) efter hver ændring. Drejebogen (celebrate-plan.js)
// bestemmer, hvad der skal fejres; denne fil viser det én ting ad gangen, så intet overlapper,
// og intet andet end selve præmien stopper appen. Her gemmes intet: main.js husker, hvad
// enheden allerede har fejret, og change.achievements er allerede sorteret.
import { el } from './dom.js';
import { createFx } from './fx.js';
import {
  badgeToast, goalCard, medalSpotlight, milestoneBanner, moreToast, openPrizeCard, prizeHeadline, rankSpotlight, rankToast
} from './celebrate-acts.js';
import { actText, capQueue, confettiRain, MAX_QUEUE, planCelebrations, withSpotlights } from './celebrate-plan.js';

export { actText, capQueue, planCelebrations } from './celebrate-plan.js';

// Raketten på forsiden flyver først, når siderne er blevet flere; så kommer festen.
export const ROCKET_WAIT = 1600;
export const GAP = 400;
// Nyheden ligger selv i beskedfeltet i 5 s; den får et kort øjeblik alene, før næste akt.
export const NEWS_SLOT = 1200;
export const DURATIONS = { spotlight: 2800, badge: 4000, rank: 4000, goal: 8000, milestone: 7000, more: 5000 };
// Præmien: så længe står scenen med fyrværkeri og overskrift alene, før præmiekortet kommer.
export const PRIZE_INTRO = 3200;
// Låget ryger af gaven så længe efter, at kortet er rejst (skal passe med .party-gift__lid i css).
const GIFT_OPENS = 1100;
const LEAVE = 260;
const SPOT_LEAVE = 450;
const NOTICE_ROOM = 12;

const MILESTONE_RAIN = { duration: 3000, waves: 6, columns: 3, count: 36 };
const PRIZE_RAIN = { duration: PRIZE_INTRO, waves: 8, columns: 4, count: 70, top: .18 };
const CARD_RAIN = { duration: 1800, waves: 4, columns: 3, count: 34, top: .16 };

export function createCelebrations(ctx) {
  const live = el('div', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  const layer = el('div', { class: 'party-layer' }, live);
  document.body.append(layer);
  keepClearOfNotice(layer);

  const queue = [];
  let busy = false;      // true fra første akt er sat i gang, til køen er tom igen
  let current = null;    // { kind, dismiss }
  let pause = 0;

  const calm = () => Boolean(ctx.still || ctx.reducedMotion?.());
  const avatars = () => Object.fromEntries(Object.entries(ctx.state?.()?.profiles || {}).map(([id, profile]) => [id, profile?.avatar || '']));

  function wait(ms, then) {
    clearTimeout(pause);
    pause = setTimeout(then, ms);
  }

  function enqueue(acts, { local = true, delay = 0 } = {}) {
    if (!Array.isArray(acts) || !acts.length) return;
    queue.push(...withSpotlights(acts).map(act => ({ act, local })));
    const capped = capQueue(queue, MAX_QUEUE, entry => entry.act.kind);
    queue.splice(0, queue.length, ...capped);
    if (busy) return;
    busy = true;
    wait(delay, next);
  }

  function next() {
    // En tablet, der ligger med skærmen slukket, skal ikke fejre for tomme vægge: vent til nogen kigger.
    if (document.hidden) {
      document.addEventListener('visibilitychange', next, { once: true });
      return;
    }
    const entry = queue.shift();
    if (!entry) {
      busy = false;
      return;
    }
    try {
      present(entry);
    } catch (error) {
      // Én fejlslagen fejring må aldrig holde resten af køen tilbage.
      console.error('En fejring kunne ikke vises:', error);
      current = null;
      wait(GAP, next);
    }
  }

  function finished() {
    current = null;
    wait(GAP, next);
  }

  // Fyrværkeri i rumrejsen på forsiden. Scenen er pynt: fejler den, skal festen herovre fortsætte.
  function cheer(kind, share) {
    try {
      ctx.stage?.celebrate?.(kind, share);
    } catch (error) {
      console.error('Rumrejsen kunne ikke fejre med:', error);
    }
  }

  function say(act) {
    live.textContent = actText(act);
  }

  // Lægger et akt-element på scenen og fjerner det igen efter duration eller ved tryk/Esc.
  // onGone rydder op efter aktens egne timere (fx konfetti-regn, der ikke er færdig).
  function stage(node, kind, duration, { leave = LEAVE, onGone = () => {} } = {}) {
    if (calm()) node.classList.add('party-calm');
    layer.append(node);
    let timer = 0;
    let gone = false;
    const dismiss = () => {
      if (gone) return;
      gone = true;
      clearTimeout(timer);
      onGone();
      const done = () => { node.remove(); finished(); };
      if (calm()) return done();
      node.classList.add('party-leave');
      setTimeout(done, leave);
      return undefined;
    };
    timer = setTimeout(dismiss, duration);
    current = { kind, dismiss };
    return dismiss;
  }

  // Skyder konfetti-regnens udbrud af på det givne lærred; giver en funktion, der stopper resten.
  function rain(burst, plan, delay = 0) {
    const timers = confettiRain(plan).map(({ at, x, y, count }) => setTimeout(() => burst?.(count, { x, y }), delay + at));
    return () => timers.forEach(clearTimeout);
  }

  function present({ act, local }) {
    const fx = ctx.fx || {};
    if (act.kind === 'news') {
      ctx.announce?.(act.text);
      current = { kind: 'news', dismiss() {} };
      wait(NEWS_SLOT, finished);
      return;
    }
    if (act.kind === 'prize') return presentPrize(act);
    say(act);
    let dismiss = () => {};
    const onPress = () => dismiss();
    // Rampelyset er bevægelse fra ende til anden; uden bevægelse er den stille toast bedre.
    const spot = act.spotlight && !calm();
    if (act.kind === 'badge') {
      dismiss = spot
        ? stage(medalSpotlight(act, { onPress }), 'badge', DURATIONS.spotlight, { leave: SPOT_LEAVE })
        : stage(badgeToast(act, { onPress }), 'badge', DURATIONS.badge);
      fx.pling?.();
    } else if (act.kind === 'rank') {
      dismiss = spot
        ? stage(rankSpotlight(act, { onPress }), 'rank', DURATIONS.spotlight, { leave: SPOT_LEAVE })
        : stage(rankToast(act, { onPress }), 'rank', DURATIONS.rank);
      if (local) fx.fanfare?.(false);
      else fx.pling?.();
    } else if (act.kind === 'goal') {
      dismiss = stage(goalCard(act, { onClose: onPress }), 'goal', DURATIONS.goal);
      fx.fanfare?.(false);
    } else if (act.kind === 'milestone') {
      const stop = rain(fx.burst, { ...MILESTONE_RAIN, count: local ? MILESTONE_RAIN.count : 24 });
      dismiss = stage(milestoneBanner(act, { avatars: avatars(), onPress }), 'milestone', DURATIONS.milestone, { onGone: stop });
      fx.fanfare?.(false);
      cheer('milestone', act.mark / 100);
    } else if (act.kind === 'more') {
      dismiss = stage(moreToast(act, { onPress: () => { dismiss(); ctx.navigate?.('stats'); } }), 'more', DURATIONS.more);
    } else {
      finished();
    }
  }

  // Familiens største øjeblik i tre trin: først fyrværkeri og raketten, der lander (ingen kort,
  // ingen mørk baggrund); så rejser præmiekortet sig; og kortets eget lærred tager over med
  // konfettien, fordi dialogen ligger oven på sidens lærred.
  function presentPrize(act) {
    const fx = ctx.fx || {};
    say(act);
    fx.fanfare?.(true);
    cheer('goal');
    if (calm()) return openCard(act);
    const headline = prizeHeadline();
    layer.append(headline);
    fx.burst?.(260, { x: .5, y: .35 });
    const stop = rain(fx.burst, PRIZE_RAIN);
    const timer = setTimeout(reveal, PRIZE_INTRO);
    // Esc eller et nyt akt-kald springer direkte til kortet.
    current = { kind: 'prize', dismiss: reveal };
    function reveal() {
      clearTimeout(timer);
      stop();
      headline.remove();
      openCard(act);
    }
    return undefined;
  }

  function openCard(act) {
    const fx = ctx.fx || {};
    let stop = () => {};
    current = { kind: 'prize', dismiss() {} };
    const card = openPrizeCard(act, {
      avatars: avatars(),
      calm: calm(),
      onCelebrate: () => {
        fx.fanfare?.(true);
        stop();
        stop = rain(inner.burst, CARD_RAIN);
      },
      onClose: () => {
        stop();
        finished();
      }
    });
    // Lyden kommer fra appens egen fx (den kender "slå lyd fra"); dette lærred laver kun konfetti.
    const inner = createFx({ canvas: card.canvas, isMuted: () => true, reducedMotion: calm });
    // Konfettien springer ud, idet låget på gaven ryger af (se .party-gift__lid i css).
    stop = rain(inner.burst, { ...CARD_RAIN, duration: 1200, waves: 3 }, GIFT_OPENS);
  }

  // Esc fjerner den aktuelle fejring — men lukker et åbent ark, er det arkets tur.
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !current) return;
    if (document.querySelector('dialog[open]')) return;
    current.dismiss();
  });

  return {
    handle(change, state) {
      const acts = planCelebrations(change, state);
      const grew = Number(change?.totalAfter) > Number(change?.totalBefore);
      enqueue(acts, { local: Boolean(change?.local), delay: grew && !calm() ? ROCKET_WAIT : 0 });
    },
    // local: false gør fejringen en anelse roligere (den kom fra en anden enhed).
    show(acts, { local = true } = {}) {
      enqueue(acts, { local });
    },
    layer
  };
}

// Toasts og rampelys lægger sig over beskeden nederst ("… er tilføjet · Fortryd") i stedet for
// oven på den: laget får beskedens faktiske højde at vide, også når den brækker over to linjer.
function keepClearOfNotice(layer) {
  const notice = document.getElementById('notice');
  if (!notice || typeof ResizeObserver !== 'function') return;
  new ResizeObserver(() => {
    const height = notice.offsetHeight;
    layer.style.setProperty('--party-lift', height ? `${height + NOTICE_ROOM}px` : '0px');
  }).observe(notice);
}
