// Fejringerne: de øjeblikke, der får børnene til at læse én bog mere.
//
// main.js kalder handle(change, state) efter hver ændring. Drejebogen (celebrate-plan.js)
// bestemmer, hvad der skal fejres; denne fil viser det én ting ad gangen, så intet overlapper,
// og intet andet end selve præmien stopper appen.
//
// En bedrift fejres kun, så længe den holder: trykker barnet "Fortryd", trækkes de fejringer,
// bogen gav, tilbage — både dem i køen og den, der står på skærmen. Det, der står i kø, huskes
// i indstillingen 'owed', så en lukket fane ikke mister festen; main.js kalder resume(), når
// siden er faldet til, og så kommer den.
import { achievementKeys } from '../derive.js';
import { el } from './dom.js';
import { createFx } from './fx.js';
import {
  badgeToast, goalCard, medalSpotlight, milestoneBanner, moreToast, openPrizeCard, prizeHeadline, rankSpotlight, rankToast
} from './celebrate-acts.js';
import {
  actKeys, actMarks, actText, capQueue, confettiRain, MAX_QUEUE, owedAchievements, owedKeys, planCelebrations, reviseAct, withSpotlights
} from './celebrate-plan.js';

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

  const queue = [];      // { act, local, fixed } — fixed: vist med show(), som det er
  let busy = false;      // true fra første akt er sat i gang, til køen er tom igen
  let current = null;    // { kind, entry, dismiss, withdraw?, suspend? }
  let pause = 0;
  let held = false;      // køen venter på, at et ark bliver lukket
  // Det, enheden skyldte at fejre, da siden sidst blev lukket — indtil resume() har sat det i kø.
  let pending = readOwed(ctx.prefs?.get?.('owed'));
  let savedOwed = JSON.stringify(pending);

  const calm = () => Boolean(ctx.still || ctx.reducedMotion?.());
  const avatars = () => Object.fromEntries(Object.entries(ctx.state?.()?.profiles || {}).map(([id, profile]) => [id, profile?.avatar || '']));
  // Et åbent ark (ikke præmiekortet, som er køens eget): en fejring bag arkets mørke baggrund
  // ser ingen, så køen venter.
  const sheetOpen = () => Boolean(document.querySelector('dialog[open]:not(.party-prize)'));

  function wait(ms, then) {
    clearTimeout(pause);
    pause = setTimeout(then, ms);
  }

  function saveOwed() {
    if (!ctx.prefs) return;
    const owed = owedKeys(queue.filter(entry => !entry.fixed), pending || {});
    const text = JSON.stringify(owed);
    if (text === savedOwed) return;
    savedOwed = text;
    ctx.prefs.set('owed', owed);
  }

  // Trækker de fejringer tilbage, hvis bedrift ikke længere holder: dem i køen i stilhed, den på
  // skærmen med det samme. En milepæl kan blive til en lavere, der stadig holder.
  function revise(state = ctx.state?.()) {
    if (!state) return;
    const holding = achievementKeys(state);
    const kept = [];
    for (const entry of queue) {
      const act = entry.fixed ? entry.act : reviseAct(entry.act, holding, state);
      if (act) kept.push(act === entry.act ? entry : { ...entry, act });
    }
    queue.splice(0, queue.length, ...kept);
    const showing = current?.withdraw && !current.entry?.fixed ? current : null;
    if (showing) {
      const act = reviseAct(showing.entry.act, holding, state);
      if (!act) withdraw(showing);
      else if (act !== showing.entry.act && ['milestone', 'prize'].includes(act.kind)) {
        withdraw(showing);
        queue.unshift({ ...showing.entry, act });
      }
    }
    saveOwed();
  }

  function withdraw(showing) {
    const run = showing.withdraw;
    showing.withdraw = null;
    showing.suspend = null;
    run();
  }

  function enqueue(acts, { local = true, delay = 0, fixed = false } = {}) {
    if (!Array.isArray(acts) || !acts.length) return;
    queue.push(...withSpotlights(acts).map(act => ({ act, local, fixed })));
    const capped = capQueue(queue, MAX_QUEUE, entry => entry.act.kind);
    queue.splice(0, queue.length, ...capped);
    saveOwed();
    if (busy) return;
    busy = true;
    wait(delay, next);
  }

  function next() {
    if (current) return;
    // En tablet, der ligger med skærmen slukket, skal ikke fejre for tomme vægge: vent til nogen kigger.
    if (document.hidden) {
      document.addEventListener('visibilitychange', next, { once: true });
      return;
    }
    if (sheetOpen()) {
      held = true;
      return;
    }
    // Lige før en akt vises: holder den stadig?
    revise();
    const entry = queue.shift();
    saveOwed();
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

  // Den gamle udgave af appen husker viste milepæle i selve tilstanden (state.celebrated) og
  // fejrer dem så ikke igen. De skrives først, når milepælen faktisk er vist.
  function remember(act) {
    try {
      const state = ctx.state?.();
      if (!state) return;
      const marks = actMarks(act, achievementKeys(state));
      const known = Array.isArray(state.celebrated) ? state.celebrated : [];
      if (marks.some(mark => !known.includes(mark))) ctx.actions?.markCelebrated?.(marks);
    } catch (error) {
      console.error('Milepælen kunne ikke huskes:', error);
    }
  }

  function say(act) {
    live.textContent = actText(act);
  }

  // Lægger et akt-element på scenen og fjerner det igen efter duration eller ved tryk/Esc.
  // onGone rydder op efter aktens egne timere (fx konfetti-regn, der ikke er færdig).
  // Åbnes et ark ovenpå, tages akten af scenen og vises forfra, når arket er lukket.
  function stage(node, kind, duration, entry, { leave = LEAVE, onGone = () => {} } = {}) {
    if (calm()) node.classList.add('party-calm');
    layer.append(node);
    let timer = 0;
    let gone = false;
    const takeDown = () => {
      if (gone) return false;
      gone = true;
      clearTimeout(timer);
      onGone();
      return true;
    };
    const dismiss = () => {
      if (!takeDown()) return undefined;
      const done = () => { node.remove(); finished(); };
      if (calm()) return done();
      node.classList.add('party-leave');
      setTimeout(done, leave);
      return undefined;
    };
    const suspend = () => {
      if (!takeDown()) return;
      node.remove();
      current = null;
      queue.unshift(entry);
      saveOwed();
      next();
    };
    timer = setTimeout(dismiss, duration);
    current = { kind, entry, dismiss, withdraw: dismiss, suspend };
    return dismiss;
  }

  // Skyder konfetti-regnens udbrud af på det givne lærred; giver en funktion, der stopper resten.
  function rain(burst, plan, delay = 0) {
    const timers = confettiRain(plan).map(({ at, x, y, count }) => setTimeout(() => burst?.(count, { x, y }), delay + at));
    return () => timers.forEach(clearTimeout);
  }

  function present(entry) {
    const { act, local } = entry;
    const fx = ctx.fx || {};
    if (act.kind === 'news') {
      // Høflig: et "Fortryd" i beskedfeltet bliver stående, og nyheden kommer bagefter.
      const unsay = ctx.announce?.(act.text, { polite: true });
      current = { kind: 'news', entry, dismiss() {}, withdraw: () => unsay?.() };
      wait(NEWS_SLOT, finished);
      return;
    }
    if (act.kind === 'prize') return presentPrize(entry);
    say(act);
    let dismiss = () => {};
    const onPress = () => dismiss();
    // Rampelyset er bevægelse fra ende til anden; uden bevægelse er den stille toast bedre.
    const spot = act.spotlight && !calm();
    if (act.kind === 'badge') {
      dismiss = spot
        ? stage(medalSpotlight(act, { onPress }), 'badge', DURATIONS.spotlight, entry, { leave: SPOT_LEAVE })
        : stage(badgeToast(act, { onPress }), 'badge', DURATIONS.badge, entry);
      fx.pling?.();
    } else if (act.kind === 'rank') {
      dismiss = spot
        ? stage(rankSpotlight(act, { onPress }), 'rank', DURATIONS.spotlight, entry, { leave: SPOT_LEAVE })
        : stage(rankToast(act, { onPress }), 'rank', DURATIONS.rank, entry);
      if (local) fx.fanfare?.(false);
      else fx.pling?.();
    } else if (act.kind === 'goal') {
      dismiss = stage(goalCard(act, { onClose: onPress }), 'goal', DURATIONS.goal, entry);
      fx.fanfare?.(false);
    } else if (act.kind === 'milestone') {
      const stop = rain(fx.burst, { ...MILESTONE_RAIN, count: local ? MILESTONE_RAIN.count : 24 });
      dismiss = stage(milestoneBanner(act, { avatars: avatars(), onPress }), 'milestone', DURATIONS.milestone, entry, { onGone: stop });
      fx.fanfare?.(false);
      cheer('milestone', act.mark / 100);
      remember(act);
    } else if (act.kind === 'more') {
      dismiss = stage(moreToast(act, { onPress: () => { dismiss(); ctx.navigate?.('stats'); } }), 'more', DURATIONS.more, entry);
    } else {
      finished();
    }
  }

  // Familiens største øjeblik i tre trin: først fyrværkeri og raketten, der lander (ingen kort,
  // ingen mørk baggrund); så rejser præmiekortet sig; og kortets eget lærred tager over med
  // konfettien, fordi dialogen ligger oven på sidens lærred.
  function presentPrize(entry) {
    const { act } = entry;
    const fx = ctx.fx || {};
    say(act);
    fx.fanfare?.(true);
    cheer('goal');
    if (calm()) {
      openCard(entry);
      remember(act);
      return undefined;
    }
    const headline = prizeHeadline();
    layer.append(headline);
    fx.burst?.(260, { x: .5, y: .35 });
    const stop = rain(fx.burst, PRIZE_RAIN);
    const timer = setTimeout(reveal, PRIZE_INTRO);
    let gone = false;
    const takeDown = () => {
      if (gone) return false;
      gone = true;
      clearTimeout(timer);
      stop();
      headline.remove();
      return true;
    };
    function reveal() {
      if (takeDown()) openCard(entry);
    }
    // Esc eller et nyt akt-kald springer direkte til kortet. Holder præmien ikke længere,
    // forsvinder overskriften igen; står kortet først fremme, er det brugerens at lukke.
    current = {
      kind: 'prize',
      entry,
      dismiss: reveal,
      withdraw: () => { if (takeDown()) finished(); },
      suspend: () => {
        if (!takeDown()) return;
        current = null;
        queue.unshift(entry);
        saveOwed();
        next();
      }
    };
    remember(act);
    return undefined;
  }

  // Kortet trækkes aldrig tilbage: står det først fremme, er det brugerens at lukke.
  function openCard(entry) {
    const { act } = entry;
    const fx = ctx.fx || {};
    let stop = () => {};
    current = { kind: 'prize', entry, dismiss() {} };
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

  // Et ark, der åbnes midt i en fejring, tager den af scenen; når arket er væk igen, går køen videre.
  // close bobler ikke, men kan fanges på vejen ned (capture). Et ark, der fjernes uden at blive
  // lukket, opdager observatøren — køen må aldrig blive stående og vente for evigt.
  const release = () => {
    if (!held || sheetOpen()) return;
    held = false;
    wait(GAP, next);
  };
  new MutationObserver(() => {
    if (sheetOpen()) current?.suspend?.();
    else release();
  }).observe(document.body, { childList: true });
  document.addEventListener('close', release, true);

  return {
    handle(change, state) {
      revise(state);
      const acts = planCelebrations(change, state);
      const grew = Number(change?.totalAfter) > Number(change?.totalBefore);
      enqueue(acts, { local: Boolean(change?.local), delay: grew && !calm() ? ROCKET_WAIT : 0 });
    },
    // Det, enheden skyldte at fejre, da den sidst var åben: det, der stadig holder, kommer i kø
    // (enhedens egne bedrifter først); resten er glemt. Kaldes én gang, når siden er faldet til.
    resume() {
      if (!pending) return;
      const owed = pending;
      pending = null;
      const state = ctx.state?.();
      if (state) {
        const queued = new Set([...queue, current?.entry].filter(Boolean).flatMap(entry => actKeys(entry.act)));
        const left = Object.fromEntries(Object.entries(owed).filter(([key]) => !queued.has(key)));
        for (const { local, achievements } of owedAchievements(left, achievementKeys(state))) {
          enqueue(planCelebrations({ local, news: true, added: [], removed: [], achievements }, state), { local, delay: GAP });
        }
      }
      saveOwed();
    },
    // Viser akterne, som de er (prøvebænken). local: false gør fejringen en anelse roligere.
    show(acts, { local = true } = {}) {
      enqueue(acts, { local, fixed: true });
    },
    layer
  };
}

// Indstillingen 'owed' kan være skrevet af en anden udgave: kun { nøgle: sand/falsk } tæller.
function readOwed(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([key]) => typeof key === 'string').map(([key, local]) => [key, Boolean(local)]));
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
