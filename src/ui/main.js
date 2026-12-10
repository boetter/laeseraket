// Appens opstart: binder butikken (data + synkronisering) sammen med de fire visninger.
//
// Visningerne kender kun ctx (se nedenfor) og får besked gennem update(state, change):
//   change.local         true: denne enhed gjorde det lige nu · false: kom via synk eller en anden fane
//   change.news          false, mens en helt ny enhed henter familiens data første gang (intet at fejre)
//   change.totalBefore / totalAfter   familiens sider før og efter
//   change.added / removed            læste bøger, der kom til eller forsvandt
//   change.achievements  de bedrifter, der holder nu og ikke holdt før ændringen — undtagen en
//                        fejret bedrift, der kommer tilbage kort efter, at den forsvandt
import { achievementKeys } from '../derive.js';
import { describeChange, mergeChanges, trackLost } from '../changes.js';
import { visibleBooks } from '../state.js';
import { createStore } from '../store.js';
import { createActions } from './actions.js';
import { $, $$, el, plural, reducedMotion } from './dom.js';
import { createFx, scatterStars } from './fx.js';
import { createNotice, syncText } from './notice.js';
import { createPrefs } from './prefs.js';
import { createRouter } from './router.js';
import { watchUpdates } from './update.js';

// Hver visning hentes først, når den skal ses — og en fejl i én visning kan aldrig vælte de andre.
const LOAD = {
  home: () => import('./home.js').then(module => module.mountHome),
  shelf: () => import('./shelf.js').then(module => module.mountShelf),
  stats: () => import('./stats.js').then(module => module.mountStats),
  admin: () => import('./admin.js').then(module => module.mountAdmin)
};
const TITLES = { home: 'Familiens Læseraket', shelf: 'Boghylder · Familiens Læseraket', stats: 'Statistik · Familiens Læseraket', admin: 'Data · Familiens Læseraket' };
const SYNC_PAUSE = 60_000;        // når appen kommer frem igen: synk højst én gang i minuttet
const SYNC_INTERVAL = 600_000;    // og hvert 10. minut, mens den er fremme
const WELCOME_WAIT = 4000;          // så længe venter hilsenen højst på familiens fælles logbog

const params = new URLSearchParams(location.search);
// ?still=1 fryser al bevægelse (til skærmbilleder og test). ?journey=2d|3d tvinger rumrejsens visning.
const still = params.get('still') === '1';
if (still) document.documentElement.classList.add('still');

const prefs = createPrefs();
const announce = createNotice($('#notice'), { home: viewHeading });

/* ---------- butik og ændringer ---------- */

let origin = 'remote';
let handling = false;
let again = false;
const store = createStore({ onChange: handleChange, onStatus: handleStatus });
let previous = store.getState();

// Handlinger fra denne enhed mærkes, så raketten og fejringerne ved, hvem der gjorde det.
const actions = createActions({
  getState: store.getState,
  sync: store.sync,
  patchLocal: store.patchLocal,
  commit(operations) {
    origin = 'local';
    try {
      return store.commit(operations);
    } finally {
      origin = 'remote';
    }
  }
});

// En bedrift er ny, når den holder efter en ændring og ikke gjorde før. Alt, hvad enheden allerede
// har ved opstart, er gammelt nyt: ingen fejrings-storm, første gang den nye version åbnes.
// Et "Fortryd", mens festen venter eller står på skærmen, tager bedriften med sig, så den fejres,
// når den nås igen for alvor. Er festen derimod vist, og kommer bedriften tilbage kort efter, er
// det ikke nyt (se trackLost i changes.js).
let previousKeys = achievementKeys(previous);
// Havde enheden bøger ved opstart, kender den den gamle udgave og får en hilsen (se greet()).
const upgraded = visibleBooks(previous).length > 0;
// En enhed, der åbner denne udgave første gang — helt ny eller opgraderet fra den gamle — har intet
// at fejre, før den har hentet familiens data første gang: det, de andre enheder har nået imens,
// er gammelt nyt her. Ellers kunne en opgraderet enhed få en storm af medaljer fra de andres hylder.
let primed = Boolean(prefs.get('primed'));

const fx = createFx({ canvas: $('#confetti'), isMuted: () => store.getState().muted, reducedMotion: () => still || reducedMotion() });

const views = {};
const waiting = {};   // ændringer til visninger, der ikke er fremme lige nu
let active = '';

