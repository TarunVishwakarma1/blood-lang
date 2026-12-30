import * as esbuild from 'esbuild';

const built = await esbuild.build({
  entryPoints: ['src/test/run.ts'],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  write: false,
});

const mod = { exports: {} };
new Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, () => {
  throw new Error('Unexpected runtime require in pure unit tests');
});
