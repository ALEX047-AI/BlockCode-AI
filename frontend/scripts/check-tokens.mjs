#!/usr/bin/env node
/**
 * Проверка «только токены»: ищет цветовые литералы (#hex, rgb()/rgba(), hsl()/hsla())
 * в src/**\/*.{ts,tsx,css}, кроме сгенерированных src/ds/tokens.css и src/ds/tokens.json.
 * Использование: node scripts/check-tokens.mjs [каталог]  (по умолчанию ./src).
 * Выход 1 — найдены нарушения.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src'));
const EXCLUDE = new Set(['tokens.css', 'tokens.json']);
const EXT = /\.(ts|tsx|css)$/;

// #rgb, #rgba, #rrggbb, #rrggbbaa — как отдельное значение (не часть идентификатора/URL-якоря).
const HEX = /(^|[\s:(,'"`=])#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![0-9a-zA-Z_-])/g;
const FUNC = /\b(?:rgba?|hsla?)\s*\(/g;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (name === 'node_modules') continue;
      walk(p, out);
    } else if (EXT.test(name) && !EXCLUDE.has(name)) {
      out.push(p);
    }
  }
  return out;
}

/** Убрать комментарии, сохранив переносы строк (номера строк не сдвигаются). */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:'"`\\])\/\/[^\n]*/g, (m, p1) => p1 + ' '.repeat(m.length - p1.length));
}

export function findColorLiterals(source) {
  const hits = [];
  const lines = stripComments(source).split('\n');
  lines.forEach((line, i) => {
    for (const re of [HEX, FUNC]) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(line))) hits.push({ line: i + 1, text: line.trim().slice(0, 120) });
    }
  });
  return hits;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  let total = 0;
  const files = walk(root);
  for (const f of files) {
    for (const h of findColorLiterals(readFileSync(f, 'utf8'))) {
      total++;
      console.error(`${path.relative(process.cwd(), f)}:${h.line}: цветовой литерал — используйте var(--token)\n    ${h.text}`);
    }
  }
  if (total > 0) {
    console.error(`\ncheck:tokens — нарушений: ${total}`);
    process.exit(1);
  }
  console.log(`check:tokens — ок (${files.length} файлов, цветовых литералов нет)`);
}
