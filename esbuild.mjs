import * as esbuild from 'esbuild';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

/** @type {esbuild.BuildOptions} */
const extensionOptions = {
  entryPoints: ['src/extension.ts'],
  bundle: true,
  format: 'cjs',
  minify: production,
  sourcemap: !production,
  sourcesContent: false,
  platform: 'node',
  target: 'node20',
  outfile: 'dist/extension.js',
  external: ['vscode'],
  logLevel: 'info',
};

/** @type {esbuild.BuildOptions} */
const mcpOptions = {
  entryPoints: ['src/mcp/bloodMcpServer.ts'],
  bundle: true,
  format: 'cjs',
  minify: production,
  sourcemap: !production,
  sourcesContent: false,
  platform: 'node',
  target: 'node20',
  outfile: 'dist/mcp-server.js',
  logLevel: 'info',
};

if (watch) {
  const [extCtx, mcpCtx] = await Promise.all([
    esbuild.context(extensionOptions),
    esbuild.context(mcpOptions),
  ]);
  await Promise.all([extCtx.watch(), mcpCtx.watch()]);
} else {
  await Promise.all([
    esbuild.build(extensionOptions),
    esbuild.build(mcpOptions),
  ]);
}
