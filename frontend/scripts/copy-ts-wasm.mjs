/**
 * Копирует WebAssembly tree-sitter и грамматики языков в public/ts/ (каталог не в git).
 * Вызывается плагином в vite.config.ts (dev и build) и вручную: `node scripts/copy-ts-wasm.mjs`.
 * Грамматики грузятся браузером лениво, по одной на язык.
 */
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = join(root, 'node_modules');
const out = join(root, 'public', 'ts');

/** Грамматики языков первой волны (имена из tree-sitter-wasms; см. src/ub/languages.ts). */
export const GRAMMARS = ['python', 'javascript', 'typescript', 'tsx', 'cpp', 'c', 'java', 'c_sharp', 'go', 'rust'];

const files = [
  [join(nm, 'web-tree-sitter', 'tree-sitter.wasm'), 'tree-sitter.wasm'],
  ...GRAMMARS.map((g) => [join(nm, 'tree-sitter-wasms', 'out', `tree-sitter-${g}.wasm`), `tree-sitter-${g}.wasm`]),
];

/** Скопировать недостающие или устаревшие файлы; возвращает число скопированных. */
export function copyTsWasm() {
  mkdirSync(out, { recursive: true });
  let copied = 0;
  for (const [src, name] of files) {
    if (!existsSync(src)) throw new Error(`copy-ts-wasm: нет файла ${src} (выполните npm ci)`);
    const dst = join(out, name);
    if (existsSync(dst) && statSync(dst).size === statSync(src).size && statSync(dst).mtimeMs >= statSync(src).mtimeMs) continue;
    copyFileSync(src, dst);
    copied += 1;
  }
  return copied;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const n = copyTsWasm();
  console.log(`copy-ts-wasm: ${files.length} файлов в public/ts (обновлено ${n})`);
}
