// Syntakstjek af alle projektets JavaScript-filer, så nye filer aldrig bliver glemt.
import { spawnSync } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT_FILES = ['app.js', 'sw.js'];
const DIRECTORIES = ['src', 'netlify', 'scripts', 'e2e', 'dev', 'test'];
const SKIP = new Set(['node_modules', 'dist', 'vendor', 'fixtures']);
const EXTENSIONS = new Set(['.js', '.mjs', '.cjs']);

async function exists(file) {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

async function collect(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (SKIP.has(entry.name) || entry.name.startsWith('.')) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await collect(full));
    else if (entry.isFile() && EXTENSIONS.has(path.extname(entry.name))) files.push(full);
  }
  return files;
}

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
