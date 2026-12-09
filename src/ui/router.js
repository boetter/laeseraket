// Fanerne følger adressens #-del: tilbage-knappen virker, og man kan gå direkte
// til en hylde med fx #shelf/hugo.
export const VIEWS = ['home', 'shelf', 'stats', 'admin'];

export function parseRoute(hash) {
  const [view, rawParam = ''] = String(hash ?? '').replace(/^#\/?/, '').split('/');
  let param = rawParam;
  try {
    param = decodeURIComponent(rawParam);
  } catch {
    param = '';
  }
  return VIEWS.includes(view) ? { view, param } : { view: 'home', param: '' };
}

export const routeHash = (view, param = '') => `#${view}${param ? `/${encodeURIComponent(param)}` : ''}`;

export function createRouter(onRoute) {
  const apply = () => onRoute(parseRoute(location.hash));
  addEventListener('hashchange', apply);
  return {
    start: apply,
    current: () => parseRoute(location.hash),
    // Samme adresse igen udløser ikke hashchange, så den vises direkte.
    go(view, param = '') {
      const hash = routeHash(view, param);
      if (location.hash === hash) apply();
      else location.hash = hash;
    }
  };
}
