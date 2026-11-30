'use strict';

/**
 * Strapi loads a local plugin's `strapi-server.js` from its source folder. The plugin's server is
 * TypeScript, compiled with the app into dist/ (`strapi build`, `strapi develop`, and the tests'
 * global setup), so this loads the compiled entry.
 */
const path = require('path');

const compiled = path.join(__dirname, '..', '..', '..', 'dist', 'src', 'plugins', 'end-users-mcp', 'server', 'index.js');
const server = require(compiled);

module.exports = server.default || server;
