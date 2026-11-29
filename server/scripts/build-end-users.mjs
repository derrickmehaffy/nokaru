/**
 * Builds the vendored end-users plugin (src/plugins/end-users) into its own dist/, the way the
 * strapi/strapi monorepo does: the plugin's rollup.config.mjs inputs, with the plugin chain of the
 * monorepo's rollup.utils.mjs (baseConfig/baseOutput), reproduced here because that file lives
 * outside the plugin folder. The plugin's source is not touched.
 *
 * It also links node_modules/@strapi/plugin-end-users to the plugin folder, so config/plugins.ts can
 * import the plugin's public entry points (`@strapi/plugin-end-users/auth`, `/auth/plugins`) by the
 * name the plugin's docs use. Strapi itself loads the plugin through `resolve` in config/plugins.ts.
 *
 * Skips the build when dist/ is newer than every source file, unless --force is given.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { rollup } from 'rollup';
import swc from '@rollup/plugin-swc';
import json from '@rollup/plugin-json';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import dynamicImportVars from '@rollup/plugin-dynamic-import-vars';
import commonjs from '@rollup/plugin-commonjs';
import image from '@rollup/plugin-image';
import html from 'rollup-plugin-html';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');
const pluginDir = path.join(appDir, 'src', 'plugins', 'end-users');
const force = process.argv.includes('--force');

const isExternal = (id) => !path.isAbsolute(id) && !id.startsWith('.');

const plugins = () => [
  image(),
  html(),
  json(),
  nodeResolve({ extensions: ['.ts', '.tsx', '.js', '.jsx', '.json'] }),
  commonjs({ ignoreDynamicRequires: true }),
  swc({
    swc: {
      jsc: {
        parser: { syntax: 'typescript', tsx: true },
        target: 'es2020',
        transform: { react: { runtime: 'automatic' } },
      },
      sourceMaps: true,
    },
  }),
  dynamicImportVars({}),
];

const outputs = ({ outDir, rootDir }) => [
  {
    dir: outDir,
    entryFileNames: '[name].js',
    chunkFileNames: '[name]-[hash].js',
    exports: 'auto',
    format: 'cjs',
    sourcemap: true,
    preserveModules: true,
    interop: 'auto',
    preserveModulesRoot: rootDir,
  },
  {
    dir: outDir,
    entryFileNames: '[name].mjs',
    chunkFileNames: '[name]-[hash].mjs',
    format: 'esm',
    sourcemap: true,
    preserveModules: true,
    interop: 'auto',
    preserveModulesRoot: rootDir,
  },
];

// The plugin's own rollup.config.mjs, at the vendored commit.
const builds = [
  {
    input: {
      index: './server/src/index.ts',
      auth: './server/src/engine/better-auth/public/auth.ts',
      'auth/plugins': './server/src/engine/better-auth/public/plugins.ts',
      'auth/passkey': './server/src/engine/better-auth/public/passkey.ts',
      providers: './server/src/providers/public.ts',
    },
    rootDir: './server/src',
    outDir: './dist/server',
  },
  {
    input: { index: './admin/src/index.ts' },
    rootDir: './admin/src',
    outDir: './dist/admin',
  },
];

const newestMtime = (dir) => {
  let newest = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'dist' || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    newest = Math.max(newest, entry.isDirectory() ? newestMtime(full) : fs.statSync(full).mtimeMs);
  }
  return newest;
};

const linkPackage = () => {
  const link = path.join(appDir, 'node_modules', '@strapi', 'plugin-end-users');
  const target = path.relative(path.dirname(link), pluginDir);
  try {
    if (fs.readlinkSync(link) === target) return;
  } catch {
    // missing, or not a link
  }
  fs.rmSync(link, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(target, link, 'dir');
};

const marker = path.join(pluginDir, 'dist', '.built');
const upToDate = () =>
  fs.existsSync(marker) && fs.statSync(marker).mtimeMs >= newestMtime(pluginDir);

if (!force && upToDate()) {
  linkPackage();
  console.log('[end-users] dist is up to date');
} else {
  const started = Date.now();
  process.chdir(pluginDir);
  fs.rmSync('./dist', { recursive: true, force: true });
  for (const { input, rootDir, outDir } of builds) {
    const bundle = await rollup({
      input,
      external: isExternal,
      plugins: plugins(),
      onwarn(warning, warn) {
        if (warning.code === 'MIXED_EXPORTS' || warning.code === 'UNUSED_EXTERNAL_IMPORT') return;
        if (warning.code === 'CIRCULAR_DEPENDENCY') return;
        warn(warning);
      },
    });
    for (const output of outputs({ outDir, rootDir })) await bundle.write(output);
    await bundle.close();
  }
  fs.writeFileSync(marker, new Date().toISOString());
  linkPackage();
  console.log(`[end-users] built in ${((Date.now() - started) / 1000).toFixed(1)}s`);
}
