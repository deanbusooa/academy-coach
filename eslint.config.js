// ESLint (flat config). Run: npm run lint. Formatting is Prettier's job, so
// eslint-config-prettier switches off any style rules that would clash.
import js from '@eslint/js';
import globals from 'globals';
import prettier from 'eslint-config-prettier';

export default [
  { ignores: ['node_modules/', 'test-results/', 'playwright-report/', 'blob-report/', '_site/', '.claude/'] },
  js.configs.recommended,
  {
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module' },
    rules: {
      // `_name` marks an intentionally unused argument (e.g. a view's unused params).
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },
  // The app: runs in the browser.
  { files: ['js/**/*.js'], languageOptions: { globals: globals.browser } },
  // The service worker: a classic script in a worker scope.
  { files: ['sw.js'], languageOptions: { sourceType: 'script', globals: globals.serviceworker } },
  // Tooling and Node-run tests.
  {
    files: ['scripts/**/*.mjs', 'tests/**/*.mjs', 'tests/node-only.js', 'playwright.config.js', 'eslint.config.js'],
    languageOptions: { globals: globals.node },
  },
  // Unit tests run in both Node and the browser; Playwright specs are Node
  // but pass functions into the page.
  {
    files: ['tests/tests.js', 'tests/harness.js', 'tests/e2e/**/*.js'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
  },
  prettier,
];
