import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';
import { normalizeBase } from './src/normalizeBase';
import { pwaPlugin } from './pwaPlugin';

const backend = process.env.BLOCKCODE_BACKEND_URL ?? 'http://127.0.0.1:8765';
/** Базовый путь IDE: по умолчанию «/»; на одном домене с сайтом — «/app/» (VITE_BASE=/app/). */
const base = normalizeBase(process.env.VITE_BASE);
const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  base,
  plugins: [react(), pwaPlugin({ root })],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: { '/api': { target: backend, changeOrigin: false } },
  },
  preview: { host: '127.0.0.1', port: 4173, proxy: { '/api': { target: backend } } },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 4000 },
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test-setup.ts'],
  },
});
