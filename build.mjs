// Makes `dist`, the folder that is published on npm:  node build.mjs 1.0.0
import { execFileSync } from 'node:child_process';
import { copyFileSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, 'dist');
const [version = ''] = process.argv.slice(2);

if (!/^\d+\.\d+\.\d+$/u.test(version)) {
  console.error('Say which version to make: node build.mjs 1.0.0');
  process.exit(1);
}

rmSync(dist, { recursive: true, force: true });

const typescript = dirname(createRequire(import.meta.url).resolve('typescript/package.json'));

execFileSync(process.execPath, [join(typescript, 'bin', 'tsc'), '-p', here], { stdio: 'inherit' });

// The sources import each other without an extension, and Node asks a package for one.
for (const name of readdirSync(dist)) {
  const file = join(dist, name);
  const text = readFileSync(file, 'utf8');

  writeFileSync(file, text.replace(/((?:from |import\()['"]\.\/[^'"]+)(?=['"])/gu, '$1.js'));
}

for (const name of ['README.md', 'LICENSE', 'src/notepad.css']) {
  copyFileSync(join(here, name), join(dist, basename(name)));
}

/** Where a source's compiled file is, and its types where it has any. */
function compiled(source) {
  const name = `./${basename(source)}`;

  return name.endsWith('.ts')
    ? { types: name.replace(/ts$/u, 'd.ts'), default: name.replace(/ts$/u, 'js') }
    : name;
}

const manifest = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'));
const entries = Object.entries(manifest.exports);

manifest.version = version;
manifest.exports = Object.fromEntries(entries.map(([entry, source]) => [entry, compiled(source)]));
delete manifest.private;
delete manifest.scripts;
delete manifest.devDependencies;

writeFileSync(join(dist, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
