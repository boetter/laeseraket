// Appens opstart: binder butikken (data + synkronisering) sammen med de fire visninger.
//
// Visningerne kender kun ctx (se nedenfor) og får besked gennem update(state, change):
//   change.local         true: denne enhed gjorde det lige nu · false: kom via synk eller en anden fane
//   change.news          false, mens en helt ny enhed henter familiens data første gang (intet at fejre)
//   change.totalBefore / totalAfter   familiens sider før og efter
//   change.added / removed            læste bøger, der kom til eller forsvandt
//   change.achievements  de bedrifter, enheden skal fejre nu (allerede sorteret for gengangere)
import { achievementKeys } from '../derive.js';
import { describeChange, mergeChanges } from '../changes.js';
import { visibleBooks } from '../state.js';
import { createStore } from '../store.js';
import { createActions } from './actions.js';
import { $, $$, el, plural, reducedMotion } from './dom.js';
import { createFx, scatterStars } from './fx.js';
import { createNotice } from './notice.js';
import { createPrefs } from './prefs.js';
import { createRouter } from './router.js';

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
const STALE_AFTER = 12 * 3_600_000; // efter 12 timer i baggrunden hentes den nyeste udgave af appen

const params = new URLSearchParams(location.search);
// ?still=1 fryser al bevægelse (til skærmbilleder og test). ?journey=2d|3d tvinger rumrejsens visning.
const still = params.get('still') === '1';
if (still) document.documentElement.classList.add('still');

const prefs = createPrefs();
const announce = createNotice($('#notice'));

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

// Bedrifter fejres én gang pr. enhed. Alt, hvad enheden allerede har ved opstart, er gammelt nyt:
// ingen fejrings-storm, første gang den nye version åbnes.
const seen = new Set(prefs.get('seen'));
function remember(state) {
  const before = seen.size;
  for (const key of achievementKeys(state)) seen.add(key);
  for (const mark of state.celebrated) seen.add(`milestone:${mark}`);
  if (seen.size !== before) prefs.set('seen', [...seen]);
}
remember(previous);
// En helt ny enhed har intet at fejre, før den har hentet familiens data første gang.
let primed = Boolean(prefs.get('primed')) || visibleBooks(previous).length > 0;
if (primed && !prefs.get('primed')) prefs.set('primed', true);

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

let celebrations = { handle() {} };
import('./celebrate.js')
  .then(module => { celebrations = module.createCelebrations(ctx); })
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
      const local = origin === 'local';
      const news = local || primed;
      const change = { ...describeChange(previous, state, seen), local, news };
      if (!news) change.achievements = [];
      previous = state;
      remember(state);
      const marks = change.achievements.filter(event => event.type === 'milestone').map(event => event.mark);
      // Visninger, der ikke er fremme (eller slet ikke bygget endnu), får ændringerne samlet, når de vises.
      for (const name of Object.keys(LOAD)) {
        if (name === active && views[name]) safely(`visningen ${name}`, () => views[name].update(state, change));
        else waiting[name] = mergeChanges(waiting[name], change);
      }
      safely('fejringerne', () => celebrations.handle(change, state));
      paintMute(state);
      // Den gamle version husker viste milepæle i selve tilstanden; hold den liste ved lige.
      if (marks.some(mark => !state.celebrated.includes(mark))) actions.markCelebrated(marks);
    } while (again);
  } finally {
    handling = false;
  }
}

/* ---------- synkronisering ---------- */

const syncNode = $('#sync');
const problemNode = $('#sync-problem');
let lastAttempt = 0;

function paintStatus({ phase, pending, rejected, lastSync }) {
  const changes = plural(pending, 'ændring', 'ændringer');
  syncNode.textContent = phase === 'syncing' ? `Synkroniserer…${pending ? ` ${changes} afventer` : ''}`
    : phase === 'offline' ? `Offline · ${pending ? `${changes} afventer synkronisering · ` : ''}alt er gemt på denne enhed`
    : phase === 'online' && lastSync ? `Familiens fælles logbog er synkroniseret kl. ${lastSync.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' })}`
    : 'Starter…';
  syncNode.className = `sync ${phase === 'online' ? 'ok' : phase}`;
  problemNode.hidden = rejected === 0;
  problemNode.textContent = `⚠️ ${plural(rejected, 'ændring', 'ændringer')} kunne ikke gemmes i familiens fælles logbog endnu`;
}

function handleStatus(status) {
  if (status.phase === 'idle') return;
  paintStatus(status);
  // Data-siden viser, hvad der venter på at blive sendt.
  for (const [name, view] of Object.entries(views)) safely(`visningen ${name}`, () => view.status?.(status));
  if (status.phase !== 'online') return;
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
// En app, der har stået åben i mange timer, henter den nyeste udgave, når nogen vender tilbage
// til den — men aldrig midt i en indtastning eller en åben dialog. Alt er gemt, før noget vises,
// så en genindlæsning mister ingenting.
const loadedAt = Date.now();
function reloadIfStale() {
  if (Date.now() - loadedAt < STALE_AFTER || !navigator.onLine) return false;
  if ($('dialog[open]')) return false;
  const typing = $$('input, textarea').some(field => !['checkbox', 'radio', 'file', 'range'].includes(field.type) && field.value !== field.defaultValue);
  if (typing) return false;
  location.reload();
  return true;
}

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

function showView({ view, param }) {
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
  if (views[view]) return present(view, param);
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
      if (active === view) present(view, router.current().param);
      else safely(`visningen ${view}`, () => views[view].hide());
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
function greet() {
  if (still || prefs.get('welcomed')) return;
  if (!visibleBooks(previous).length) {
    prefs.set('welcomed', true);
    return;
  }
  import('./welcome.js')
    .then(module => {
      module.openWelcome(ctx);
      prefs.set('welcomed', true);
    })
    .catch(error => console.error('Velkomsten kunne ikke vises:', error));
}

scatterStars($('#stars'));
paintMute(previous);
router.start();
greet();
sync();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

// Når forsiden er på plads, hentes de øvrige visninger i baggrunden: fanerne skifter med det samme,
// alle dele stammer fra samme udgave af appen, og de ligger klar, hvis nettet forsvinder.
function warmUp() {
  for (const load of Object.values(LOAD)) load().catch(() => {});
}
addEventListener('load', () => (window.requestIdleCallback ? requestIdleCallback(warmUp, { timeout: 4000 }) : setTimeout(warmUp, 1500)));
