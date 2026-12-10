import { UI_KEY } from '../config.js';

// Indstillinger der kun gælder denne enhed og aldrig synkroniseres:
//   reader       den læser man sidst kiggede på under Boghylder
//   journeyMode  'auto' | '3d' | '2d' — hvordan rumrejsen vises
//   owed         fejringer, der står i kø og endnu ikke er vist: { 'milestone:50': true, … } —
//                true, når bedriften var enhedens egen. Så mister en lukket fane ikke festen (se celebrate.js).
//                (Den ældre 'seen' bruges ikke længere; står den gemt, får den lov at blive.)
//   lost         fejrede bedrifter, der holdt op med at holde: { 'milestone:50': tidspunkt i ms }.
//                Kommer de igen inden for få minutter, er det ikke nyt (se trackLost i changes.js)
//   primed       false, indtil enheden første gang har hentet familiens data (se main.js)
//   welcomed     true, når enheden har set (eller ikke skal se) hilsenen om den nye udgave
const DEFAULTS = { reader: '', journeyMode: 'auto', owed: {}, lost: {}, primed: false, welcomed: false };

const isMap = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const withDefaults = stored => {
  const values = { ...DEFAULTS, ...stored };
  for (const key of ['owed', 'lost']) if (!isMap(values[key])) values[key] = {};
  return values;
};

// Det, der står på disken lige nu. Ulæselige indstillinger er ikke data, vi skal redde: start
// forfra. Kan lageret slet ikke læses, gælder det, fanen selv husker (fallback).
function readStored(storage, fallback) {
  let text;
  try {
    text = storage.getItem(UI_KEY);
  } catch {
    return fallback;
  }
  try {
    const stored = JSON.parse(text);
    return isMap(stored) ? stored : {};
  } catch {
    return {};
  }
}

// events: hvor 'storage' høres, når en anden fane på enheden har gemt sine indstillinger.
export function createPrefs(storage = globalThis.localStorage, events = globalThis) {
  let values = withDefaults(readStored(storage, {}));
  const listeners = new Set();
  // Det, et fuldt lager ikke kunne gemme: det gælder så kun, til siden lukkes.
  const unsaved = {};

  // En anden fane har gemt: get() følger med, så denne fane aldrig regner videre på en gammel værdi.
  events?.addEventListener?.('storage', event => {
    if (event.key === UI_KEY || event.key === null) values = withDefaults({ ...readStored(storage, values), ...unsaved });
  });

  return {
    get: key => values[key],
    // Kun den ene nøgle skrives, oven i det, der står på disken nu: en anden fanes indstillinger
    // må aldrig blive overskrevet med det, denne fane huskede.
    set(key, value) {
      const stored = { ...readStored(storage, values), [key]: value };
      try {
        storage.setItem(UI_KEY, JSON.stringify(stored));
        delete unsaved[key];
      } catch {
        unsaved[key] = value;
      }
      values = withDefaults({ ...stored, ...unsaved });
      for (const listener of listeners) listener(key, value);
    },
    // listener(key, value) kaldes efter hver set(). Svaret er en funktion, der melder fra igen.
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
}
