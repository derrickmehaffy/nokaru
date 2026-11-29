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

config.resolver.extraNodeModules = {
  ...(config.resolver.extraNodeModules ?? {}),
  '@nokaru/shared': sharedDir,
};

// drizzle migrations are .sql files inlined by babel-plugin-inline-import.
config.resolver.sourceExts.push('sql');

// db.memory.ts (better-sqlite3, tests only) is require()d lazily by db.ts. Metro
// resolves requires statically, so stub it out of the app bundle.
const upstreamResolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (/(^|\/)db\.memory$/.test(moduleName)) return { type: 'empty' };
  return upstreamResolve
    ? upstreamResolve(context, moduleName, platform)
    : context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
