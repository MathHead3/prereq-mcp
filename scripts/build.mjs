import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import pkg from '../package.json' with { type: 'json' };

const dir = resolve('dist/pkg');
const outfile = join(dir, 'prereq.cjs');
mkdirSync(dir, { recursive: true });
const { metafile } = await build({
  entryPoints: ['src/main.js'], bundle: true, platform: 'node', target: 'node22',
  format: 'cjs', legalComments: 'eof', metafile: true, outfile,
});
chmodSync(outfile, 0o755);

// Bundle only the code used by the stdio client and include each dependency's
// original license. No node_modules tree, postinstall scripts, or native add-ons.
const packages = new Set();
for (const path of Object.keys(metafile.inputs)) {
  const root = path.match(/^(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0];
  if (root) packages.add(root);
}
const notices = [...packages].sort().map(root => {
  const { name, version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const files = readdirSync(root).filter(file => /^(?:licen[sc]e|notice)(?:\..+)?$/i.test(file));
  if (!files.length) throw new Error('Missing license for ' + name);
  return [name + ' ' + version, ...files.map(f => readFileSync(join(root, f), 'utf8').trim())].join('\n\n');
});
writeFileSync(join(dir, 'THIRD_PARTY_NOTICES.txt'), notices.join('\n\n---\n\n') + '\n');
for (const file of ['LICENSE', 'README.md']) copyFileSync(file, join(dir, file));
const { name, version, description, repository, license, engines } = pkg;
const manifest = {
  name, version, description, repository, license, engines, private: true,
  bin: { [name]: 'prereq.cjs' }, files: ['prereq.cjs', 'THIRD_PARTY_NOTICES.txt'],
};
writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
if (!process.env.npm_execpath) throw new Error('Run this script with npm run build.');
const packed = execFileSync(process.execPath, [
  process.env.npm_execpath, 'pack', '--ignore-scripts', '--json', '--pack-destination', resolve('dist'),
], { cwd: dir, encoding: 'utf8' });
const [archive] = JSON.parse(packed);
const expected = ['LICENSE', 'README.md', 'THIRD_PARTY_NOTICES.txt', 'package.json', 'prereq.cjs'];
if (archive.files.map(file => file.path).sort().join() !== expected.sort().join()) throw new Error('Unexpected release contents.');
const tar = name + '.tgz';
renameSync(join('dist', archive.filename), join('dist', tar));
const hash = createHash('sha256').update(readFileSync(join('dist', tar))).digest('hex');
writeFileSync('dist/SHA256SUMS', hash + '  ' + tar + '\n');
console.log(`Built dist/${tar} with ${packages.size} bundled dependencies and their licenses.`);
