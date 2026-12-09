import js from '@eslint/js';
import tseslint from 'typescript-eslint';

// Repositories reach collections only through ScopedCollection (ADR 0010).
const COLLECTION_ONLY_IN_WRAPPER = {
  name: 'mongodb',
  importNames: ['Collection'],
  message: 'Use ScopedCollection: it carries the transaction session.',
};

const INFRA_NOT_APPS = {
  group: ['@seat/api', '@seat/worker', '**/apps/**'],
  message: 'infra does not use apps.',
};

const restrictImports = (files, pattern) => ({
  files,
  rules: {
    'no-restricted-imports': [
      'error',
      { patterns: [pattern], paths: [COLLECTION_ONLY_IN_WRAPPER] },
    ],
  },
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
  {
    files: ['**/*.ts'],
    // Tests may arrange database state directly.
    ignores: ['packages/infra/src/mongo/scoped-collection.ts', '**/test/**'],
    rules: {
      'no-restricted-imports': ['error', { paths: [COLLECTION_ONLY_IN_WRAPPER] }],
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.property.name='collection']",
          message: 'Use ScopedCollection.open: it carries the transaction session.',
        },
      ],
    },
  },
  // core is plain TypeScript: only relative and node: imports (ADR 0004 and 0009).
  restrictImports(['packages/core/src/**'], {
    regex: '^(?!\\.{1,2}(/|$)|node:)|/(infra|apps)/',
    message: 'core is plain TypeScript.',
  }),
  {
    ...restrictImports(['packages/infra/**'], INFRA_NOT_APPS),
    ignores: ['packages/infra/src/mongo/scoped-collection.ts'],
  },
  // The wrapper is the one place allowed to import Collection.
  {
    files: ['packages/infra/src/mongo/scoped-collection.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: [INFRA_NOT_APPS] }] },
  },
);