const ctx = {
  store,
  actions,
  prefs,
  fx,
  announce,
  still,
  state: () => store.getState(),
  reducedMotion: () => still || reducedMotion(),
  journeyMode: () => (['2d', '3d'].includes(params.get('journey')) ? params.get('journey') : prefs.get('journeyMode')),
  navigate: (view, param = '') => router.go(view, param),
  // Fejringer kan bede rumrejsen på forsiden om fyrværkeri.
  stage: { celebrate: (kind, mark) => views.home?.celebrate?.(kind, mark) }
};

// Fejringerne hentes ved siden af resten. Ændringer, der kommer imens, gemmes, til de er klar.
let celebrations = null;
let unplayed = null;
let unplayedKeys = new Set();  // bedrifterne i unplayed: dem skylder enheden at fejre
let settled = false;    // siden er faldet til (første synk og en eventuel hilsen er overstået)
let everSynced = false; // familiens fælles logbog er hentet mindst én gang, siden siden blev åbnet
let welcome = null;     // hilsenen om den nye udgave, mens den står åben
import('./celebrate.js')
  .then(module => {
    celebrations = module.createCelebrations(ctx);
    const change = unplayed;
    unplayed = null;
    unplayedKeys = new Set();
    if (change) safely('fejringerne', () => celebrations.handle(change, store.getState()));
    if (settled) safely('fejringerne', () => celebrations.resume());
  })
  .catch(error => console.error('Fejringerne kunne ikke indlæses:', error));

// En fejl i en visning må aldrig stoppe data eller de andre visninger.
function safely(label, task) {
  try {
    return task();
  } catch (error) {
    console.error(`Fejl i ${label}:`, error);
    return undefined;
  }
}

function handleChange() {
  // En visning eller fejring kan selv udløse en ændring (fx "milepælen er vist"): tag den bagefter.
  if (handling) {
    again = true;
    return;
  }
  handling = true;
  try {
    do {
      again = false;
      const state = store.getState();
      const keys = achievementKeys(state);
      const local = origin === 'local';
      const news = local || primed;
      const known = regained(keys);
      const change = { ...describeChange(previous, state, known, keys), local, news };
      if (!news) change.achievements = [];
      previous = state;
      previousKeys = keys;
      // Visninger, der ikke er fremme (eller slet ikke bygget endnu), får ændringerne samlet, når de vises.
      for (const name of Object.keys(LOAD)) {
        if (name === active && views[name]) safely(`visningen ${name}`, () => views[name].update(state, change));
        else waiting[name] = mergeChanges(waiting[name], change);
      }
      if (celebrations) safely('fejringerne', () => celebrations.handle(change, state));
      else if (news) {
        unplayed = mergeChanges(unplayed, change);
        for (const key of keys) if (!known.has(key)) unplayedKeys.add(key);
      }
      paintMute(state);
      if (welcome) safely('velkomsten', () => welcome.refresh(state, { synced: everSynced }));
    } while (again);
  } finally {
    handling = false;
  }
}

// Bedrifterne, enheden kender som gamle før ændringen: dem, der holdt, og dem, der er kommet
// tilbage så kort tid efter, at festen for dem allerede er vist. Husker, hvad der forsvandt.
function regained(keys) {
  const stored = prefs.get('lost');
  const { lost, quiet } = trackLost(stored, previousKeys, keys, owedKeys(), Date.now());
  if (JSON.stringify(lost) !== JSON.stringify(stored)) prefs.set('lost', lost);
  return quiet.size ? new Set([...previousKeys, ...quiet]) : previousKeys;
}

// Det, enheden stadig skylder at fejre: det, der venter eller står på skærmen.
function owedKeys() {
  if (celebrations) return celebrations.owed();
  return new Set([...Object.keys(prefs.get('owed')), ...unplayedKeys]);
}

/* ---------- synkronisering ---------- */

const syncNode = $('#sync');
const problemNode = $('#sync-problem');
let lastAttempt = 0;

// Statuslinjen skifter ved hver gemning ("Synkroniserer…", "… synkroniseret kl."): det skal en
// skærmlæser ikke have læst op oven i beskeden om bogen. Kun det, man skal vide, siges højt:
// at ændringer venter, fordi enheden er offline, og at noget ikke kunne gemmes.
const speaker = el('p', { class: 'sr-only', role: 'status' });
document.body.append(speaker);
let stranded = false;
let lastRejected = 0;

