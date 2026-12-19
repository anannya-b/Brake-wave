// Bundles each Lambda (plus the shared road + Sentinel code from ../web/src) into dist/<fn>/index.mjs.
// SAM then deploys dist/<fn>/ as the function code (see template.yaml CodeUri).
import { build } from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';

const fns = ['verifier', 'acks', 'ops'];
for (const fn of fns) {
  mkdirSync(`dist/${fn}`, { recursive: true });
  await build({
    entryPoints: [`src/${fn}/index.ts`],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    outfile: `dist/${fn}/index.mjs`,
    minify: false,
    sourcemap: false,
    // ESM bundles of CJS deps need a require shim
    banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
    logLevel: 'warning',
  });
  writeFileSync(`dist/${fn}/package.json`, JSON.stringify({ name: `bw-${fn}`, version: '1.0.0', type: 'module', private: true }, null, 2));
  console.log(`built dist/${fn}/index.mjs`);
}
