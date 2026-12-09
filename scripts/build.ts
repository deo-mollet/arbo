// Bundles everything into arbo.js (one file, ws included) and the board page script.
// Both outputs are committed, so users only need Node.js: no npm install, no build.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/cli.ts'],
  outfile: 'arbo.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['bufferutil', 'utf-8-validate'], // optional native speedups of ws; it works without them
  // ws is CommonJS: give the bundle a real require() for Node built-ins.
  banner: { js: "#!/usr/bin/env node\n// Généré par `npm run build` depuis src/ : ne pas modifier à la main.\n// Inclut ws (https://github.com/websockets/ws), licence MIT, (c) Einar Otto Stangvik.\nimport { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);" },
  legalComments: 'eof',
});

await build({
  entryPoints: ['src/board/main.ts'],
  outfile: 'public/board.js',
  bundle: true,
  format: 'esm',
  target: 'es2022',
  banner: { js: '// Généré par `npm run build` depuis src/board/main.ts : ne pas modifier à la main.' },
});
console.log('arbo.js et public/board.js générés');
