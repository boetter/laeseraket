// Fejringerne: de øjeblikke, der får børnene til at læse én bog mere.
//
// main.js kalder handle(change, state) efter hver ændring. Drejebogen (celebrate-plan.js)
// bestemmer, hvad der skal fejres; denne fil viser det én ting ad gangen, så intet overlapper,
// og intet andet end selve præmien stopper appen.
//
// En bedrift fejres kun, så længe den holder: trykker barnet "Fortryd", trækkes de fejringer,
// bogen gav, tilbage — både dem i køen og den, der står på skærmen. Det, der står i kø (og
// præmien, til familien har lukket kortet), huskes i indstillingen 'owed', så en lukket fane ikke
// mister festen; main.js kalder resume(), når siden er faldet til, og så kommer den.
import { achievementKeys } from '../derive.js';
import { el } from './dom.js';
import { createFx } from './fx.js';
import {
  badgeToast, goalCard, medalSpotlight, milestoneBanner, moreToast, openPrizeCard, prizeHeadline, rankSpotlight, rankToast
} from './celebrate-acts.js';
import {
  actKeys, actMarks, actText, capQueue, confettiRain, MAX_QUEUE, owedAchievements, owedKeys, planCelebrations, replanQueue, reviseAct,
  withSpotlights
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
// Så længe efter, at kortet er rejst, lukker Esc det ikke: gaven skal nå at blive pakket ud (låget
// er 0,8 s om at ryge af). Uden bevægelse står præmien der med det samme, og et sekund er nok.
const CARD_GRACE = GIFT_OPENS + 800;
const CARD_GRACE_CALM = 1000;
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

  // Det, der venter, skyldes. Præmien skyldes desuden, til familien har lukket kortet: mister siden
  // overskriften eller kortet (genindlæsning, lukket fane), kommer præmien igen. De andre akter
  // skyldes ikke længere, når de først er gået i gang.
  function saveOwed() {
    if (!ctx.prefs) return;
    const prize = current?.kind === 'prize' && current.entry && !current.entry.done ? [current.entry] : [];
    const owed = owedKeys([...prize, ...queue].filter(entry => !entry.fixed), pending || {});
    const text = JSON.stringify(owed);
    if (text === savedOwed) return;
    savedOwed = text;
    ctx.prefs.set('owed', owed);
  }

  // Trækker de fejringer tilbage, hvis bedrift ikke længere holder: dem i køen i stilhed, den på
  // skærmen med det samme. En milepæl eller rang kan blive til en lavere, der stadig holder.
  // Er noget trukket tilbage eller skrevet om, planlægges resten af køen forfra (replanQueue), så
  // det, der stadig skyldes, vises, som var det planlagt alene. En akt, der er vist, er fejret.
  function revise(state = ctx.state?.()) {
    shownElsewhere();
    if (!state) return;
    const holding = achievementKeys(state);
    let changed = false;
    const kept = [];
    for (const entry of queue) {
      const act = entry.fixed ? entry.act : reviseAct(entry.act, holding, state);
      if (act !== entry.act && entry.act.kind !== 'news') changed = true;
      if (act) kept.push(act === entry.act ? entry : { ...entry, act });
    }
    const showing = current?.withdraw && !current.entry?.fixed && !current.entry?.done ? current : null;
    let first = null;
    if (showing) {
      const act = reviseAct(showing.entry.act, holding, state);
      if (act !== showing.entry.act) changed = true;
      if (!act) withdraw(showing);
      else if (act !== showing.entry.act && ['milestone', 'prize', 'rank'].includes(act.kind)) {
        withdraw(showing);
        first = { ...showing.entry, act };
      }
    }
    const rest = changed ? capQueue(replanQueue(kept, holding, state), MAX_QUEUE, entry => entry.act.kind) : kept;
    queue.splice(0, queue.length, ...(first ? [first] : []), ...rest);
    saveOwed();
  }

  // En anden fane på enheden (fx en, der lå i baggrunden) har vist en fest, der også står i kø her:
  // den har gemt et 'owed' uden aktens nøgler. Så er festen holdt, og den vises ikke to gange.
  // Har ingen anden fane skrevet siden, er det gemte vores eget, og intet røres.
  // Kaldes, før køen ændres og gemmes (og før en akt vises): ellers ville en fane i baggrunden,
  // der får en ny bedrift i kø, skrive den holdte fest tilbage i 'owed' — og præmiekortet, familien
  // har lukket i en anden fane, kom igen.
  function shownElsewhere() {
    const stored = ctx.prefs?.get?.('owed');
    if (!stored || typeof stored !== 'object' || JSON.stringify(stored) === savedOwed) return;
    const owes = entry => entry.fixed || !actKeys(entry.act).length || actKeys(entry.act).some(key => Object.hasOwn(stored, key));
    if (queue.every(owes)) return;
    queue.splice(0, queue.length, ...queue.filter(owes));
    savedOwed = JSON.stringify(stored);
  }

  function withdraw(showing) {
    const run = showing.withdraw;
    showing.withdraw = null;
    showing.suspend = null;
    run();
  }

  function enqueue(acts, { local = true, delay = 0, fixed = false } = {}) {
    if (!Array.isArray(acts) || !acts.length) return;
    shownElsewhere();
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
    // Lige før en akt vises: er den allerede vist i en anden fane — og holder den stadig?
    revise();
    const entry = queue.shift();
    if (!entry) {
      saveOwed();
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
    // Først nu: præmien, der er gået i gang, skal stå i det gemte, uden et øjeblik at have været væk.
    saveOwed();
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

  // Akten er vist til ende eller lukket af barnet (præmien: familien har lukket kortet): nu er
  // bedriften fejret og skyldes ikke længere — heller ikke i de få øjeblikke, akten glider ud.
  function settle(entry) {
    entry.done = true;
    remember(entry.act);
    saveOwed();
  }

  // Den gamle udgave af appen husker viste milepæle i selve tilstanden (state.celebrated) og
  // fejrer dem så ikke igen. De skrives først, når milepælen er vist — aldrig for en, der blev
  // trukket tilbage, for så ville den gamle udgave springe festen over, når den nås for alvor.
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
    const withdraw = () => {
      if (!takeDown()) return undefined;
      const done = () => { node.remove(); finished(); };
      if (calm()) return done();
      node.classList.add('party-leave');
      setTimeout(done, leave);
      return undefined;
    };
    // Tiden er gået, eller barnet har trykket: fejret. Et "Fortryd" trækker den bare tilbage.
    const dismiss = () => {
      if (gone) return undefined;
      settle(entry);
      return withdraw();
    };
    const suspend = () => {
      if (!takeDown()) return;
      node.remove();
      current = null;
      shownElsewhere();
      queue.unshift(entry);
      saveOwed();
      next();
    };
    timer = setTimeout(dismiss, duration);
    current = { kind, entry, dismiss, withdraw, suspend };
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
    // Uden bevægelse står overskriften stille, uden fyrværkeri og konfetti — men lige så længe:
    // "Fortryd" nederst skal kunne nås, før kortet lægger sig over hele siden. Rumrejsens
    // stillbillede af landingen kommer først med kortet.
    const still = calm();
    if (!still) cheer('goal');
    const headline = prizeHeadline();
    if (still) headline.classList.add('party-calm');
    layer.append(headline);
    if (!still) fx.burst?.(260, { x: .5, y: .35 });
    const stop = still ? () => {} : rain(fx.burst, PRIZE_RAIN);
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
    // Kortet kommer kun, hvis præmien stadig holder: ellers trækker revise() overskriften tilbage.
    function reveal() {
      revise();
      if (!takeDown()) return;
      if (still) cheer('goal');
      openCard(entry);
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
        shownElsewhere();
        queue.unshift(entry);
        saveOwed();
        next();
      }
    };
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
        // Familien har lukket kortet ("Luk", Esc eller andet): først nu er præmien fejret.
        settle(entry);
        finished();
      }
    });
    // Kortet er lige rejst: Esc lukker det først, når gaven er pakket ud (se tastelytteren nedenfor).
    card.dialog.classList.add('party-fresh');
    setTimeout(() => card.dialog.classList.remove('party-fresh'), calm() ? CARD_GRACE_CALM : CARD_GRACE);
    // Lyden kommer fra appens egen fx (den kender "slå lyd fra"); dette lærred laver kun konfetti.
    const inner = createFx({ canvas: card.canvas, isMuted: () => true, reducedMotion: calm });
    // Konfettien springer ud, idet låget på gaven ryger af (se .party-gift__lid i css).
    stop = rain(inner.burst, { ...CARD_RAIN, duration: 1200, waves: 3 }, GIFT_OPENS);
  }

  // Esc fjerner den aktuelle fejring — men lukker et åbent ark, er det arkets tur. Tager en fejring
  // tasten, gør den intet andet på siden (fanges derfor først af alle). Og det, tasten udløser, sker
  // først, når tastetrykket er helt overstået: ellers ville det samme tryk lukke præmiekortet, som
  // Esc lige har sprunget frem til. Først et nyt tryk lukker kortet, som enhver anden dialog — og
  // først, når kortet har stået et øjeblik: et barn, der trykker Esc to gange under overskriften,
  // må ikke lukke præmien, før nogen har set, hvad den er ("Luk" virker med det samme).
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !current) return;
    if (document.querySelector('dialog.party-prize.party-fresh[open]')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    // En holdt tast er ikke et nyt tryk.
    if (event.repeat && document.querySelector('dialog.party-prize[open]')) {
      event.preventDefault();
      return;
    }
    if (current.kind === 'news' || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    setTimeout(current.dismiss);
  }, true);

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
      // Præmien venter på raketten, også uden bevægelse: så er der tid til et "Fortryd" først.
      const wait = grew && (!calm() || acts.some(act => act.kind === 'prize'));
      enqueue(acts, { local: Boolean(change?.local), delay: wait ? ROCKET_WAIT : 0 });
    },
    // Nøglerne, hvis fejring stadig venter eller står på skærmen — også det, resume() ikke har
    // taget endnu. En akt, der er vist til ende eller lukket, er fejret (se settle()).
    owed() {
      const waiting = [...queue, current?.entry].filter(entry => entry && !entry.fixed && !entry.done);
      return new Set([...waiting.flatMap(entry => actKeys(entry.act)), ...Object.keys(pending || {})]);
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
