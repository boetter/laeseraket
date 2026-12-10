// Rumrejsen på forsiden. Forsiden taler kun med dette modul: det viser 3D-scenen, når enheden
// kan, og ellers "banen" i 2D — den visning, familien har brugt siden august.
//
//   const journey = createJourney(container, { share, marks, mode: 'auto', mapContainer });
//   await journey.ready;          // '3d' | '2d', når der er et rigtigt billede på skærmen
//
// onRideChange(canRide) fortæller værten, når "Flyv med" kan eller ikke længere kan lade sig gøre:
// når scenen er klar, og når den falder tilbage til 2D (fx efter et tabt grafikkort).
//
// Containerens størrelse kommer fra sidens CSS; rejsen ændrer den aldrig. mapContainer (valgfri)
// er et tomt element under scenen, som rejsen fylder med rejsekortet, når containeren er smal.

// Hvor længe scenen må bruge på at blive bygget, til første billede er tegnet. Det er den del, der
// kan hænge (et grafikkort, der aldrig svarer); bagefter vises 2D-banen.
const READY_TIMEOUT_MS = 8000;
// At hente 3D-modulerne har sin egen, rummelige frist: en langsom forbindelse er ikke et dårligt grafikkort.
const LOAD_TIMEOUT_MS = 45000;
const CONTEXT_LOSS_TIMEOUT_MS = 4000;
const FADE_MS = 400;
const TRACK_FLIGHT_MS = 1200;
const SAY_MS = 1800;
const BOOST_MS = 1200;
// Hvor raketten på 2D-banen fylder vandret, målt fra dens plads på banen (css: .track-rocket har
// margin-left -14px, og skrog og næse går fra x 12 til 97 i tegningen), med lidt luft på hver side.
const ROCKET_REACH = { behind: 8, ahead: 89 };
// Bredere end dette kan scenen selv vise hele vejen, og rejsekortet er overflødigt.
const MAP_MAX_WIDTH = 640;

let svgCounter = 0;

const clamp01 = (value) => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));

function element(tag, className, children = []) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  for (const child of children) {
    node.append(child);
  }
  return node;
}

function normalizeMarks(marks) {
  if (!Array.isArray(marks)) {
    return [];
  }
  return marks
    .filter((mark) => mark && Number.isFinite(mark.share))
    .map((mark) => ({
      share: clamp01(mark.share),
      label: String(mark.label ?? ''),
      sub: String(mark.sub ?? ''),
      reached: Boolean(mark.reached)
    }));
}

// Kalder task, når siden er tegnet næste gang. Returnerer en funktion, der fortryder.
function afterNextPaint(task) {
  let timer = 0;
  // Billedet tegnes lige efter rAF-kaldene, så en timer herfra kører, når det er tegnet.
  const frame = requestAnimationFrame(() => {
    timer = setTimeout(task, 0);
  });
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}

// En billig forhåndstjek, så three.js slet ikke hentes på enheder uden WebGL2.
function hasWebGL2() {
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2');
    if (!context) {
      return false;
    }
    const loser = context.getExtension('WEBGL_lose_context');
    if (loser) {
      loser.loseContext();
    }
    return true;
  } catch {
    return false;
  }
}

// Familiens raket fra den gamle app, ordret — kun med unikke id'er, så flere baner kan stå på samme side.
function rocketSvg() {
  svgCounter += 1;
  const hull = `track-hull-${svgCounter}`;
  const nose = `track-nose-${svgCounter}`;
  const markup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 110 76" aria-hidden="true" focusable="false"><defs><linearGradient id="${hull}" x2="0" y2="1"><stop stop-color="#fff"/><stop offset=".55" stop-color="#EAF0FF"/><stop offset="1" stop-color="#C2CDEE"/></linearGradient><linearGradient id="${nose}" x2="0" y2="1"><stop stop-color="#FF8E53"/><stop offset="1" stop-color="#E8531C"/></linearGradient></defs><g class="track-flame"><path d="M17 30C6 25-7 29-16 38C-7 47 6 51 17 46C14 44 13 41 13 38C13 35 14 32 17 30Z" fill="#FFC94D"/><path d="M16 33C9 31 1 33-5 38C1 43 9 45 16 43C14 41 14 40 14 38C14 36 15 35 16 33Z" fill="#FF6B35"/></g><path d="M36 21C31 11 23 5 12 4C17 12 19 18 19 25L36 27Z" fill="url(#${nose})"/><path d="M36 55C31 65 23 71 12 72C17 64 19 58 19 51L36 49Z" fill="url(#${nose})"/><path d="M25 29L17 31V45L25 47Z" fill="#8E9BC4"/><path d="M31 17C27 17 24 22 24 29V47C24 54 27 59 31 59H46C66 59 85 50 97 38C85 26 66 17 46 17Z" fill="url(#${hull})"/><path d="M64 19.5C78 23 90 30 97 38C90 46 78 53 64 56.5C70 50 72 44.5 72 38S70 26 64 19.5Z" fill="url(#${nose})"/><circle cx="47" cy="38" r="10" fill="#8E9BC4"/><circle cx="47" cy="38" r="7.5" fill="#5FA8E8"/><circle cx="44.5" cy="35.5" r="2.6" fill="#D8ECFF"/><rect x="30" y="20.5" width="4.5" height="35" rx="2" fill="#FF6B35"/></svg>`;
  const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml');
  return document.importNode(parsed.documentElement, true);
}

