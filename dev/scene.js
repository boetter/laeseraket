// Testbænk til Rumrejsen. Størrelse og tilstand styres med query-parametre:
// ?w=1180&h=420&share=0.484&still=1&reduced=0&hidden=0
import { createScene, isSupported, DEBUG_LAYOUT } from '../src/scene/scene.js';

const params = new URLSearchParams(location.search);
const width = Number(params.get('w') || 1180);
const height = Number(params.get('h') || 420);
const still = params.get('still') === '1';
const reducedMotion = params.get('reduced') === '1';
const startHidden = params.get('hidden') === '1';
let share = Math.min(1, Math.max(0, Number(params.get('share') ?? 0.484)));
let paused = false;

const MARKS = [
  { share: 0.25, label: '5.000', sub: '25 %' },
  { share: 0.5, label: '10.000', sub: '50 %' },
  { share: 0.75, label: '15.000', sub: '75 %' }
];

function marksFor(value) {
  return MARKS.map((mark) => ({ ...mark, reached: value >= mark.share }));
}

const page = document.getElementById('dev-page');
const wrap = document.getElementById('dev-wrap');
const stage = document.getElementById('stage');
const panel = document.getElementById('panel');
const slider = document.getElementById('share');
const shareOut = document.getElementById('share-out');
const statsOut = document.getElementById('stats');

page.style.padding = '24px';
wrap.style.padding = '16px';
wrap.style.width = 'max-content';
stage.style.width = `${width}px`;
stage.style.height = `${height}px`;
if (startHidden) {
  wrap.style.display = 'none';
}
panel.style.display = 'flex';
panel.style.flexWrap = 'wrap';
panel.style.alignItems = 'center';
panel.style.gap = '10px';
panel.style.marginTop = '14px';
panel.style.font = '500 14px Fredoka, system-ui, sans-serif';
panel.style.color = '#93A0C9';
for (const button of panel.querySelectorAll('button')) {
  button.style.padding = '8px 14px';
  button.style.borderRadius = '999px';
  button.style.border = '1px solid rgba(255,255,255,.18)';
  button.style.background = 'rgba(255,255,255,.07)';
  button.style.cursor = 'pointer';
}
slider.style.width = '220px';
statsOut.style.fontSize = '12px';
statsOut.style.fontFamily = 'ui-monospace, monospace';

function showShare() {
  slider.value = String(share);
  shareOut.textContent = `${(share * 100).toFixed(1)} %`;
}
showShare();

if (!isSupported()) {
  stage.textContent = 'WebGL2 er ikke tilgængelig i denne browser.';
} else {
  stage.addEventListener('scene:ready', () => {
    window.__sceneReady = true;
  });
  stage.addEventListener('scene:rockettap', () => {
    window.__rocketTaps = (window.__rocketTaps || 0) + 1;
  });

  const scene = await createScene(stage, {
    share,
    marks: marksFor(share),
    startLabel: 'Start',
    goalLabel: 'Præmien',
    reducedMotion,
    still
  });
  window.__scene = scene;
  window.__layout = () => scene[DEBUG_LAYOUT]();
  window.__revealStage = () => {
    wrap.style.display = '';
  };

  async function moveTo(value) {
    const before = share;
    share = Math.min(1, Math.max(0, value));
    showShare();
    scene.setMarks(marksFor(share));
    await scene.setShare(share, { animate: !still });
    const crossed = MARKS.filter((mark) => before < mark.share && share >= mark.share);
    for (const mark of crossed) {
      scene.celebrate('milestone', mark.share);
    }
    if (before < 1 && share >= 1) {
      scene.celebrate('goal');
    }
  }

  slider.addEventListener('change', () => {
    moveTo(Number(slider.value));
  });
  document.getElementById('add-book').addEventListener('click', () => {
    scene.boost();
    scene.say('+287 sider');
    moveTo(share + 0.02);
  });
  document.getElementById('milestone').addEventListener('click', () => {
    const reached = MARKS.filter((mark) => share >= mark.share);
    const mark = reached.length ? reached[reached.length - 1] : MARKS[0];
    scene.celebrate('milestone', mark.share);
  });
  document.getElementById('goal').addEventListener('click', () => {
    scene.celebrate('goal');
  });
  document.getElementById('ride').addEventListener('click', () => {
    scene.ride();
  });
  document.getElementById('pause').addEventListener('click', (event) => {
    paused = !paused;
    scene.setPaused(paused);
    event.currentTarget.textContent = paused ? 'fortsæt' : 'pause';
  });

  setInterval(() => {
    const { drawCalls, triangles, points, fps } = scene.stats();
    const { pixelRatio, reduced } = scene.quality();
    statsOut.textContent = `${drawCalls} kald · ${triangles} trekanter · ${points} punkter · ${fps} fps · pr ${pixelRatio}${reduced ? ' (sænket)' : ''}`;
  }, 500);
}
