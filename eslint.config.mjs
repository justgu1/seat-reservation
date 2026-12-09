import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const restrictImports = (files, pattern) => ({
  files,
  rules: { 'no-restricted-imports': ['error', { patterns: [pattern] }] },
});

export default tseslint.config(
  { ignores: ['**/dist/**', 'k6/**', '.claude/**'] },
  js.configs.recommended,
  {
    files: ['**/*.ts'],
    extends: [tseslint.configs.strictTypeChecked, tseslint.configs.stylisticTypeChecked],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.test.json', './apps/*/tsconfig.json', './packages/*/tsconfig.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
      // NestJS types option objects as classes.
      '@typescript-eslint/no-unsafe-class-instance-assignment': 'off',
    },
  },
  {
    files: ['**/*.{ts,js,mjs}'],
    rules: {
      complexity: ['error', 10],
      'max-depth': ['error', 4],
      'max-lines': ['error', 300],
      'max-lines-per-function': ['error', 50],
      'max-params': ['error', 4],
    },
  },
  // A `describe` groups cases; the per-function limit is for code.
  { files: ['**/test/**'], rules: { 'max-lines-per-function': 'off' } },
  {
    files: ['**/*.js'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: {
        module: 'writable',
        require: 'readonly',
        process: 'readonly',
        __dirname: 'readonly',
        URL: 'readonly',
      },
    },
  },
  // core is plain TypeScript: only relative and node: imports (ADR 0004 and 0009).
  restrictImports(['packages/core/src/**'], {
    regex: '^(?!\\.{1,2}(/|$)|node:)|/(infra|apps)/',
    message: 'core is plain TypeScript.',
  }),
  restrictImports(['packages/infra/**'], {
    group: ['@seat/api', '@seat/worker', '**/apps/**'],
    message: 'infra does not use apps.',
  }),
);
