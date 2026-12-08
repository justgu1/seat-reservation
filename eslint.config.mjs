import js from '@eslint/js';
import tseslint from 'typescript-eslint';

// core não conhece framework, banco, fila, telemetria nem os outros pacotes (ADR 0004 e 0009).
const OUTSIDE_CORE = [
  '@nestjs/*',
  'mongodb',
  'amqplib',
  '@opentelemetry/*',
  '@seat/infra',
  '@seat/api',
  '@seat/worker',
  '**/infra/**',
  '**/apps/**',
];

const restrictImports = (files, group, message) => ({
  files,
  rules: { 'no-restricted-imports': ['error', { patterns: [{ group, message }] }] },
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
      // O NestJS tipa objetos de opções como classes.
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
  // Um `describe` agrupa casos; o limite por função vale para o código.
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
  restrictImports(['packages/core/**'], OUTSIDE_CORE, 'core é TypeScript puro.'),
  restrictImports(
    ['packages/infra/**'],
    ['@seat/api', '@seat/worker', '**/apps/**'],
    'infra não usa apps.',
  ),
);
