// Tjek af hele projektet før en udgivelse:
//   - syntaks i alle JavaScript-filer, så nye filer aldrig bliver glemt;
//   - color-mix() i stilarkene har altid en almindelig farve at falde tilbage på (iOS 15);
//   - forsiden beder ikke browseren hente filer på forhånd (Safari ville genbruge dem efter en ny udgave).
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT_FILES = ['sw.js'];
const DIRECTORIES = ['src', 'netlify', 'scripts', 'e2e', 'dev', 'test'];
const SKIP = new Set(['node_modules', 'dist', 'vendor', 'fixtures']);
const EXTENSIONS = new Set(['.js', '.mjs', '.cjs']);
const STYLE_DIRECTORIES = ['css', 'src'];

async function exists(file) {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

async function collect(directory, extensions = EXTENSIONS) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (SKIP.has(entry.name) || entry.name.startsWith('.')) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await collect(full, extensions));
    else if (entry.isFile() && extensions.has(path.extname(entry.name))) files.push(full);
  }
  return files;
}

/* ---------- color-mix() med en farve at falde tilbage på ---------- */

// iOS og iPadOS 15 (de arvede iPads og iPhones) kender ikke color-mix() og smider hele
// deklarationen væk: knapper, rør, avatarer og søjler bliver usynlige. Derfor skal hver almindelig
// deklaration med color-mix() have en deklaration af samme egenskab uden color-mix() lige foran
// sig. En custom property (--x) holder ikke den regel: værdien godtages og fejler først, hvor den
// bruges. Den skal derfor stå i en @supports (color: color-mix(…))-blok, med den almindelige værdi
// uden for blokken.
const SUPPORTS_MIX = /^@supports\s*\(\s*color\s*:\s*color-mix\(/;

// Kommentarer bliver til mellemrum, så linjenumre og positioner passer bagefter.
const blankComments = source => source.replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '));

export function colorMixProblems(source, file = 'stilark') {
  const text = blankComments(source);
  const problems = [];
  const stack = [{ prelude: '', declarations: [] }];
  const lineAt = index => text.slice(0, index).split('\n').length;
  let start = 0;
  let depth = 0;
  let quote = '';

  const declaration = (from, to) => {
    const raw = text.slice(from, to);
    const match = raw.match(/^\s*([-\w]+)\s*:([\s\S]*)$/);
    if (!match) return;
    const [, property, value] = match;
    const block = stack.at(-1);
    const mixes = value.replace(/"[^"]*"|'[^']*'/g, '').includes('color-mix(');
    const line = lineAt(from + raw.search(/\S/));
    if (mixes && !stack.some(entry => SUPPORTS_MIX.test(entry.prelude))) {
      if (property.startsWith('--')) {
        problems.push({ file, line, message: `${file}:${line}: ${property} bruger color-mix() uden for @supports (color: color-mix(…)) — ældre Safari mister farven, hvor den bruges` });
      } else {
        const before = block.declarations.at(-1);
        if (!before || before.property !== property || before.mixes) {
          problems.push({ file, line, message: `${file}:${line}: ${property} med color-mix() mangler en almindelig ${property} lige foran sig til ældre Safari` });
        }
      }
    }
    block.declarations.push({ property, mixes });
  };

  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quote) {
      if (char === '\\') index++;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === '\'') quote = char;
    else if (char === '(') depth++;
    else if (char === ')') depth = Math.max(0, depth - 1);
    else if (depth > 0) continue;
    else if (char === '{') {
      stack.push({ prelude: text.slice(start, index).trim(), declarations: [] });
      start = index + 1;
    } else if (char === ';') {
      declaration(start, index);
      start = index + 1;
    } else if (char === '}') {
      declaration(start, index);
      if (stack.length > 1) stack.pop();
      start = index + 1;
    }
  }
  return problems;
}

/* ---------- forhåndshentning ---------- */

// Forsiden må ikke bede browseren hente filer på forhånd (rel="modulepreload" eller rel="preload").
// Safaris motor beholder en forhåndshentet fil i hukommelsen og bruger den igen, når siden
// genindlæses — uden at spørge hverken nettet eller service workeren, også når serveren siger
// no-store. Efter en ny udgave ville den nye forside så køre med de gamle moduler, og efter en
// tilbagerulning ville den gamle app køre med de nye. Målt i WebKit: med forhåndshentning hentes
// modulerne ikke igen ved location.reload(), uden gør de. Scenarie 10 og 19 fanger det samme.
export function preloadProblems(root = ROOT) {
  const page = readFileSync(path.join(root, 'index.html'), 'utf8');
  const problems = [];
  for (const [tag] of page.matchAll(/<link\b[^>]*>/gi)) {
    const rel = tag.match(/\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const kinds = (rel?.[1] ?? rel?.[2] ?? rel?.[3] ?? '').toLowerCase().split(/\s+/);
    if (kinds.includes('modulepreload') || kinds.includes('preload')) {
      problems.push(`index.html: filer må ikke hentes på forhånd — Safari genbruger dem efter en ny udgave: ${tag}`);
    }
  }
  return problems;
}

/* ---------- det hele ---------- */

async function main() {
  const files = [];
  for (const name of ROOT_FILES) {
    const full = path.join(ROOT, name);
    if (await exists(full)) files.push(full);
  }
  for (const name of DIRECTORIES) {
    const full = path.join(ROOT, name);
    if (await exists(full)) files.push(...await collect(full));
  }
  files.sort();

  for (const file of files) {
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (result.status !== 0) {
      console.error(`✗ Syntaksfejl i ${path.relative(ROOT, file)}`);
      console.error((result.stderr || result.stdout || '').trim());
      process.exit(1);
    }
  }
  console.log(`✓ ${files.length} filer er syntaktisk i orden.`);

  const sheets = [];
  for (const name of STYLE_DIRECTORIES) sheets.push(...await collect(path.join(ROOT, name), new Set(['.css'])));
  const mixProblems = sheets.sort().flatMap(file => colorMixProblems(readFileSync(file, 'utf8'), path.relative(ROOT, file)));
  if (mixProblems.length) {
    for (const problem of mixProblems) console.error(`✗ ${problem.message}`);
    process.exit(1);
  }
  console.log(`✓ ${sheets.length} stilark: hver color-mix() har en farve at falde tilbage på.`);

  const preload = preloadProblems(ROOT);
  if (preload.length) {
    for (const problem of preload) console.error(`✗ ${problem}`);
    process.exit(1);
  }
  console.log('✓ Forsiden henter ingen filer på forhånd.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
