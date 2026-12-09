import { button, el } from './dom.js';

// Den lille besked nederst på skærmen ("Bogen er tilføjet") — med en valgfri knap,
// fx "Fortryd". node er et tomt element med role="status", så skærmlæsere læser den op.
export function createNotice(node) {
  let timer = 0;

  function clear() {
    clearTimeout(timer);
    node.replaceChildren();
  }

  // action = { label, run }. Beskeder med en knap bliver stående længere, så man kan nå den.
  return function announce(message, { action = null, duration = 5000 } = {}) {
    clear();
    if (!message) return;
    const parts = [el('span', {}, message)];
    if (action) {
      parts.push(button(action.label, () => {
        clear();
        action.run();
      }, 'btn btn--small btn--gold'));
    }
    node.replaceChildren(...parts);
    timer = setTimeout(clear, action ? Math.max(duration, 9000) : duration);
  };
}
