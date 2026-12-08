const fs = require('fs');
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// @nokaru/shared lives in the server package (server/src/shared) and is
// imported by the app as source. The folder may not exist yet; only watch it
// when it does.
const sharedDir = path.resolve(__dirname, '../server/src/shared');
if (fs.existsSync(sharedDir)) {
  config.watchFolders = [...(config.watchFolders ?? []), sharedDir];
}

// server/src/shared imports 'zod' (and nothing else from npm). Resolve bare
// 'zod' / 'zod/*' from the app's own node_modules wherever it is imported, so the
// bundle has exactly one zod even if server/node_modules exists.
const appOrigin = path.join(__dirname, 'package.json');

// Fallback lookup for files outside the app (server/src/shared): babel helpers such
// as @babel/runtime resolve from the app's node_modules.
config.resolver.nodeModulesPaths = [...(config.resolver.nodeModulesPaths ?? []), path.resolve(__dirname, 'node_modules')];

config.resolver.extraNodeModules = {
  ...(config.resolver.extraNodeModules ?? {}),
  '@nokaru/shared': sharedDir,
};

// drizzle migrations are .sql files inlined by babel-plugin-inline-import.
config.resolver.sourceExts.push('sql', 'md');

// db.memory.ts (better-sqlite3, tests only) is require()d lazily by db.ts. Metro
// resolves requires statically, so stub it out of the app bundle.
const upstreamResolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (/(^|\/)db\.memory$/.test(moduleName)) return { type: 'empty' };
  if (moduleName === 'zod' || moduleName.startsWith('zod/')) {
    context = { ...context, originModulePath: appOrigin };
  }
  return upstreamResolve
    ? upstreamResolve(context, moduleName, platform)
    : context.resolveRequest(context, moduleName, platform);
};

// Local Android builds (app/scripts/build-qa.sh) cap Metro's transform workers: by default it
// starts one per core, which with Gradle alongside ran the machine out of memory.
const maxWorkers = Number(process.env.NOKARU_METRO_MAX_WORKERS);
if (Number.isInteger(maxWorkers) && maxWorkers > 0) config.maxWorkers = maxWorkers;

module.exports = config;
