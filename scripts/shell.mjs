// Appens "skal": alt, forsiden indlæser — stilark, moduler (også dem, der først hentes ved behov),
// skrifter og ikoner. Service workeren henter hele skallen på forhånd, så appen virker uden net.
//
//   node scripts/shell.mjs           viser, om listen SHELL i sw.js passer
//   node scripts/shell.mjs --write   skriver den rigtige liste ind i sw.js
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHELL_PATTERN = /const SHELL = (\[[\s\S]*?\]);/;

const read = (root, url) => readFileSync(path.join(root, url), 'utf8');
const resolveFrom = (fromUrl, reference) => new URL(reference, `https://app.test${fromUrl}`).pathname;

// Adresserne på alt, en fil selv henter.
export function references(root, url) {
  const source = read(root, url);
  const found = [];
  if (url.endsWith('.html')) {
    for (const match of source.matchAll(/<(?:link|script)\b[^>]*?\b(?:href|src)="([^"]+)"/g)) found.push(match[1]);
  } else if (url.endsWith('.css')) {
    for (const match of source.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) found.push(match[1]);
    for (const match of source.matchAll(/@import\s+['"]([^'"]+)['"]/g)) found.push(match[1]);
  } else if (url.endsWith('.js') && !url.startsWith('/vendor/')) {
    // Biblioteker i vendor/ er selvstændige filer; deres indhold gennemsøges ikke.
    for (const match of source.matchAll(/(?:^|[\s;])(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g)) found.push(match[1]);
    for (const match of source.matchAll(/(?:^|[\s;])import\s*['"]([^'"]+)['"]/g)) found.push(match[1]);
    for (const match of source.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) found.push(match[1]);
  } else if (url.endsWith('.webmanifest')) {
    for (const icon of JSON.parse(source).icons ?? []) found.push(icon.src);
  }
  return found.filter(reference => !/^(data:|https?:|#)/.test(reference)).map(reference => resolveFrom(url, reference));
}

// Alt, der kan nås fra forsiden. Kaster en fejl, hvis appen henter en fil, der ikke findes.
export function reachable(root = ROOT, entry = '/index.html') {
  const seen = new Set();
  const queue = [entry];
  while (queue.length) {
    const url = queue.pop();
    if (seen.has(url)) continue;
    if (!existsSync(path.join(root, url))) throw new Error(`${url} bliver indlæst af appen, men findes ikke`);
    seen.add(url);
    queue.push(...references(root, url));
  }
  return seen;
}

// Listen, som den skal stå i sw.js: "/" først, resten alfabetisk.
export const shellFiles = (root = ROOT) => ['/', ...[...reachable(root)].sort()];

export function readShell(root = ROOT) {
  const match = read(root, 'sw.js').match(SHELL_PATTERN);
  if (!match) throw new Error('sw.js skal indeholde "const SHELL = [...]"');
  return JSON.parse(match[1].replaceAll("'", '"'));
}

export function writeShell(root = ROOT) {
  const files = shellFiles(root);
  const list = `[\n${files.map(url => `  '${url}'`).join(',\n')}\n]`;
  const source = read(root, 'sw.js');
  if (!SHELL_PATTERN.test(source)) throw new Error('sw.js skal indeholde "const SHELL = [...]"');
  writeFileSync(path.join(root, 'sw.js'), source.replace(SHELL_PATTERN, () => `const SHELL = ${list};`));
  return files;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--write')) {
    // CACHE-navnet skal ikke røres: byggescriptet stempler det med et fingeraftryk af alle filer.
    console.log(`✓ sw.js har nu ${writeShell().length} filer i SHELL.`);
  } else {
    const wanted = shellFiles();
    const listed = readShell();
    const missing = wanted.filter(url => !listed.includes(url));
    const extra = listed.filter(url => !wanted.includes(url));
    for (const url of missing) console.log(`mangler i SHELL: ${url}`);
    for (const url of extra) console.log(`står i SHELL, men bruges ikke: ${url}`);
    if (missing.length || extra.length) {
      console.log('\nKør "node scripts/shell.mjs --write" for at rette listen.');
      process.exit(1);
    }
    console.log(`✓ SHELL i sw.js passer (${listed.length} filer).`);
  }
}
