import { el } from './dom.js';

// Lyd, konfetti og stjernehimmel. Alt her er pynt: går noget galt (ingen lyd-tilladelse,
// intet lærred), skal appen bare fortsætte uden.
//   isMuted():       spørger appen, om lyden er slået fra
//   reducedMotion(): true, når der ikke må være bevægelse (systemindstilling eller ?still)

const COLORS = ['#FF6B35', '#FFC94D', '#FF7AC3', '#6FB4FF', '#5CE08A', '#fff'];

export function createFx({ canvas, isMuted = () => false, reducedMotion = () => false } = {}) {
  /* ---------- lyd ---------- */
  let audio = null;

  function tone(frequency, delay = 0, { type = 'triangle', length = .35, volume = .14 } = {}) {
    if (isMuted()) return;
    try {
      audio ||= new AudioContext();
      // Browseren sætter lyden på pause, indtil nogen har rørt siden; resume() er gratis at kalde.
      if (audio.state === 'suspended') audio.resume();
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      const at = audio.currentTime + delay;
      oscillator.type = type;
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(.0001, at);
      gain.gain.exponentialRampToValueAtTime(volume, at + .02);
      gain.gain.exponentialRampToValueAtTime(.0001, at + length);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start(at);
      oscillator.stop(at + length + .05);
    } catch {
      // lyd er pynt — appen skal virke uden
    }
  }

  // Raketten letter: én varm tone, som i den gamle app.
  const whoosh = () => tone(330);
  // Et lille "pling" til de små glæder: bogmærket flyttet, en bog på hylden.
  const pling = () => { tone(880, 0, { length: .22, volume: .09 }); tone(1320, .07, { length: .25, volume: .07 }); };
  // En blød tone, når noget åbner eller vælges.
  const pop = () => tone(520, 0, { type: 'sine', length: .12, volume: .06 });
  // Milepæl! big: endnu en tone på toppen (når hele målet er nået).
  const fanfare = (big = false) => [523, 659, 784, 1047, ...(big ? [1319] : [])].forEach((frequency, index) => tone(frequency, index * .12));

  /* ---------- konfetti ---------- */
  const context = canvas?.getContext?.('2d') ?? null;
  let particles = [];
  let running = false;

  function size() {
    if (!canvas) return;
    canvas.width = innerWidth * devicePixelRatio;
    canvas.height = innerHeight * devicePixelRatio;
  }

  function loop() {
    context.clearRect(0, 0, canvas.width, canvas.height);
    particles = particles.filter(particle => particle.life > 0);
    for (const particle of particles) {
      particle.x += particle.vx;
      particle.y += particle.vy;
      particle.vy += .22 * devicePixelRatio;
      particle.spin += particle.turn;
      particle.life -= .012;
      context.save();
      context.globalAlpha = Math.max(0, particle.life);
      context.translate(particle.x, particle.y);
      context.rotate(particle.spin);
      context.fillStyle = particle.color;
      context.fillRect(-particle.size / 2, -particle.size * .3, particle.size, particle.size * .6);
      context.restore();
    }
    if (particles.length) requestAnimationFrame(loop);
    else running = false;
  }

  // count: antal stykker. x og y: hvor på skærmen de springer ud (andele 0..1).
  function burst(count = 60, { x = .5, y = .3 } = {}) {
    if (!context || reducedMotion()) return;
    const scale = devicePixelRatio;
    for (let index = 0; index < count; index++) {
      particles.push({
        x: canvas.width * x,
        y: canvas.height * y,
        vx: (Math.random() - .5) * 16 * scale,
        vy: (Math.random() * -10 - 4) * scale,
        life: 1,
        color: COLORS[index % COLORS.length],
        size: (Math.random() * 7 + 4) * scale,
        spin: Math.random() * Math.PI,
        turn: (Math.random() - .5) * .4
      });
    }
    if (!running) {
      running = true;
      requestAnimationFrame(loop);
    }
  }

  size();
  addEventListener('resize', size);

  return { whoosh, pling, pop, fanfare, burst };
}

// Stjernehimlen bag hele siden: små prikker, der blinker i hver sin takt.
export function scatterStars(node, count = 110) {
  const stars = [];
  for (let index = 0; index < count; index++) {
    const size = `${Math.random() * 2.2 + 1}px`;
    stars.push(el('i', {
      class: 'star',
      vars: { left: `${Math.random() * 100}%`, top: `${Math.random() * 100}%`, width: size, height: size, '--duration': `${Math.random() * 3 + 2}s`, '--delay': `${-Math.random() * 5}s` }
    }));
  }
  node.replaceChildren(...stars);
}
