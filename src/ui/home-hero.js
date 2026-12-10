// Toppen af forsiden: under den store tæller står tallet som almindelig tekst (tælleren selv er
// pynt for skærmlæsere), og mærkaterne fortæller, hvordan familien ligger i forhold til planen.
import { familyStats } from '../derive.js';
import { el } from './dom.js';
import { chip } from './kit.js';
import { heroChips, heroSub } from './home-logic.js';

export function createHero(ctx) {
  const sub = el('p', { id: 'hero-sub', class: 'hero__sub' });
  const chips = el('div', { id: 'hero-chips', class: 'hero__chips' });
  const empty = el('p', { id: 'hero-empty', class: 'hero__empty', hidden: true }, 'Endnu ingen bøger i loggen — tast den første og send raketten afsted.');
  // Forsidens overskrift, kun for skærmlæsere og tastatur: her lander fokus, når man kommer til
  // forsiden fra en anden side (viewHeading i main.js), så man begynder øverst og ikke midt på siden.
  const heading = el('h2', { class: 'sr-only' }, 'Så langt er vi nået');
  const node = el('section', { class: 'hero' }, [heading, sub, chips, empty]);
  let chipSignature = '';

  // På telefonen er mærkaterne én række, man kan skubbe sidelæns. En blød fade ved den kant,
  // hvor der er mere at se, fortæller barnet, at rækken fortsætter.
  function paintFade() {
    const more = chips.scrollWidth - chips.clientWidth;
    chips.classList.toggle('hero__chips--more-start', more > 1 && chips.scrollLeft > 1);
    chips.classList.toggle('hero__chips--more-end', more > 1 && chips.scrollLeft < more - 1);
  }
  chips.addEventListener('scroll', paintFade, { passive: true });
  new ResizeObserver(paintFade).observe(chips);

  function chipNode(entry) {
    if (!entry.action) return chip(entry.text, entry.variant);
    return el('button', { type: 'button', class: `chip chip--${entry.variant} home-chip`, onClick: () => ctx.navigate('shelf') }, entry.text);
  }

  return {
    node,
    update(state, total) {
      const text = heroSub(total);
      if (sub.textContent !== text) sub.textContent = text;
      const family = familyStats(state);
      const list = heroChips(total, family);
      const signature = JSON.stringify(list);
      // Mærkat-knappen kan have fokus: byg kun om, når teksten faktisk er en anden.
      if (signature !== chipSignature) {
        chipSignature = signature;
        chips.replaceChildren(...list.map(chipNode));
        paintFade();
      }
      empty.hidden = family.bookCount > 0;
    }
  };
}
