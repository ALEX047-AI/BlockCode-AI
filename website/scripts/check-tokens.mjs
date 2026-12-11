#!/usr/bin/env node
/**
 * Проверка «только токены» для сайта: в исходниках website/ (src, content, scripts/*.ts) нет цветовых
 * литералов (#hex, rgb()/rgba(), hsl()/hsla()). Цвета берутся из frontend/src/ds/tokens.css
 * (источник — docs/DESIGN/handoff/tokens.json). Использует тот же детектор, что и IDE.
 * Дополнительно проверяется собранный CSS сайта: литералы допустимы только в блоках токенов.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findColorLiterals } from '../../frontend/scripts/check-tokens.mjs';

const site = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXT = /\.(ts|css|html)$/;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== 'node_modules' && name !== 'dist') walk(p, out);
    } else if (EXT.test(name)) out.push(p);
  }
  return out;
}

let total = 0;
const files = [...walk(path.join(site, 'src')), ...walk(path.join(site, 'content')),
  ...readdirSync(path.join(site, 'scripts')).filter((n) => n.endsWith('.ts')).map((n) => path.join(site, 'scripts', n))];
for (const f of files) {
  for (const h of findColorLiterals(readFileSync(f, 'utf8'))) {
    total++;
    console.error(`${path.relative(site, f)}:${h.line}: ${h.text}`);
  }
}

// Собранный CSS: всё, что вне объявлений --токен: значение, не должно содержать цветовых литералов.
const assets = path.join(site, 'dist', 'assets');
let cssChecked = 0;
if (existsSync(assets)) {
  for (const name of readdirSync(assets).filter((n) => n.endsWith('.css'))) {
    cssChecked++;
    const css = readFileSync(path.join(assets, name), 'utf8')
      .replace(/--[\w-]+\s*:[^;}]*/g, '') // объявления пользовательских свойств (токены)
      .replace(/url\([^)]*\)/g, '');
    for (const h of findColorLiterals(css.replace(/[;{}]/g, '$&\n'))) {
      total++;
      console.error(`dist/assets/${name}: ${h.text}`);
    }
  }
}
if (total) {
  console.error(`Найдено цветовых литералов вне токенов: ${total}`);
  process.exit(1);
}
console.log(`Цветовые литералы: не найдены (исходников: ${files.length}, собранных CSS: ${cssChecked})`);
