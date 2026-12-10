import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { colorMixProblems, preloadProblems } from '../scripts/check.mjs';

// npm run check holder øje med to ting, der ellers kun ses i Safari: color-mix() uden almindelig
// farve foran sig (en gammel iPad), og filer, forsiden henter på forhånd (Safari genbruger dem
// efter en ny udgave).

const root = path.resolve(import.meta.dirname, '..');
const lines = problems => problems.map(problem => problem.line);

test('color-mix: en almindelig deklaration lige foran er nok', () => {
  assert.deepEqual(colorMixProblems('.a { color: red; color: color-mix(in srgb, red 50%, blue); }'), []);
  assert.deepEqual(colorMixProblems(`.a {
  background: linear-gradient(red, blue);
  background:
    linear-gradient(color-mix(in srgb, var(--c) 50%, white), blue);
}`), []);
  // Også i et keyframe-trin.
  assert.deepEqual(colorMixProblems('@keyframes x { 0% { background: red; background: color-mix(in srgb, red 50%, blue); } }'), []);
});

test('color-mix: mangler fallback, siger fil og linje', () => {
  const css = `.a { color: red; }
.b {
  padding: 0;
  border: 1px solid color-mix(in srgb, red 50%, transparent);
}`;
  const problems = colorMixProblems(css, 'css/x.css');
  assert.deepEqual(lines(problems), [4]);
  assert.match(problems[0].message, /^css\/x\.css:4: border /);
});

test('color-mix: fallbacken skal være samme egenskab og stå lige foran', () => {
  assert.deepEqual(lines(colorMixProblems('.a { border-color: red; color: color-mix(in srgb, red 50%, blue); }')), [1]);
  assert.deepEqual(lines(colorMixProblems('.a { color: red; padding: 0; color: color-mix(in srgb, red 50%, blue); }')), [1]);
  // To color-mix efter hinanden: den forreste er ingen fallback.
  assert.deepEqual(lines(colorMixProblems('.a {\n color: color-mix(in srgb, red 50%, blue);\n color: color-mix(in srgb, red 40%, blue);\n}')), [2, 3]);
  // En fallback i en anden regel tæller ikke.
  assert.deepEqual(lines(colorMixProblems('.a { color: red; }\n.b { color: color-mix(in srgb, red 50%, blue); }')), [2]);
});

test('color-mix: custom properties kun inde i @supports', () => {
  assert.deepEqual(lines(colorMixProblems('.a { --edge: red; --edge: color-mix(in srgb, red 50%, black); }')), [1]);
  assert.deepEqual(colorMixProblems(`.a { --edge: red; }
@supports (color: color-mix(in srgb, red, blue)) { .a { --edge: color-mix(in srgb, red 50%, black); } }`), []);
  // I @supports-blokken behøver almindelige egenskaber heller ingen fallback.
  assert.deepEqual(colorMixProblems('@supports (color: color-mix(in srgb, red, blue)) { .a { color: color-mix(in srgb, red 50%, black); } }'), []);
  // "@supports not" er det modsatte og hjælper ikke.
  assert.deepEqual(lines(colorMixProblems('@supports not (color: color-mix(in srgb, red, blue)) { .a { --e: color-mix(in srgb, red 50%, black); } }')), [1]);
});

test('color-mix: kommentarer og tekst i anførselstegn narrer ikke tjekket', () => {
  assert.deepEqual(colorMixProblems('/* color: color-mix(in srgb, red 50%, blue); */ .a { content: "color-mix(;" ; }'), []);
  assert.deepEqual(colorMixProblems('.a { background: url(data:image/svg+xml;utf8,x); color: red; color: color-mix(in srgb, red 50%, blue); }'), []);
});

test('color-mix: alle appens stilark består', () => {
  const sheets = [...readdirSync(path.join(root, 'css')).map(name => `css/${name}`), 'src/scene/scene.css'].filter(name => name.endsWith('.css'));
  for (const sheet of sheets) assert.deepEqual(colorMixProblems(readFileSync(path.join(root, sheet), 'utf8'), sheet), [], sheet);
});

function site(page) {
  const dir = mkdtempSync(path.join(tmpdir(), 'preload-'));
  writeFileSync(path.join(dir, 'index.html'), page);
  return dir;
}

test('forhåndshentning: forsiden må ikke hente filer på forhånd', () => {
  const pages = {
    plain: '<link rel="stylesheet" href="/css/app.css"><link rel="icon" href="/icons/icon.svg"><script type="module" src="/src/ui/main.js"></script>',
    module: '<link rel="modulepreload" href="/src/ui/main.js">',
    script: '<link href="/src/ui/main.js" as="script" rel="preload" crossorigin>',
    style: "<LINK REL='preload' as='style' href='/css/app.css'>",
    bare: '<link rel=modulepreload href=/src/ui/main.js>',
    several: '<link rel="preload stylesheet" href="/css/app.css"><link rel="modulepreload" href="/src/a.js">'
  };
  const dirs = Object.fromEntries(Object.entries(pages).map(([name, page]) => [name, site(page)]));
  try {
    assert.deepEqual(preloadProblems(dirs.plain), []);
    for (const name of ['module', 'script', 'style', 'bare']) {
      const problems = preloadProblems(dirs[name]);
      assert.equal(problems.length, 1, name);
      assert.match(problems[0], /må ikke hentes på forhånd/);
    }
    assert.equal(preloadProblems(dirs.several).length, 2);
  } finally {
    for (const dir of Object.values(dirs)) rmSync(dir, { recursive: true, force: true });
  }
});

test('forhåndshentning: appens egen forside består', () => {
  assert.deepEqual(preloadProblems(root), []);
});