function paintStatus(status) {
  const { phase, pending, rejected } = status;
  syncNode.textContent = syncText(status);
  // Et fuldt lager er ikke "alt i orden": lampen bliver gul som ved offline.
  syncNode.className = `sync ${phase === 'online' ? (status.storageFull ? 'offline' : 'ok') : phase}`;
  problemNode.hidden = rejected === 0;
  problemNode.textContent = `⚠️ ${plural(rejected, 'ændring', 'ændringer')} kunne ikke gemmes i familiens fælles logbog endnu`;
  const waiting = phase === 'offline' && pending > 0;
  if (waiting && !stranded) speaker.textContent = syncNode.textContent;
  if (rejected > lastRejected) speaker.textContent = problemNode.textContent;
  stranded = waiting;
  lastRejected = rejected;
}

function handleStatus(status) {
  if (status.phase === 'idle') return;
  paintStatus(status);
  // Data-siden viser, hvad der venter på at blive sendt.
  for (const [name, view] of Object.entries(views)) safely(`visningen ${name}`, () => view.status?.(status));
  if (status.phase !== 'online') return;
  if (!everSynced) {
    everSynced = true;
    if (welcome) safely('velkomsten', () => welcome.refresh(store.getState(), { synced: true }));
  }
  if (!primed) {
    primed = true;
    prefs.set('primed', true);
  }
  if (status.healed > 0) announce(`${plural(status.healed, 'ændring', 'ændringer')} fra denne enhed manglede i familiens fælles logbog og er nu sendt op.`);
}

function sync() {
  lastAttempt = Date.now();
  return store.sync();
}

addEventListener('online', sync);
addEventListener('offline', () => paintStatus({ ...store.status(), phase: 'offline' }));
// Nye udgaver af appen (se update.js): service workeren registreres, og en ny udgave tager over,
// når intet barn er midt i noget. Uden service worker henter en app, der har stået åben i mange
// timer, den nyeste udgave, når nogen vender tilbage til den.
const updates = watchUpdates();
const reloadIfStale = () => updates.reloadIfStale();

// Appen ligger ofte åben på en tablet: hent de andres bøger, når nogen kigger på den igen.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || reloadIfStale()) return;
  if (Date.now() - lastAttempt > SYNC_PAUSE) sync();
});
addEventListener('pageshow', event => { if (event.persisted) sync(); });
setInterval(() => { if (!document.hidden) sync(); }, SYNC_INTERVAL);
problemNode.addEventListener('click', () => router.go('admin'));

/* ---------- lyd ---------- */

const muteNode = $('#mute');
function paintMute(state) {
  muteNode.textContent = state.muted ? '🔇' : '🔊';
  muteNode.setAttribute('aria-label', state.muted ? 'Slå lyd til' : 'Slå lyd fra');
}
muteNode.addEventListener('click', () => {
  actions.setMuted(!store.getState().muted);
  fx.pop();
});

/* ---------- faner ---------- */

function showFailure(root, error) {
  console.error(error);
  root.replaceChildren(el('div', { class: 'empty-state' }, [
    el('span', { class: 'empty-state__icon', 'aria-hidden': 'true' }, '🛠️'),
    el('b', {}, 'Denne side kunne ikke vises'),
    el('span', {}, 'Jeres bøger er ikke væk — de ligger trygt gemt.'),
    el('button', { type: 'button', class: 'btn', onClick: () => location.reload() }, 'Prøv igen')
  ]));
}

const mounting = {};

// Overskriften i den visning, der er fremme: hertil sendes fokus, når det, der havde fokus,
// forsvinder (et ark, der lukkes ved fanebytte, eller beskeden nederst, der går væk).
function viewHeading() {
  const view = $(`#${active || 'home'}`);
  if (!view) return null;
  const target = $$('h2', view).find(heading => !heading.closest('[hidden]')) || view;
  if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
  return target;
}

// Et ark hører til den side, det blev åbnet fra. Skifter adressen (fane, Tilbage, swipe — også
// fra Hugos hylde til en anden), lukkes det med close(), så arkets egen oprydning kører, og
// fokus ikke bliver i en skjult dialog. Historikken røres ikke.
let shownRoute = '';
function closeSheets() {
  for (const dialog of $$('dialog.sheet[open]')) {
    dialog.addEventListener('close', () => queueMicrotask(focusView), { once: true });
    dialog.close();
  }
}

// Står fokus ingen steder (på <body>, eller på noget, der er væk eller skjult), flyttes det til
// overskriften i den visning, der er fremme. Det sker, når et ark lukkes ved et sideskift, og når
// selve siden skiftes: browseren slipper fanebladets link, idet adressen skifter, og knappen, der
// sendte én videre fra en anden side, er skjult nu. Uden det begynder tastaturet og skærmlæseren
// forfra øverst i dokumentet efter hvert skift.
function focusView() {
  const focused = document.activeElement;
  if (!focused || focused === document.body || !focused.isConnected || focused.closest('[hidden]')) viewHeading()?.focus({ preventScroll: true });
}

