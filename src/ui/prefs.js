import { UI_KEY } from '../config.js';

// Indstillinger der kun gælder denne enhed og aldrig synkroniseres:
//   reader       den læser man sidst kiggede på under Boghylder
//   journeyMode  'auto' | '3d' | '2d' — hvordan rumrejsen vises
//   seen         de bedrifter (milepæle, rang, medaljer) enheden allerede kender og ikke skal fejre igen
//   primed       false, indtil enheden første gang har hentet familiens data (se main.js)
//   welcomed     true, når enheden har set (eller ikke skal se) hilsenen om den nye udgave
const DEFAULTS = { reader: '', journeyMode: 'auto', seen: [], primed: false, welcomed: false };

export function createPrefs(storage = globalThis.localStorage) {
  let values = { ...DEFAULTS };
  const listeners = new Set();
  try {
    const stored = JSON.parse(storage.getItem(UI_KEY));
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) values = { ...DEFAULTS, ...stored };
  } catch {
    // Ulæselige indstillinger er ikke data, vi skal redde: start forfra.
  }
  if (!Array.isArray(values.seen)) values.seen = [];

  function save() {
    try {
      storage.setItem(UI_KEY, JSON.stringify(values));
    } catch {
      // Fuldt lager: indstillingerne gælder så kun, til siden lukkes.
    }
  }

  return {
    get: key => values[key],
    set(key, value) {
      values = { ...values, [key]: value };
      save();
      for (const listener of listeners) listener(key, value);
    },
    // listener(key, value) kaldes efter hver set(). Svaret er en funktion, der melder fra igen.
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
}
