// ESLint: ловит ошибки до запуска — прежде всего имена, которые модуль использует,
// но не объявил и не импортировал (no-undef). Запуск: npm run lint
import globals from 'globals';

export default [
  { ignores: ['node_modules/', 'test-results/', 'playwright-report/', 'data/'] },
  {
    // Фронтенд: ES-модули в браузере
    files: ['public/**/*.js'],
    languageOptions: {
      sourceType: 'module',
      globals: { ...globals.browser, Telegram: 'readonly' },
    },
    rules: {
      'no-undef': 'error',
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
    },
  },
  {
    // Service worker — свои глобальные объекты (self, clients)
    files: ['public/sw.js'],
    languageOptions: { sourceType: 'script', globals: globals.serviceworker },
  },
  {
    // Сервер, тесты и скрипты — Node.js
    files: ['*.js', 'test/**/*.js', 'e2e/**/*.js', 'scripts/**/*.{js,mjs}'],
    languageOptions: { sourceType: 'module', globals: globals.node },
    rules: {
      'no-undef': 'error',
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
    },
  },
  {
    // E2E: функции внутри page.evaluate() выполняются в браузере
    files: ['e2e/**/*.js'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
];
