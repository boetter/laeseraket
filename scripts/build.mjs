// Bygger den færdige app i dist/.
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, stampApp } from './shell.mjs';

const COPY = ['index.html', 'manifest.webmanifest', 'sw.js', 'css', 'src', 'icons', 'fonts', 'vendor'];

// Cachenavnet i sw.js og <html data-build> får samme fingeraftryk af hele appen. Ændres blot én
// fil, installerer browseren service workeren på ny og henter alle appens dele i samme udgave —
// også de sider, ingen har åbnet endnu — og siden kan se, om den kører den udgave, der serveres.
// Aftrykket regnes af de kopierede, endnu ustemplede filer, så det er kildens aftryk.
export async function buildSite(out = path.join(ROOT, 'dist')) {
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await Promise.all(COPY.map(file => cp(path.join(ROOT, file), path.join(out, file), { recursive: true })));
  const { build, worker, page } = stampApp(out);
  await writeFile(path.join(out, 'sw.js'), worker);
  await writeFile(path.join(out, 'index.html'), page);
  return build;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const build = await buildSite();
  console.log(`Built static site in dist/ (udgave ${build})`);
}