function showView({ view, param }) {
  if (`${view}/${param}` !== shownRoute) closeSheets();
  shownRoute = `${view}/${param}`;
  // Den allerførste visning tager ikke fokus: siden er lige åbnet, og ingen har været nogen steder.
  const switched = view !== active && Boolean(active);
  if (view !== active) {
    if (views[active]) safely(`visningen ${active}`, () => views[active].hide());
    active = view;
    for (const panel of $$('main > .view')) panel.hidden = panel.id !== view;
    for (const tab of $$('.tab')) {
      if (tab.dataset.view === view) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
    document.title = TITLES[view];
    scrollTo(0, 0);
  }
  if (views[view]) {
    present(view, param);
    if (switched) focusView();
    return undefined;
  }
  // En visning bygges første gang, den skal ses — så starter 3D-scenen fx ikke, før nogen kigger.
  const root = $(`#${view}`);
  mounting[view] ||= LOAD[view]()
    .then(mount => {
      root.replaceChildren();
      views[view] = mount(root, ctx);
    })
    .catch(error => {
      // Kunne visningen ikke hentes (fx uden net), prøves der igen, næste gang fanen åbnes.
      showFailure(root, error);
      mounting[view] = null;
    })
    .then(() => {
      if (!views[view]) return;
      // Nåede man at skifte fane imens, vises den nye fane; denne ligger klar til næste gang.
      if (active === view) {
        present(view, router.current().param);
        if (switched) focusView();
      } else {
        safely(`visningen ${view}`, () => views[view].hide());
      }
    });
  return undefined;
}

function present(view, param) {
  safely(`visningen ${view}`, () => views[view].show(param));
  if (!waiting[view]) return;
  const change = waiting[view];
  waiting[view] = null;
  safely(`visningen ${view}`, () => views[view].update(store.getState(), change));
}

const router = createRouter(showView);

/* ---------- opstart ---------- */

// En enhed, der har bøger liggende fra den gamle udgave, får én gang at vide, hvad der er nyt — og at
// alt er fulgt med. Nye enheder har intet "før", og ?still=1 skal aldrig have en dialog i vejen.
// Hilsenen venter på første synk: ellers kunne den vise for få bøger, som om nogle var blevet væk.
function greet() {
  if (still || prefs.get('welcomed') || !upgraded) {
    if (!still && !upgraded) prefs.set('welcomed', true);
    ready();
    return;
  }
  import('./welcome.js')
    .then(module => {
      welcome = module.openWelcome(ctx, { synced: everSynced, onClose: () => { welcome = null; ready(); } });
      prefs.set('welcomed', true);
    })
    .catch(error => {
      console.error('Velkomsten kunne ikke vises:', error);
      ready();
    });
}

// Siden er faldet til: nu kan de fejringer, enheden skyldte fra sidst, komme.
function ready() {
  if (settled) return;
  settled = true;
  if (celebrations) safely('fejringerne', () => celebrations.resume());
}

// Første synk er forbi (lykkedes eller ej) — eller har taget for lang tid.
let greeted = false;
function settle() {
  if (greeted) return;
  greeted = true;
  greet();
}

scatterStars($('#stars'));
paintMute(previous);
router.start();
sync().then(settle, settle);
setTimeout(settle, WELCOME_WAIT);
// Appen er startet: src/boot.js skal ikke vise sin "Prøv igen".
document.documentElement.dataset.started = '';

// Når forsiden er på plads, hentes de øvrige visninger i baggrunden: fanerne skifter med det samme,
// alle dele stammer fra samme udgave af appen, og de ligger klar, hvis nettet forsvinder.
// Når de er hentet (eller har opgivet), er siden færdig med at hente sine egne dele: data-warm på
// <html>. Så længe venter en ny udgave med at tage over (isSafe i update.js). Beder en side nemlig
// om en fil i samme øjeblik, som den gamle service worker lukkes ned, starter Chromium den gamle
// igen og lader den nye vente i op til fem minutter.
const WARM_LIMIT = 20_000; // senest så længe efter opstart regnes siden for færdig, også hvis 'load' aldrig kommer
const warm = () => { document.documentElement.dataset.warm = ''; };
function warmUp() {
  Promise.allSettled(Object.values(LOAD).map(load => load())).then(warm);
}
addEventListener('load', () => (window.requestIdleCallback ? requestIdleCallback(warmUp, { timeout: 4000 }) : setTimeout(warmUp, 1500)));
setTimeout(warm, WARM_LIMIT);
