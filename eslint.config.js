import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Maskinellt kontrollerade arkitekturgränser för den hexagonala kärnan (se CLAUDE.md):
 *
 *  domain      -> endast zod + stdlib (inga yttre lager, inga SDK:er)
 *  ports       -> endast domain + zod (inga plugins, adaptrar eller SDK:er)
 *  plugins     -> domain + ports (+ @ai-sdk/* endast i plugins/providers)
 *  application -> domain + ports + plugins (inga adaptrar, ingen React, inga SDK:er)
 *  viz         -> domain + viz + viewportStore (ingen SQL/lagring/LLM/adaptrar)
 *  ui          -> domain + state + viz (inga adaptrar, portar, SDK:er eller direkt core-I/O)
 */

const INFRA_PATHS = [
  { name: 'ai', message: 'Kärnan/UI/viz får inte importera Vercel AI SDK direkt.' },
  { name: 'idb-keyval', message: 'Använd lagringsport/adapter i stället för idb-keyval direkt.' },
  { name: 'react', message: 'Domän/portar/applikation/plugins får inte bero på React.' },
];

const INFRA_PATTERNS = [
  { group: ['@duckdb/*'], message: 'Använd QueryEnginePort i stället för DuckDB direkt.' },
  { group: ['@octokit/*'], message: 'Använd SyncPort i stället för Octokit direkt.' },
  { group: ['@ai-sdk/*'], message: 'Leverantörs-SDK:er hör hemma i src/plugins/providers/.' },
];

const DOMAIN_FORBIDDEN = {
  paths: INFRA_PATHS,
  patterns: [
    ...INFRA_PATTERNS,
    {
      group: [
        '**/ports',
        '**/ports/*',
        '**/application/*',
        '**/adapters/*',
        '**/plugins/*',
        '**/bootstrap/*',
        '**/state/*',
        '**/ui/*',
        '**/viz/*',
      ],
      message: 'src/domain/ är innersta ringen och får inte importera yttre lager.',
    },
  ],
};

const PORTS_FORBIDDEN = {
  paths: INFRA_PATHS,
  patterns: [
    ...INFRA_PATTERNS,
    {
      group: [
        '**/application/*',
        '**/adapters/*',
        '**/plugins/*',
        '**/bootstrap/*',
        '**/state/*',
        '**/ui/*',
        '**/viz/*',
      ],
      message: 'src/ports/ får endast bero på src/domain/ och zod.',
    },
  ],
};

const APPLICATION_FORBIDDEN = {
  paths: INFRA_PATHS,
  patterns: [
    ...INFRA_PATTERNS,
    {
      group: ['**/adapters/*', '**/bootstrap/*', '**/state/*', '**/ui/*', '**/viz/*'],
      message: 'src/application/ ska enbart ta in beroenden via portar och plugin-register (DI).',
    },
  ],
};

const PLUGINS_CORE_FORBIDDEN = {
  paths: INFRA_PATHS,
  patterns: [
    ...INFRA_PATTERNS,
    {
      group: ['**/adapters/*', '**/bootstrap/*', '**/state/*', '**/ui/*', '**/viz/*'],
      message: 'Plugins får endast bero på domän, portar och rena hjälpmoduler.',
    },
  ],
};

const PLUGINS_PROVIDERS_FORBIDDEN = {
  paths: [
    { name: 'idb-keyval', message: 'Leverantörsplugins får inte läsa lagring.' },
    { name: 'react', message: 'Leverantörsplugins får inte bero på React.' },
  ],
  patterns: [
    { group: ['@duckdb/*'], message: 'Leverantörsplugins får inte använda DuckDB.' },
    { group: ['@octokit/*'], message: 'Leverantörsplugins får inte använda Octokit.' },
    {
      group: ['**/adapters/*', '**/bootstrap/*', '**/state/*', '**/ui/*', '**/viz/*'],
      message: 'Leverantörsplugins får inte importera adaptrar, state, UI eller viz.',
    },
  ],
};

const VIZ_FORBIDDEN = {
  paths: [
    { name: 'ai', message: 'Visualiseringslagret får inte använda Vercel AI SDK.' },
    { name: 'idb-keyval', message: 'Visualiseringslagret får inte läsa lagring.' },
  ],
  patterns: [
    ...INFRA_PATTERNS,
    {
      group: ['**/adapters/*', '**/application/*', '**/bootstrap/*', '**/ports', '**/ports/*'],
      message: 'src/viz/ är isolerat från applikationskärna, portar och adaptrar.',
    },
    {
      group: [
        '**/core/db',
        '**/core/storage',
        '**/core/agent',
        '**/core/connections',
        '**/core/providers',
        '**/core/demoActions',
      ],
      message: 'src/viz/ konsumerar bara Atom[], camera, centerTime och layers (se CLAUDE.md).',
    },
  ],
};

const UI_FORBIDDEN = {
  paths: [
    { name: 'ai', message: 'UI får inte importera Vercel AI SDK direkt; gå via AppKernel.' },
    { name: 'idb-keyval', message: 'UI får inte läsa IndexedDB direkt; gå via AppKernel.' },
  ],
  patterns: [
    ...INFRA_PATTERNS,
    {
      group: ['**/adapters/*', '**/bootstrap/*', '**/ports', '**/ports/*'],
      message: 'UI ska gå via src/state/store och src/state/kernel i stället för adaptrar/portar.',
    },
    {
      group: [
        '**/core/db',
        '**/core/storage',
        '**/core/agent',
        '**/core/connections',
        '**/core/providers',
        '**/core/demoActions',
      ],
      message: 'UI ska använda getAppKernel() från src/state/kernel i stället för direkt core-I/O.',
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
    files: ['src/domain/**/*.ts'],
    ignores: ['**/__tests__/**'],
    rules: { 'no-restricted-imports': ['error', DOMAIN_FORBIDDEN] },
  },
  {
    files: ['src/ports/**/*.ts'],
    ignores: ['**/__tests__/**'],
    rules: { 'no-restricted-imports': ['error', PORTS_FORBIDDEN] },
  },
  {
    files: ['src/application/**/*.ts'],
    ignores: ['**/__tests__/**'],
    rules: { 'no-restricted-imports': ['error', APPLICATION_FORBIDDEN] },
  },
  {
    files: ['src/plugins/connectors/**/*.ts', 'src/plugins/tools/**/*.ts', 'src/plugins/registry.ts'],
    ignores: ['**/__tests__/**'],
    rules: { 'no-restricted-imports': ['error', PLUGINS_CORE_FORBIDDEN] },
  },
  {
    files: ['src/plugins/providers/**/*.ts'],
    ignores: ['**/__tests__/**'],
    rules: { 'no-restricted-imports': ['error', PLUGINS_PROVIDERS_FORBIDDEN] },
  },
  {
    files: ['src/viz/**/*.{ts,tsx}'],
    ignores: ['**/__tests__/**'],
    rules: { 'no-restricted-imports': ['error', VIZ_FORBIDDEN] },
  },
  {
    files: ['src/ui/**/*.{ts,tsx}'],
    ignores: ['**/__tests__/**'],
    rules: { 'no-restricted-imports': ['error', UI_FORBIDDEN] },
  }
);
