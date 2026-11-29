import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/dist/**', 'release/**', 'extensions/burp/build/**', '**/coverage/**', '**/src/generated/**', 'examples/tool-results/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' }],
    },
  },
  {
    // Labs and their recorders run in Node and, inside page.evaluate, in the browser.
    files: ['labs/**'],
    languageOptions: { globals: { ...globals.node, ...globals.browser, api: 'readonly' } },
    rules: { 'no-console': 'off' },
  },
  {
    files: ['**/scripts/**'],
    rules: { 'no-console': 'off' },
  },
  {
    // NestJS injects constructor parameters by their runtime class, so those
    // imports must stay value imports. Telling the parser lets the rule know.
    files: ['apps/api/**/*.ts'],
    languageOptions: {
      parserOptions: { emitDecoratorMetadata: true, experimentalDecorators: true },
    },
  },
);
