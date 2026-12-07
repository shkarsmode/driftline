// Runs a TypeScript tool in plain node: bundles it with rolldown (the bundler inside Vite 8, so
// nothing extra to install) into node_modules/.cache/driftline-tools, leaves every package import
// external so node loads three and recast-navigation from node_modules, then imports the bundle.
//
//   node --enable-source-maps tools/nav/run-ts.mjs tools/nav/bake.ts [args...]
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'rolldown';

const [entry, ...args] = process.argv.slice(2);
if (!entry) {
  console.error('usage: node tools/nav/run-ts.mjs <entry.ts> [args...]');
  process.exit(1);
}
const input = path.resolve(entry);
const file = path.resolve('node_modules/.cache/driftline-tools', path.basename(input).replace(/\.ts$/, '.mjs'));
await build({
  input,
  platform: 'node',
  // Bundle our own sources (relative or absolute paths), keep packages and node builtins external.
  external: (id) => !id.startsWith('.') && !path.isAbsolute(id) && !id.startsWith('\0'),
  logLevel: 'warn',
  output: { file, format: 'esm', sourcemap: true },
});
process.argv = [process.argv[0], file, ...args];
await import(pathToFileURL(file).href);