// Restart en CSS-animation ved at fjerne klassen, tvinge en layoutberegning og sætte den igen.
function replayClass(node, className) {
  node.classList.remove(className);
  void node.offsetWidth;
  node.classList.add(className);
}

// --- 2D: banen ---------------------------------------------------------------

// Hvilke mærkers tekst raketten ville stå oven på, når den står ved share. left og span er banens
// start og længde i px; marks: [{ share, width }] med tekstens bredde. Dem flytter banen ned under
// raketten, så "10.000 / 50 %" kan læses, også når familien er lige ved at nå det.
export function marksUnderRocket({ share, left, span, marks }) {
  const rocket = left + span * clamp01(share);
  return marks.map((mark) => {
    const center = left + span * clamp01(mark.share);
    const half = Math.max(0, mark.width) / 2;
    return center + half > rocket - ROCKET_REACH.behind && center - half < rocket + ROCKET_REACH.ahead;
  });
}

function createTrack({ share, marks, startLabel, goalLabel, motion, onRocketTap }) {
  const timers = new Set();
  const later = (action, delay) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      action();
    }, delay);
    timers.add(timer);
    return timer;
  };

  const frame = element('div', `track-frame${motion ? '' : ' track-frame--static'}`);
  const track = element('div', 'track');
  const dash = element('div', 'track-dash');
  const fill = element('div', 'track-fill');
  const start = element('div', 'track-start', [element('i'), startLabel]);
  const markLayer = element('div', 'track-marks');
  const flag = element('i', 'track-flag');
  const planet = element('div', 'track-planet', [flag]);
  const prizeLabel = element('div', 'track-prize-label', [goalLabel]);
  const planetWrap = element('div', 'track-planet-wrap', [planet, prizeLabel]);
  const rocketArt = element('span', 'track-rocket-art', [rocketSvg()]);
  // En rigtig knap, så tastatur og kontakt-styring også kan give raketten fart.
  const rocket = element('button', 'track-rocket', [rocketArt]);
  rocket.type = 'button';
  rocket.setAttribute('aria-label', 'Giv raketten fart');
  track.append(dash, fill, start, markLayer, planetWrap, rocket);
  frame.append(track);

  let markNodes = [];
  let currentMarks = [];
  let flightTimer = 0;
  let resolveFlight = null;

  function renderMarks(next) {
    const sameLayout = next.length === currentMarks.length
      && next.every((mark, index) => Math.abs(mark.share - currentMarks[index].share) < 1e-6);
    if (!sameLayout) {
      markNodes = next.map(() => {
        const label = document.createTextNode('');
        const sub = element('small');
        const text = element('span', 'track-mark__text', [label, sub]);
        const node = element('div', 'track-mark', [element('i'), text]);
        return { node, label, sub, text };
      });
      markLayer.replaceChildren(...markNodes.map((entry) => entry.node));
    }
    next.forEach((mark, index) => {
      const entry = markNodes[index];
      entry.node.style.setProperty('--track-mark', String(mark.share));
      entry.label.textContent = mark.label;
      entry.sub.textContent = mark.sub;
      entry.node.classList.toggle('is-done', mark.reached);
    });
    currentMarks = next;
    placeMarkText();
  }

  // Står raketten oven på et mærkes tekst, flyttes teksten ned under raketten (se marksUnderRocket).
  // Banen er målt i sine egne px; dens skalering på smalle skærme rører ikke regnestykket.
  function placeMarkText() {
    if (!markNodes.length || !dash.offsetWidth) {
      return;
    }
    const share = Number(track.style.getPropertyValue('--track-share') || 0);
    const under = marksUnderRocket({
      share,
      left: dash.offsetLeft,
      span: dash.offsetWidth,
      marks: currentMarks.map((mark, index) => ({ share: mark.share, width: markNodes[index].text.offsetWidth }))
    });
    markNodes.forEach((entry, index) => entry.node.classList.toggle('track-mark--aside', under[index]));
  }

  function settleFlight() {
    clearTimeout(flightTimer);
    timers.delete(flightTimer);
    if (resolveFlight) {
      const resolve = resolveFlight;
      resolveFlight = null;
      resolve();
    }
  }

  function setShare(value, { animate = true } = {}) {
    settleFlight();
    const target = clamp01(value);
    const previous = Number(track.style.getPropertyValue('--track-share') || 'NaN');
    const moving = animate && motion && Number.isFinite(previous) && Math.abs(previous - target) > 1e-6;
    track.classList.toggle('track--instant', !moving);
    track.style.setProperty('--track-share', String(target));
    placeMarkText();
    if (!moving) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      resolveFlight = resolve;
      flightTimer = later(settleFlight, TRACK_FLIGHT_MS);
    });
  }

  function boost() {
    if (!motion) {
      return;
    }
    replayClass(rocket, 'track-rocket--boost');
    later(() => rocket.classList.remove('track-rocket--boost'), BOOST_MS);
  }

  // Den gamle "flyer": guldtekst, der svæver op fra raketten.
  function say(text) {
    rocket.querySelector('.track-flyer')?.remove();
    const flyer = element('span', 'track-flyer', [String(text ?? '')]);
    rocket.prepend(flyer);
    // Uden bevægelse falmer teksten ikke ud, men den skal stadig væk igen efter samme tid.
    later(() => flyer.remove(), SAY_MS);
  }

  function celebrate(kind, markShare) {
    if (!motion) {
      return;
    }
    if (kind === 'goal') {
      replayClass(planet, 'track-planet--party');
      return;
    }
    if (kind !== 'milestone' || !markNodes.length) {
      return;
    }
    let best = 0;
    currentMarks.forEach((mark, index) => {
      if (Math.abs(mark.share - markShare) < Math.abs(currentMarks[best].share - markShare)) {
        best = index;
      }
    });
    replayClass(markNodes[best].node, 'track-mark--pulse');
  }

  function onClick() {
    onRocketTap();
  }
  rocket.addEventListener('click', onClick);

  function setPaused(paused) {
    frame.classList.toggle('track-frame--paused', Boolean(paused));
  }

  // Banens længde følger containeren; teksten under raketten måles om, når den ændrer sig.
  const resizeObserver = new ResizeObserver(() => placeMarkText());
  resizeObserver.observe(frame);

  function destroy() {
    settleFlight();
    for (const timer of timers) {
      clearTimeout(timer);
    }
    timers.clear();
    resizeObserver.disconnect();
    rocket.removeEventListener('click', onClick);
    frame.remove();
  }

  renderMarks(marks);
  setShare(share, { animate: false });

  return { node: frame, setShare, setMarks: (next) => renderMarks(next), boost, say, celebrate, setPaused, destroy };
}

