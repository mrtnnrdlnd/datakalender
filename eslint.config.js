import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Arkitekturgränserna i CLAUDE.md §2 som maskinellt kontrollerade regler:
 * - src/viz/ får inte känna till DuckDB, OPFS, Octokit eller Vercel AI SDK
 *   (direkt eller via core-modulerna som använder dem).
 * - src/ui/ kör ingen SQL; den går via src/core/db.ts, som UI inte importerar.
 */
const VIZ_FORBIDDEN = {
  paths: [
    { name: 'ai', message: 'Visualiseringslagret får inte använda Vercel AI SDK.' },
    { name: 'idb-keyval', message: 'Visualiseringslagret får inte läsa lagring.' },
  ],
  patterns: [
    { group: ['@duckdb/*'], message: 'Visualiseringslagret får inte använda DuckDB.' },
    { group: ['@octokit/*'], message: 'Visualiseringslagret får inte använda Octokit.' },
    { group: ['@ai-sdk/*'], message: 'Visualiseringslagret får inte använda Vercel AI SDK.' },
    {
      group: [
        '**/core/db',
        '**/core/storage',
        '**/core/agent',
        '**/core/connections',
        '**/core/providers',
        '**/core/demoActions',
      ],
      message: 'src/viz/ konsumerar bara Atom[], camera, centerTime och layers (se CLAUDE.md §2).',
    },
  ],
};

const UI_FORBIDDEN = {
  patterns: [
    {
      group: ['@duckdb/*', '**/core/db'],
      message: 'Ingen SQL i UI: gå via en funktion i src/core (se CLAUDE.md §2).',
    },
  ],
};

export default defineConfig(
  globalIgnores(['dist', 'node_modules', 'coverage', 'public']),
  {
    files: ['src/**/*.{ts,tsx}'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // Glömda `await` är tysta fel; avsiktligt "avfyra och glöm" skrivs `void anrop()`.
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': [
        'error',
        // async-hanterare i JSX (onClick/onSubmit) är normalt i React.
        { checksVoidReturn: { attributes: false } },
      ],
      '@typescript-eslint/await-thenable': 'error',
    },
  },
  {
    files: ['src/**/*.tsx'],
    extends: [jsxA11y.flatConfigs.recommended],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    files: ['src/viz/**/*.{ts,tsx}'],
    rules: { 'no-restricted-imports': ['error', VIZ_FORBIDDEN] },
  },
  {
    files: ['src/ui/**/*.{ts,tsx}'],
    rules: { 'no-restricted-imports': ['error', UI_FORBIDDEN] },
  }
);
