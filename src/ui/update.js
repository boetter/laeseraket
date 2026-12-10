// Nye udgaver af appen. Service workeren serverer hele appen fra sin egen cache, én udgave ad
// gangen; en ny udgave installeres i baggrunden og venter. Den tager først over, når siden siger
// til — og siden siger først til, når det er sikkert: intet ark står åbent, ingen er ved at skrive,
// ingen fejring er på skærmen, ingen er på tur med raketten, og ingen har rørt siden de sidste
// sekunder. Har den nye service worker en anden udgave end siden selv, genindlæses siden (igen
// kun, når det er sikkert). En installation, der fejler, prøves igen. Alt er gemt i localStorage,
// før noget vises, så en genindlæsning mister ingenting; reglen handler kun om ikke at trække
// siden væk under et barn.
//
// Hvem gør hvad:
//   sw.js         installerer alt eller intet, venter, tager over på { type: 'take-over' }, sletter gamle cacher
//   update.js     registrerer, kigger efter nye udgaver, siger til og genindlæser — når det er sikkert
//   src/boot.js   "Prøv igen", hvis appen slet ikke kan starte (så kører denne fil jo ikke)
import { isTyping } from './router.js';

export const CHECK_PAUSE = 30 * 60_000;    // når appen kommer frem: kig efter en ny udgave højst hver halve time
export const STALE_AFTER = 12 * 3_600_000; // uden service worker: hent den nyeste udgave efter 12 timer
export const RETRY_EVERY = 3000;           // venter en ny udgave på et sikkert øjeblik, kigges der igen så tit
export const ASK_WAIT = 1500;              // så længe svarer en ventende service worker højst på "hvilken udgave?"
export const ACTIVATE_WAIT = 10_000;       // så længe ventes der højst på, at en ny service worker er færdig med at rydde op
export const QUIET = 4000;                 // så længe skal ingen have rørt siden, før den trækkes væk
// En installation, der fejlede, prøves igen efter 1 minut, så efter 5 og derefter hver halve time.
export const RETRY_INSTALL = [60_000, 5 * 60_000, 30 * 60_000];
export const TAKE_OVER = { type: 'take-over' };
export const ASK_BUILD = { type: 'build' };

// Må siden trækkes væk lige nu? Datofelter tæller ikke som indtastning (se isTyping). En fejring,
// der kun står i kø, går ikke tabt ved en genindlæsning (den gemmes som "owed"); kun den, der er
// på skærmen, holder igen. Skærmlæserens usynlige linje i fejringslaget tæller ikke. En tur med
// raketten ("Flyv med", mærket data-riding af forsiden) skal også have lov at blive fløjet færdig.
// Og siden skal være færdig med at hente sine egne dele: de øvrige visninger (data-warm på <html>,
// sat af main.js) og 3D-scenen (data-fetching, sat af journey.js, mens dens filer hentes). En fil,
// der bliver bedt om, netop som den gamle service worker lukkes ned, får nemlig Chromium til at
// starte den gamle igen og lade den nye vente i op til fem minutter.
export function isSafe(doc) {
  if (doc.querySelector(':root:not([data-warm])')) return false;
  if (doc.querySelector('[data-fetching]')) return false;
  if (doc.querySelector('dialog[open]')) return false;
  if (isTyping(doc.querySelectorAll('input, textarea'))) return false;
  if (doc.querySelector('.party-layer > :not(.sr-only)')) return false;
  if (doc.querySelector('[data-riding]')) return false;
  return true;
}

// Rolige hænder: en side, nogen scroller, swiper, trykker eller taster i, trækkes ikke væk. Først
// når der har været ro i QUIET — eller siden er skjult, for så ser ingen den.
const ACTIVITY = ['pointerdown', 'pointermove', 'touchstart', 'touchmove', 'wheel', 'scroll', 'keydown'];
export const isQuiet = ({ hidden, lastActivity, now }) => hidden || now - lastActivity >= QUIET;

// Ventetiden før forsøg nummer failures + 1, når failures forsøg i træk er fejlet.
export const retryAfter = failures => RETRY_INSTALL[Math.min(failures, RETRY_INSTALL.length) - 1];

// En ny service worker har taget over. Skal siden genindlæses?
//   build       sidens egen udgave (<html data-build>); tom, når kildetræet serveres råt
//   controlled  siden havde en service worker før skiftet; den allerførste installation genindlæser aldrig
//   served      den udgave, den nye service worker selv sagde, den serverer (null, hvis den ikke nåede at svare)
//   cacheNames  cacherne, når den nye service worker har ryddet op: findes sidens egen endnu, serverer
//               den samme udgave. Det er det normale, når den gamle apps service worker giver en
//               nyindlæst ny side videre.
export function afterTakeOver({ build, controlled, served = null, cacheNames = [] }) {
  if (!build || !controlled) return 'stay';
  if (served) return served === build ? 'stay' : 'reload';
  return cacheNames.some(name => name.endsWith(`-${build}`)) ? 'stay' : 'reload';
}

