import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'build/**',
      '.strapi/**',
      '.tmp/**',
      'node_modules/**',
      'types/generated/**',
      // Vendored from strapi/strapi; linted upstream, never edited here.
      'src/plugins/end-users/**',
      'src/admin/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.jest } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    // The Claude connector's tools (SEC-031) read only through src/lib/owned.ts (owner-scoped,
    // tombstone-free, Health Connect filtered by the grant): no direct data access, no services
    files: ['src/mcp-tools/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: "MemberExpression[property.name='db']", message: 'MCP tools read data only through src/lib/owned.ts.' },
        { selector: "MemberExpression[property.name='documents']", message: 'MCP tools read data only through src/lib/owned.ts.' },
        { selector: "MemberExpression[property.name='entityService']", message: 'MCP tools read data only through src/lib/owned.ts.' },
        // SEC-033: computed access (strapi['db']), services (strapi.service(), .plugin().service()), require
        { selector: "MemberExpression[computed=true][property.value=/^(db|documents|entityService|service|services|plugin)$/]", message: 'MCP tools read data only through src/lib/owned.ts.' },
        { selector: "CallExpression[callee.property.name='service']", message: 'MCP tools may not call services: read through src/lib/owned.ts.' },
        { selector: "CallExpression[callee.name='require']", message: 'MCP tools import statically.' },
      ],
      // SEC-033: no network from tool code
      'no-restricted-globals': [
        'error',
        { name: 'fetch', message: 'MCP tools make no network calls.' },
        { name: 'XMLHttpRequest', message: 'MCP tools make no network calls.' },
        { name: 'WebSocket', message: 'MCP tools make no network calls.' },
      ],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'knex', message: 'MCP tools read data only through src/lib/owned.ts.' },
            { name: '@strapi/database', message: 'MCP tools read data only through src/lib/owned.ts.' },
            { name: 'node:http', message: 'MCP tools make no network calls.' },
            { name: 'node:https', message: 'MCP tools make no network calls.' },
            { name: 'http', message: 'MCP tools make no network calls.' },
            { name: 'https', message: 'MCP tools make no network calls.' },
          ],
          patterns: [
            { regex: '(^|/)services/(?!registry$)', message: 'MCP tools may not call app services (the estimator, …): read through src/lib/owned.ts.' },
            { regex: '(^|/)api/', message: 'MCP tools may not import API modules: read through src/lib/owned.ts.' },
          ],
        },
      ],
    },
  },
  {
    files: ['providers/**/*.js', 'src/plugins/*/strapi-server.js'],
    languageOptions: { sourceType: 'commonjs' },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  }
);