// --- Rejsekortet: hele turen på én stribe --------------------------------------
//
// På en smal skærm følger 3D-kameraet raketten tæt, så barnet aldrig ser hele vejen eller præmien.
// Kortet under scenen viser hele turen på én gang og flytter sin lille raket i takt med den store.

// Samme flyvetid og kurve som raketten i scenen (scene.js: setShare) og på 2D-banen.
function flightMs(mode, distance) {
  return mode === '3d' ? Math.round(Math.min(3.2, 1.3 + distance * 9) * 1000) : TRACK_FLIGHT_MS;
}

function createMap(host, { share, marks, startLabel, goalLabel, motion }) {
  const fill = element('i', 'journey-map__fill');
  const rocket = element('span', 'journey-map__rocket', [rocketSvg()]);
  const stopLayer = element('div', 'journey-map__stops');
  const start = mapStop('journey-map__stop--start', 0, startLabel);
  const goal = mapStop('journey-map__stop--goal', 1, goalLabel, '🎁');
  const rail = element('div', 'journey-map__rail', [fill, stopLayer, rocket]);
  host.classList.add('journey-map');
  host.classList.toggle('journey-map--static', !motion);
  host.setAttribute('aria-hidden', 'true');
  host.replaceChildren(rail);

  let shown = share;
  let markStops = [];

  function mapStop(modifier, at, label, face = '') {
    const node = element('div', modifier ? `journey-map__stop ${modifier}` : 'journey-map__stop', [element('i', '', face ? [face] : []), element('small', '', [label])]);
    node.style.setProperty('--at', String(at));
    return node;
  }

  // Det nåede er guld med flueben; det næste stoppested blinker blidt, så man ved, hvor man skal hen.
  function paintStops() {
    const next = markStops.find((entry) => !entry.reached);
    for (const entry of markStops) {
      entry.node.classList.toggle('is-done', entry.reached);
      entry.node.classList.toggle('is-next', entry === next);
    }
    goal.classList.toggle('is-next', !next && shown < 1);
    goal.classList.toggle('is-done', shown >= 1);
  }

  // Siden kalder ved hver ændring: stoppestederne bygges kun om, når de flytter sig — ellers ville
  // det blide blink starte forfra hver gang.
  function setMarks(next) {
    const sameLayout = next.length === markStops.length
      && next.every((mark, index) => Math.abs(mark.share - markStops[index].share) < 1e-6 && mark.label === markStops[index].label);
    if (!sameLayout) {
      markStops = next.map((mark) => ({ node: mapStop('', mark.share, mark.label), share: mark.share, label: mark.label }));
      stopLayer.replaceChildren(start, ...markStops.map((entry) => entry.node), goal);
    }
    next.forEach((mark, index) => {
      markStops[index].reached = mark.reached;
    });
    paintStops();
  }

  function setShare(value, { animate, mode }) {
    const ms = animate && motion ? flightMs(mode, Math.abs(value - shown)) : 0;
    rail.style.setProperty('--map-ms', `${ms}ms`);
    rail.classList.toggle('journey-map__rail--track', mode !== '3d');
    rail.style.setProperty('--map-share', String(value));
    rail.classList.toggle('journey-map__rail--arrived', value >= 1);
    shown = value;
    paintStops();
  }

  setMarks(marks);
  setShare(share, { animate: false, mode: 'loading' });
  return { setShare, setMarks };
}

