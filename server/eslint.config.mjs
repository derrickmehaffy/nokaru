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
        // SEC-034: tools get an injected context and never see strapi; no dynamic imports
        { selector: "Identifier[name='strapi']", message: 'MCP tools get no strapi: use the readers in their context.' },
        { selector: 'ImportExpression', message: 'MCP tools import statically.' },
        // SEC-035: no reaching Function through a constructor
        { selector: "MemberExpression[property.name='constructor']", message: 'MCP tools use only their context.' },
        { selector: "MemberExpression[computed=true][property.value='constructor']", message: 'MCP tools use only their context.' },
        // SEC-036: computed access only with a literal (rows[0]), and no Function at all
        { selector: "MemberExpression[computed=true][property.type!='Literal']", message: 'MCP tools use computed access only with a literal.' },
        { selector: "Identifier[name='Function']", message: 'MCP tools use only their context.' },
        // profile.md: the eating-disorder setting is never on the connector (the reader refuses it too)
        { selector: "Literal[value='eatingDisorderSafe'], Identifier[name='eatingDisorderSafe']", message: 'The eating-disorder setting is never on the connector (profile.md).' },
        // M7b requirement 11: weights, days off and water are insert-only; no tool may name an update or delete of them
        {
          selector: "Identifier[name=/^(update|delete|remove|edit|patch|upsert|set|restore|undo)(Weight|WeighIn|DayOff|DaysOff|Water|Drink)/i]",
          message: 'Weights, days off and water are insert-only for MCP tools (mcp-write.md requirement 11).',
        },
      ],
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      // SEC-033: no network from tool code
      'no-restricted-globals': [
        'error',
        { name: 'fetch', message: 'MCP tools make no network calls.' },
        { name: 'strapi', message: 'MCP tools get no strapi: use the readers in their context.' },
        { name: 'globalThis', message: 'MCP tools use only their context.' },
        { name: 'Reflect', message: 'MCP tools use only their context.' },
        { name: 'process', message: 'MCP tools use only their context.' },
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
            // SEC-034: only this folder, the owned readers' types, the registry's types, the pure shared code and zod
            {
              regex: '^(?!(\\./(?!\\.\\.)[^/]+$|\\.\\./lib/owned$|\\.\\./shared(/[a-z-]+)*$|\\.\\./plugins/end-users-mcp/server/services/registry$|zod$))',
              message: 'MCP tools import only from src/mcp-tools, src/lib/owned (types), the registry (types), src/shared and zod.',
            },
            { regex: '(^|/)services/(?!registry$)', message: 'MCP tools may not call app services (the estimator, …): read through src/lib/owned.ts.' },
            { regex: '(^|/)api/', message: 'MCP tools may not import API modules: read through src/lib/owned.ts.' },
          ],
        },
      ],
    },
  },
  {
    // The Nokaru admin UI (security, on #161): user data is rendered as React text only, and no link
    // or navigation is built from anything. A link's target is a plain string literal, never an
    // expression, so `<NavLink style={(a) => …} to={x}>` is caught as well as `href={x}`.
    // tests/lint/nokaru-admin-ui.test.ts proves each case on fixtures.
    files: ['src/plugins/nokaru-admin/admin/**/*.{ts,tsx,js,jsx}'],
    // JSX in .js and .jsx too, so the rules below see it there (security, on #191)
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: {
      'no-restricted-syntax': [
        'error',
        // Any attribute that loads or navigates to a URL: a plain string literal only
        {
          selector: 'JSXAttribute[name.name=/^(to|href|src|srcDoc|action|formAction|data|poster|xlinkHref)$/] > JSXExpressionContainer',
          message: 'Admin links and URLs are plain string literals: no `to={…}`, `href={…}`, `src={…}` and the like.',
        },
        { selector: "JSXAttribute[name.type='JSXNamespacedName'][name.name.name='href'] > JSXExpressionContainer", message: 'Admin links are plain string literals: no `xlink:href={…}`.' },
        { selector: 'JSXSpreadAttribute', message: 'No spread props in the admin UI: a spread could carry a link target.' },
        { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: 'The admin UI renders React text only.' },
        { selector: 'MemberExpression[property.name=/^(innerHTML|outerHTML|insertAdjacentHTML)$/]', message: 'The admin UI renders React text only.' },
        { selector: 'MemberExpression[computed=true][property.value=/^(innerHTML|outerHTML|insertAdjacentHTML)$/]', message: 'The admin UI renders React text only.' },
        { selector: "MemberExpression[computed=true][property.type='TemplateLiteral'][property.quasis.0.value.raw=/HTML/]", message: 'The admin UI renders React text only.' },
        // An object key, so Object.assign(el, { innerHTML }) and the like are refused too
        { selector: 'Property[key.name=/^(innerHTML|outerHTML)$/], Property[key.value=/^(innerHTML|outerHTML)$/]', message: 'The admin UI renders React text only.' },
        // Elements made or changed outside JSX would get round the attribute rules
        {
          selector: 'CallExpression[callee.property.name=/^(createElement|cloneElement)$/], CallExpression[callee.name=/^(createElement|cloneElement)$/]',
          message: 'Use JSX, so the link rules apply: no createElement or cloneElement.',
        },
        { selector: "Identifier[name='useNavigate']", message: 'No programmatic navigation in the admin UI: use a literal link.' },
      ],
      'no-restricted-globals': [
        'error',
        ...['location', 'window', 'document', 'open', 'globalThis', 'self', 'top', 'parent', 'frames', 'Reflect'].map((name) => ({
          name,
          message: 'The admin UI renders through React only: no browser globals for navigation or the DOM.',
        })),
      ],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'react/jsx-runtime', message: 'Use JSX, so the link rules apply.' },
            { name: 'react/jsx-dev-runtime', message: 'Use JSX, so the link rules apply.' },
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
