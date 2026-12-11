// ESLint 9 (flat config) для frontend BlockCode AI.
// Запуск из каталога frontend: `npm run lint` (устанавливает этот набор через `npm ci` при первом запуске).
// Набор вынесен в отдельный каталог: typescript-eslint использует JS API TypeScript 6,
// а сам проект собирается TypeScript 7, у которого такого API нет.
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';
import { fileURLToPath } from 'node:url';

// Каталог frontend: все шаблоны путей ниже — относительно него.
const FRONTEND = fileURLToPath(new URL('../..', import.meta.url));

export default tseslint.config(
  {
    basePath: FRONTEND,
    ignores: ['dist/**', 'node_modules/**', 'tools/**', 'e2e/screens/**'],
  },
  {
    basePath: FRONTEND,
    files: ['src/**/*.{ts,tsx}', 'vite.config.ts'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.browser },
    },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      // Неиспользуемые переменные: `_`-префикс — осознанный пропуск (как noUnusedParameters в tsconfig).
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
    },
  },
  {
    basePath: FRONTEND,
    files: ['e2e/**/*.mjs', 'scripts/**/*.mjs'],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
    },
  },
);