// Det næste skridt: 'reload' (siden skal over på den nye udgave), 'take-over' (en ny udgave venter),
// 'wait' (noget venter, men det er ikke sikkert nu) eller 'idle' (intet at gøre).
export function nextStep({ reloadDue, waiting, safe }) {
  if (!reloadDue && !waiting) return 'idle';
  if (!safe) return 'wait';
  return reloadDue ? 'reload' : 'take-over';
}

// Uden service worker: den gamle regel. Efter 12 timer genindlæses siden, når nogen vender tilbage
// til den med net — men aldrig midt i noget.
export const staleReload = ({ loadedAt, now, onLine, safe }) => now - loadedAt >= STALE_AFTER && onLine && safe;

function browserEnv() {
  return {
    win: window,
    doc: document,
    sw: 'serviceWorker' in navigator ? navigator.serviceWorker : null,
    cacheNames: () => caches.keys(),
    channel: () => new MessageChannel(),
    now: Date.now
  };
}

// Starter det hele. reloadIfStale() kaldes af main.js, når appen kommer frem igen; den svarer true,
// hvis siden er ved at blive genindlæst (så synkroniseringen kan springes over).
export function watchUpdates(env = browserEnv()) {
  const { win, doc, sw, cacheNames, channel, now } = env;
  const html = doc.documentElement;
  const build = html.dataset.build || '';
  const loadedAt = now();
  let mode = sw ? 'starting' : 'fallback';
  let registration = null;
  let controlled = Boolean(sw?.controller);
  let reloadDue = false;
  let reloading = false;
  let lastCheck = loadedAt;
  let timer = 0;
  // Den udgave, hver ventende service worker har sagt, den serverer. Spørgsmålet stilles, før siden
  // beder den tage over: så ved siden allerede ved skiftet, om den skal genindlæses, og kan gøre det
  // med det samme. Imens hører siden nemlig til den ene udgave og hentes af den anden, og et modul,
  // der hentes ved behov i det øjeblik, ville komme fra den nye.
  const served = new Map();
  const asking = new Set();
  let lastActivity = -Infinity;
  // Installationer i træk, der er fejlet, og uret til det næste forsøg. Falder det, mens siden er
  // skjult, venter forsøget, til den er fremme igen.
  let failures = 0;
  let retryTimer = 0;
  let retryDue = false;
  // Ét forsøg tæller én gang, også når både den overflødige worker og update() melder det.
  let counted = false;

  for (const type of ACTIVITY) {
    doc.addEventListener(type, () => { lastActivity = now(); }, { capture: true, passive: true });
  }
  const safe = () => isSafe(doc) && isQuiet({ hidden: doc.hidden, lastActivity, now: now() });

  // Tilstanden står på <html data-update>, så man kan se (og browserscenarierne vente på), hvad
  // der sker: 'taking-over', 'held' (venter på et sikkert øjeblik; data-update-held tæller forsøgene)
  // og 'reloading'.
  function mark(state) {
    if (state) html.dataset.update = state;
    else delete html.dataset.update;
  }

  function reload() {
    reloading = true;
    mark('reloading');
    if (timer) win.clearInterval(timer);
    timer = 0;
    win.location.reload();
  }

  // "Hvilken udgave serverer du?" Svarer den ikke i tide, er svaret null.
  function askBuild(worker) {
    return new Promise(resolve => {
      let pipe = null;
      const done = value => {
        win.clearTimeout(wait);
        if (pipe) pipe.port1.onmessage = null;
        resolve(value);
      };
      const wait = win.setTimeout(() => done(null), ASK_WAIT);
      try {
        pipe = channel();
        pipe.port1.onmessage = event => done(typeof event.data?.build === 'string' ? event.data.build : null);
        worker.postMessage(ASK_BUILD, [pipe.port2]);
      } catch {
        done(null);
      }
    });
  }

  function takeOver(waiting) {
    if (served.has(waiting)) {
      mark('taking-over');
      waiting.postMessage(TAKE_OVER);
      return;
    }
    if (asking.has(waiting)) return;
    asking.add(waiting);
    askBuild(waiting).then(answer => {
      asking.delete(waiting);
      served.set(waiting, answer);
      // Det er stadig kun sikkert, hvis intet er sket imens.
      step();
    });
  }

  function step() {
    if (reloading) return;
    const waiting = registration?.waiting || null;
    const todo = nextStep({ reloadDue, waiting: Boolean(waiting), safe: safe() });
    if (todo === 'reload') return reload();
    if (todo === 'take-over') {
      takeOver(waiting);
    } else if (todo === 'wait') {
      mark('held');
      html.dataset.updateHeld = String(Number(html.dataset.updateHeld || 0) + 1);
    } else {
      mark('');
    }
    // Venter noget, kigges der igen om lidt; ellers står uret stille.
    if (todo === 'idle') {
      if (timer) win.clearInterval(timer);
      timer = 0;
    } else if (!timer) {
      timer = win.setInterval(step, RETRY_EVERY);
    }
  }

  const pending = () => reloadDue || Boolean(registration?.waiting);

  function check() {
    lastCheck = now();
    retryDue = false;
    counted = false;
    registration?.update().catch(failed);
  }

  // Forsøget endte uden en ny udgave, der venter: prøv igen om lidt.
  function failed() {
    if (counted) return;
    counted = true;
    failures += 1;
    win.clearTimeout(retryTimer);
    retryTimer = win.setTimeout(() => {
      retryTimer = 0;
      if (doc.hidden) retryDue = true;
      else check();
    }, retryAfter(failures));
  }

  function installed() {
    counted = false;
    failures = 0;
    retryDue = false;
    win.clearTimeout(retryTimer);
    retryTimer = 0;
  }

  // Følger hver ny service worker: en, der bliver overflødig uden at være nået til 'installed',
  // blev aldrig installeret.
  const followed = new Set();
  function follow(worker) {
    if (!worker || followed.has(worker)) return;
    followed.add(worker);
    let reached = worker.state !== 'installing';
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed') {
        reached = true;
        installed();
      } else if (worker.state === 'redundant' && !reached) {
        failed();
      }
      step();
    });
  }

  // Den nye service worker skifter ind, før den har ryddet op (spec'ens rækkefølge: først
  // controllerchange, så activate). Cacherne siger først noget sikkert, når den er 'activated'.
  function activated(worker) {
    if (!worker || worker.state === 'activated' || worker.state === 'redundant') return Promise.resolve();
    return new Promise(resolve => {
      const done = () => {
        win.clearTimeout(wait);
        worker.removeEventListener('statechange', changed);
        resolve();
      };
      const changed = () => {
        if (worker.state === 'activated' || worker.state === 'redundant') done();
      };
      const wait = win.setTimeout(done, ACTIVATE_WAIT);
      worker.addEventListener('statechange', changed);
    });
  }

  async function changedController() {
    const before = controlled;
    const worker = sw.controller;
    controlled = Boolean(worker);
    const answer = served.get(worker) ?? null;
    let names = [];
    if (before && build && !answer) {
      // En anden fane bad den om at tage over, eller den svarede ikke: se efter i cacherne. Kan de
      // ikke læses, bliver siden hellere, hvor den er, end at gætte.
      await activated(worker);
      names = await cacheNames().catch(() => null);
      if (!names) return step();
    }
    if (afterTakeOver({ build, controlled: before, served: answer, cacheNames: names }) === 'reload') reloadDue = true;
    step();
  }

  if (sw) {
    sw.register('/sw.js').then(found => {
      // Hvor service workers er spærret (fx i de fleste browser-scenarier), kan svaret være tomt:
      // så er der ingen registrering at følge, og nødsporet uden service worker gælder.
      if (!found) {
        mode = 'fallback';
        return;
      }
      registration = found;
      mode = 'worker';
      found.addEventListener('updatefound', () => follow(found.installing));
      follow(found.installing);
      step();
    }, () => {
      mode = 'fallback';
    });
    // Også når en anden fane bad den nye udgave tage over.
    sw.addEventListener('controllerchange', () => {
      changedController().catch(() => {});
    });
    win.addEventListener('online', () => {
      if (mode === 'worker') check();
    });
  }

  // Et skjult faneblad er det bedste øjeblik af alle; et ark, der lukkes, er det næstbedste.
  doc.addEventListener('visibilitychange', () => {
    if (mode === 'worker' && !doc.hidden && (retryDue || now() - lastCheck >= CHECK_PAUSE)) check();
    if (pending()) step();
  });
  doc.addEventListener('close', () => {
    if (pending()) step();
  }, true);

  return {
    reloadIfStale() {
      // Med en service worker ville en genindlæsning bare give den samme udgave fra cachen.
      if (mode !== 'fallback' || reloading) return reloading;
      if (!staleReload({ loadedAt, now: now(), onLine: win.navigator.onLine, safe: safe() })) return false;
      reload();
      return true;
    }
  };
}
