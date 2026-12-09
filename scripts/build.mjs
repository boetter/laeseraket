// Bygger den færdige app i dist/.
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ROOT, shellFiles } from './shell.mjs';

const COPY = ['index.html', 'styles.css', 'app.js', 'manifest.webmanifest', 'sw.js', 'src', 'icons', 'fonts', 'vendor'];
const dist = path.join(ROOT, 'dist');

await rm(dist, { recursive: true, force: true });
await mkdir(dist);
await Promise.all(COPY.map(file => cp(path.join(ROOT, file), path.join(dist, file), { recursive: true })));

// Cachenavnet får et fingeraftryk af hele appen. Ændres blot én fil, installerer browseren
// service workeren på ny og henter alle appens dele i samme udgave — også de sider, ingen har
// åbnet endnu. Uden det kunne en enhed uden net blande nye og gamle dele.
const fingerprint = createHash('sha256');
for (const url of shellFiles()) {
  if (url === '/') continue;
  fingerprint.update(url).update(await readFile(path.join(dist, url)));
}
const worker = path.join(dist, 'sw.js');
const source = await readFile(worker, 'utf8');
const stamped = source.replace(/const CACHE = '([^']+)';/, (_, name) => `const CACHE = '${name}-${fingerprint.digest('hex').slice(0, 10)}';`);
if (stamped === source) throw new Error('sw.js skal indeholde "const CACHE = \'…\';"');
await writeFile(worker, stamped);
console.log('Built static site in dist/');
