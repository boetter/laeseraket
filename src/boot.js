// En vej ud, når appen ikke kan starte. Et lille, klassisk script (intet modul), så det kører,
// selv om appens moduler ikke kan hentes eller ikke passer sammen. Har appen ikke meldt, at den
// er startet (data-started på <html>, sat af main.js), efter START_WAIT, eller fejler
// hovedmodulet, vises en venlig besked med "Prøv igen" i forsidens tomme felt.
// Alt er gemt i localStorage, før noget vises: beskeden lover kun det, der er sandt.
(function boot(win, doc) {
  'use strict';
  var START_WAIT = 12000;  // så længe får appen til at starte, selv på en langsom telefon
  var ERROR_GRACE = 1500;  // en fejl under opstarten: et øjeblik til at se, om appen alligevel kom op
  var RETRY_WAIT = 6000;   // "Prøv igen" genindlæser altid inden for så lang tid — også uden net
  var root = doc.documentElement;
  var shown = false;
  var started = function () { return root.hasAttribute('data-started'); };

  function show() {
    if (shown || started()) return;
    var home = doc.getElementById('home');
    if (!home) return;
    shown = true;
    var box = doc.createElement('div');
    box.className = 'empty-state boot-failure';
    box.setAttribute('role', 'alert');
    var icon = doc.createElement('span');
    icon.className = 'empty-state__icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = '🛠️';
    var title = doc.createElement('b');
    title.textContent = 'Raketten kunne ikke starte.';
    var text = doc.createElement('span');
    text.textContent = 'Tjek nettet, og prøv igen. Jeres bøger er ikke væk — de ligger trygt gemt.';
    var button = doc.createElement('button');
    button.type = 'button';
    button.className = 'btn';
    button.textContent = 'Prøv igen';
    button.addEventListener('click', function () {
      button.disabled = true;
      retry();
    });
    box.append(icon, title, text, button);
    home.hidden = false;
    home.replaceChildren(box);
  }

  // En i stykker gået udgave må aldrig efterlade enheden: "Prøv igen" spørger efter en ny udgave
  // og lader en ventende tage over, før siden genindlæses. Uden net, eller hvis spørgsmålet
  // hænger, genindlæses der alligevel efter RETRY_WAIT. Lukkes alle faner, tager en ventende
  // udgave også over af sig selv — det er browserens egen regel, og den røres ikke.
  function retry() {
    var done = false;
    var reload = function () {
      if (done) return;
      done = true;
      win.location.reload();
    };
    win.setTimeout(reload, RETRY_WAIT);
    var sw = win.navigator.serviceWorker;
    if (!sw || !sw.getRegistration) return reload();
    sw.getRegistration().then(function (registration) {
      if (!registration) return reload();
      var takeOver = function () {
        var waiting = registration.waiting;
        if (!waiting) return reload();
        sw.addEventListener('controllerchange', reload);
        waiting.postMessage({ type: 'take-over' });
      };
      return registration.update().then(function () {
        var installing = registration.installing;
        if (!installing) return takeOver();
        installing.addEventListener('statechange', function () {
          if (installing.state === 'installed' || installing.state === 'redundant') takeOver();
        });
      }, takeOver);
    }).catch(reload);
  }

  win.setTimeout(show, START_WAIT);
  // Kan hovedmodulet (eller et af dem, det importerer) ikke hentes, ved vi det med det samme.
  var main = doc.querySelector('script[type="module"][src$="/src/ui/main.js"]');
  if (main) main.addEventListener('error', show);
  // Passer modulerne ikke sammen, eller kaster et af dem under opstarten, ender fejlen her.
  win.addEventListener('error', function () {
    if (!started()) win.setTimeout(show, ERROR_GRACE);
  });
})(window, document);
