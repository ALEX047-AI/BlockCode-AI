/**
 * Сборка клиентских ассетов сайта: один вход src/main.ts (стили, шрифты, скрипты страницы).
 * HTML-страницы пишет scripts/generate.ts по манифесту Vite (dist/.vite/manifest.json).
 * base './' — относительные пути: одна и та же сборка работает в корне домена, под /site/ и т. д.
 */
import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  publicDir: 'public',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    manifest: true,
    sourcemap: false,
    assetsInlineLimit: 0,
    rollupOptions: { input: { site: 'src/main.ts' } },
  },
  server: { fs: { allow: ['..'] } },
  test: { environment: 'node', include: ['src/**/*.test.ts', 'content/**/*.test.ts', 'scripts/**/*.test.ts'] },
});
