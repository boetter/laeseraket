// Fejringerne: de øjeblikke, der får børnene til at læse én bog mere.
//
// main.js kalder handle(change, state) efter hver ændring. Drejebogen (celebrate-plan.js)
// bestemmer, hvad der skal fejres; denne fil viser det én ting ad gangen, så intet overlapper,
// og intet andet end selve præmien stopper appen. Her gemmes intet: main.js husker, hvad
// enheden allerede har fejret, og change.achievements er allerede sorteret.
import { el } from './dom.js';
import { badgeToast, goalCard, milestoneBanner, moreToast, openPrizeSheet, rankToast } from './celebrate-acts.js';
import { actText, capQueue, MAX_QUEUE, planCelebrations } from './celebrate-plan.js';

export { actText, capQueue, planCelebrations } from './celebrate-plan.js';

// Raketten på forsiden flyver først, når siderne er blevet flere; så kommer festen.
export const ROCKET_WAIT = 1600;
export const GAP = 400;
// Nyheden ligger selv i beskedfeltet i 5 s; den får et kort øjeblik alene, før næste akt.
export const NEWS_SLOT = 1200;
export const DURATIONS = { badge: 4500, rank: 5000, goal: 8000, milestone: 7000, more: 5000 };
const LEAVE = 260;

export function createCelebrations(ctx) {
  const live = el('div', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  const layer = el('div', { class: 'party-layer' }, live);
  document.body.append(layer);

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
    queue.push(...acts.map(act => ({ act, local })));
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

  function say(act) {
    live.textContent = actText(act);
  }

  // Lægger et akt-element på scenen og fjerner det igen efter duration eller ved tryk/Esc.
  function stage(node, kind, duration) {
    if (calm()) node.classList.add('party-calm');
    layer.append(node);
    let timer = 0;
    let gone = false;
    const dismiss = () => {
      if (gone) return;
      gone = true;
      clearTimeout(timer);
      const done = () => { node.remove(); finished(); };
      if (calm()) return done();
      node.classList.add('party-leave');
      setTimeout(done, LEAVE);
      return undefined;
    };
    timer = setTimeout(dismiss, duration);
    current = { kind, dismiss };
    return dismiss;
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
    if (act.kind === 'badge') {
      dismiss = stage(badgeToast(act, { onPress }), 'badge', DURATIONS.badge);
      fx.pling?.();
    } else if (act.kind === 'rank') {
      dismiss = stage(rankToast(act, { onPress }), 'rank', DURATIONS.rank);
      if (local) fx.fanfare?.(false);
      else fx.pling?.();
      fx.burst?.(40, { x: .5, y: .8 });
    } else if (act.kind === 'goal') {
      dismiss = stage(goalCard(act, { onClose: onPress }), 'goal', DURATIONS.goal);
      fx.fanfare?.(false);
      fx.burst?.(local ? 160 : 100);
    } else if (act.kind === 'milestone') {
      dismiss = stage(milestoneBanner(act, { avatars: avatars(), onPress }), 'milestone', DURATIONS.milestone);
      fx.fanfare?.(false);
      fx.burst?.(local ? 220 : 160, { x: .5, y: .25 });
      ctx.stage?.celebrate?.('milestone', act.mark / 100);
    } else if (act.kind === 'more') {
      dismiss = stage(moreToast(act, { onPress: () => { dismiss(); ctx.navigate?.('stats'); } }), 'more', DURATIONS.more);
    } else {
      finished();
    }
  }

  function presentPrize(act) {
    const fx = ctx.fx || {};
    current = { kind: 'prize', dismiss() {} };
    openPrizeSheet(act, {
      onCelebrate: () => fx.burst?.(320),
      onClose: finished
    });
    fx.fanfare?.(true);
    fx.burst?.(320);
    ctx.stage?.celebrate?.('goal');
  }

  // Esc fjerner den aktuelle fejring — men lukker et åbent ark, er det arkets tur.
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !current || current.kind === 'prize') return;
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