// --- Værten ------------------------------------------------------------------

export function createJourney(container, options = {}) {
  const settings = {
    share: 0,
    marks: [],
    startLabel: 'Start',
    goalLabel: 'Præmien',
    mode: 'auto',
    reducedMotion: false,
    still: false,
    onRocketTap: () => {},
    onRideChange: () => {},
    mapContainer: null,
    ...options
  };
  const motion = !settings.reducedMotion && !settings.still;
  const latest = { share: clamp01(settings.share), marks: normalizeMarks(settings.marks) };
  const mapContainer = settings.mapContainer;
  const map = mapContainer
    ? createMap(mapContainer, { ...latest, startLabel: settings.startLabel, goalLabel: settings.goalLabel, motion })
    : null;
  const showMapFor = (width) => {
    if (mapContainer) {
      mapContainer.hidden = width > MAP_MAX_WIDTH;
    }
  };
  showMapFor(container.clientWidth);

  let current = 'loading';
  let destroyed = false;
  let paused = false;
  let scene = null;
  let layer = null;
  let sceneNode = null;
  let canvas = null;
  let track = null;
  let readyTimer = 0;
  let readyTimeoutDue = false;
  // Den frist, der gælder lige nu: først for at hente modulerne, så for at bygge scenen.
  let readyLimit = { ms: LOAD_TIMEOUT_MS, reason: `3D-scenen blev ikke hentet inden for ${LOAD_TIMEOUT_MS / 1000} sekunder` };
  let contextTimer = 0;
  let fadeTimer = 0;
  let hasSize = false;
  let readySeen = false;
  let resolveReady;
  const ready = new Promise((resolve) => {
    resolveReady = resolve;
  });

  const hostClasses = ['journey-host'];
  if (!motion) {
    hostClasses.push('journey-host--static');
  }
  container.classList.add(...hostClasses);
  // Mens scenen gør klar, siger pladsholderen det med få ord (skærmlæsere hører rejsen bagefter).
  const placeholder = element('div', 'journey-loading', [element('span', 'journey-loading__text', ['Raketten gør klar …'])]);
  placeholder.setAttribute('aria-hidden', 'true');
  container.append(placeholder);

  // Ventetiden tæller kun, mens containeren kan ses: en skjult fane må ikke ende i 2D.
  const sizeObserver = new ResizeObserver((entries) => {
    const box = entries[entries.length - 1].contentRect;
    hasSize = box.width > 0 && box.height > 0;
    if (hasSize) {
      showMapFor(box.width);
    }
    if (hasSize && readyTimeoutDue) {
      readyTimeoutDue = false;
      armReadyTimer();
    }
  });
  sizeObserver.observe(container);

  function armReadyTimer(limit = readyLimit) {
    readyLimit = limit;
    clearTimeout(readyTimer);
    readyTimer = setTimeout(() => {
      if (current !== 'loading') {
        return;
      }
      if (!hasSize) {
        readyTimeoutDue = true;
        return;
      }
      fallback(limit.reason);
    }, limit.ms);
  }

  function removePlaceholder() {
    placeholder.remove();
  }

  // En flyvetur kræver 3D og bevægelse: uden bevægelse står scenen stille, og turen kan ikke ses.
  const rideable = () => !destroyed && current === '3d' && motion;
  let rideShown = false;

  function announceRide() {
    const now = rideable();
    if (now !== rideShown) {
      rideShown = now;
      settings.onRideChange(now);
    }
  }

  function settle(mode) {
    current = mode;
    resolveReady(mode);
    announceRide();
  }

  function showTrack() {
    track = createTrack({
      share: latest.share,
      marks: latest.marks,
      startLabel: settings.startLabel,
      goalLabel: settings.goalLabel,
      motion,
      onRocketTap: () => settings.onRocketTap()
    });
    track.setPaused(paused);
    container.append(track.node);
    removePlaceholder();
    settle('2d');
  }

  function teardownScene() {
    clearTimeout(readyTimer);
    clearTimeout(contextTimer);
    clearTimeout(fadeTimer);
    if (canvas) {
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      canvas = null;
    }
    if (sceneNode) {
      sceneNode.removeEventListener('scene:ready', onSceneReady);
      sceneNode.removeEventListener('scene:rockettap', onSceneTap);
    }
    if (scene) {
      try {
        scene.destroy();
      } catch {
        // En scene, der allerede er gået i stykker, skal ikke vælte siden.
      }
      scene = null;
    }
    layer?.remove();
    layer = null;
    sceneNode = null;
  }

  function fallback(reason) {
    if (destroyed || current === '2d') {
      return;
    }
    console.info(`Rumrejsen vises i 2D: ${reason}`);
    teardownScene();
    showTrack();
  }

  function onSceneReady() {
    if (destroyed || current !== 'loading') {
      return;
    }
    if (!scene) {
      // Første billede kom, før createScene var færdig: vis det, så snart scenen er overtaget.
      readySeen = true;
      return;
    }
    clearTimeout(readyTimer);
    layer.classList.add('is-visible');
    if (motion) {
      fadeTimer = setTimeout(removePlaceholder, FADE_MS + 50);
    } else {
      removePlaceholder();
    }
    settle('3d');
  }

  function onSceneTap() {
    settings.onRocketTap();
  }

  function onContextLost() {
    clearTimeout(contextTimer);
    contextTimer = setTimeout(() => fallback('WebGL-forbindelsen gik tabt'), CONTEXT_LOSS_TIMEOUT_MS);
  }

  function onContextRestored() {
    clearTimeout(contextTimer);
  }

  async function startScene() {
    if (!hasWebGL2()) {
      fallback('WebGL2 er ikke tilgængelig');
      return;
    }
    armReadyTimer();
    // Mens scenens filer hentes, er rejsen mærket med data-fetching: så længe venter en ny udgave
    // af appen med at tage over (isSafe i src/ui/update.js).
    container.dataset.fetching = '';
    let module;
    try {
      module = await import('../scene/scene.js');
    } catch {
      fallback('3D-scenen kunne ikke hentes');
      return;
    } finally {
      delete container.dataset.fetching;
    }
    if (destroyed || current !== 'loading') {
      return;
    }
    if (!module.isSupported()) {
      fallback('WebGL2 er ikke tilgængelig');
      return;
    }
    // Modulerne er hentet; nu tæller kun tiden til scenens første billede.
    armReadyTimer({ ms: READY_TIMEOUT_MS, reason: `scenen blev ikke klar inden for ${READY_TIMEOUT_MS / 1000} sekunder` });
    layer = element('div', 'journey-layer');
    sceneNode = element('div', 'journey-scene');
    layer.append(sceneNode);
    container.append(layer);
    sceneNode.addEventListener('scene:ready', onSceneReady);
    sceneNode.addEventListener('scene:rockettap', onSceneTap);
    let created;
    try {
      created = await module.createScene(sceneNode, {
        share: latest.share,
        marks: latest.marks,
        startLabel: settings.startLabel,
        goalLabel: settings.goalLabel,
        reducedMotion: settings.reducedMotion,
        still: settings.still
      });
    } catch {
      fallback('3D-scenen kunne ikke starte');
      return;
    }
    if (destroyed || current === '2d' || !layer) {
      // Vi er gået videre imens; den sene scene ryddes op med det samme.
      try {
        created.destroy();
      } catch {
        // Intet at gøre.
      }
      return;
    }
    scene = created;
    // Kald, der kom mens scenen blev bygget, når frem nu.
    scene.setMarks(latest.marks);
    scene.setShare(latest.share, { animate: false });
    scene.setPaused(paused);
    canvas = sceneNode.querySelector('canvas');
    if (canvas) {
      canvas.addEventListener('webglcontextlost', onContextLost);
      canvas.addEventListener('webglcontextrestored', onContextRestored);
    }
    if (readySeen) {
      onSceneReady();
    }
  }

  let cancelStart = () => {};
  if (settings.mode === '2d') {
    showTrack();
  } else {
    // Scenen bygges først, når siden har fået sit første billede. At hente og bygge den kan optage
    // en langsom enhed i flere sekunder, og imens skal tallene og kortene allerede stå på skærmen.
    // En fane i baggrunden tegner ikke; dér starter scenen, når fanen bliver vist.
    cancelStart = afterNextPaint(() => {
      startScene().catch(() => fallback('3D-scenen kunne ikke starte'));
    });
  }

  // Hvem der skal have et kald lige nu: scenen, banen eller ingen (under indlæsning).
  function target() {
    if (destroyed) {
      return null;
    }
    if (current === '3d') {
      return scene;
    }
    if (current === '2d') {
      return track;
    }
    return null;
  }

  return {
    ready,
    mode: () => current,
    canRide: rideable,
    setShare(share, { animate = true } = {}) {
      if (destroyed) {
        return Promise.resolve();
      }
      latest.share = clamp01(share);
      const receiver = target();
      // Under indlæsningen springer scenen til tallet, når den kommer — så kortet gør det samme.
      map?.setShare(latest.share, { animate: animate && Boolean(receiver), mode: current });
      return receiver ? receiver.setShare(latest.share, { animate }) : Promise.resolve();
    },
    setMarks(marks) {
      if (destroyed) {
        return;
      }
      latest.marks = normalizeMarks(marks);
      map?.setMarks(latest.marks);
      target()?.setMarks(latest.marks);
    },
    boost() {
      target()?.boost();
    },
    say(text) {
      target()?.say(text);
    },
    celebrate(kind, markShare) {
      target()?.celebrate(kind, markShare);
    },
    ride() {
      return rideable() ? scene.ride() : Promise.resolve();
    },
    // Afslutter en igangværende tur: kameraet glider roligt hjem, og ride() svarer bagefter.
    stopRide() {
      if (rideable()) {
        scene.stopRide();
      }
    },
    setPaused(value) {
      if (destroyed) {
        return;
      }
      paused = Boolean(value);
      target()?.setPaused(paused);
    },
    destroy() {
      if (destroyed) {
        return;
      }
      destroyed = true;
      cancelStart();
      teardownScene();
      track?.destroy();
      track = null;
      sizeObserver.disconnect();
      container.replaceChildren();
      container.classList.remove(...hostClasses);
      if (mapContainer) {
        mapContainer.replaceChildren();
        mapContainer.classList.remove('journey-map', 'journey-map--static');
        mapContainer.hidden = true;
      }
    }
  };
}
