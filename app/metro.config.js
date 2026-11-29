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

module.exports = config;
