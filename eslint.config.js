import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

const nodeGlobals = {
  AbortController: 'readonly',
  AbortSignal: 'readonly',
  Buffer: 'readonly',
  URL: 'readonly',
  URLSearchParams: 'readonly',
  clearInterval: 'readonly',
  clearTimeout: 'readonly',
  console: 'readonly',
  fetch: 'readonly',
  process: 'readonly',
  setInterval: 'readonly',
  setTimeout: 'readonly',
};

export default defineConfig(
  globalIgnores(['dist/**', 'coverage/**', 'docs-site/**', 'node_modules/**']),
  {
    files: ['**/*.js', '**/*.mjs'],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: nodeGlobals,
    },
  },
  {
    files: ['**/*.ts'],
    ignores: ['src/generated/**/*.ts'],
    extends: [
      js.configs.recommended,
      tseslint.configs.strictTypeChecked,
      tseslint.configs.stylisticTypeChecked,
    ],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      // Use T[] for simple types and Array<T> for complex element types (unions, intersections, objects, generics).
      '@typescript-eslint/array-type': ['error', { default: 'array-simple' }],
      // Allow numbers in template literals while keeping every other strictTypeChecked restriction.
      '@typescript-eslint/restrict-template-expressions': [
        'error',
        {
          allowAny: false,
          allowBoolean: false,
          allowNever: false,
          allowNullish: false,
          allowNumber: true,
          allowRegExp: false,
        },
      ],
      // Allow || on strings where an empty string intentionally falls back (for example KongHttpError detail).
      '@typescript-eslint/prefer-nullish-coalescing': [
        'error',
        { ignorePrimitives: { string: true } },
      ],
      // Runtime guards for untyped JS callers (Transport, deleteAll), callback-mutated timedOut flag, and while (true) loops.
      '@typescript-eslint/no-unnecessary-condition': 'off',
    },
  },
  {
    files: ['test/**/*.ts'],
    rules: {
      // Tests assert presence/length before indexing arrays and regex match groups.
      '@typescript-eslint/no-non-null-assertion': 'off',
      // Tests define no-op mock callbacks and stub methods.
      '@typescript-eslint/no-empty-function': 'off',
      // Contract test readJson<T> helpers wrap JSON.parse for typed fixture loading without per-call casts.
      '@typescript-eslint/no-unnecessary-type-parameters': 'off',
    },
  },
  {
    files: ['src/generated/**/*.ts'],
    languageOptions: {
      parser: tseslint.parser,
    },
  },
);
