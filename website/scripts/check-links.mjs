#!/usr/bin/env node
/**
 * Проверка внутренних ссылок собранного сайта: каждый href/src внутри dist/ указывает на существующий
 * файл (каталог → его index.html), каждый якорь #id существует на целевой странице.
 * Внешние адреса (http/https/mailto/data) не проверяются — они перечисляются в сводке.
 * Кнопка «Открыть IDE» ведёт на адрес из конфигурации (SITE_APP_URL) вне сайта и тоже не проверяется.
 *   node scripts/check-links.mjs [dist]
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist'));
const build = JSON.parse(readFileSync(path.join(root, 'site-build.json'), 'utf8'));

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith('.html')) out.push(p);
  }
  return out;
}

const pages = walk(root);
const ids = new Map();
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
for (const f of pages) {
  const html = readFileSync(f, 'utf8');
  ids.set(f, new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => decode(m[1]))));
}

const errors = [];
const external = new Set();
let checked = 0;
for (const f of pages) {
  const html = readFileSync(f, 'utf8');
  for (const m of html.matchAll(/\s(?:href|src)="([^"]*)"/g)) {
    const raw = decode(m[1]);
    if (!raw) {
      errors.push(`${path.relative(root, f)}: пустая ссылка`);
      continue;
    }
    if (/^(https?:|mailto:|data:)/.test(raw)) {
      external.add(raw.replace(/#.*$/, ''));
      continue;
    }
    if (raw === build.app_url) continue; // адрес IDE из конфигурации — вне сайта
    if (raw.startsWith('/')) {
      errors.push(`${path.relative(root, f)}: абсолютный путь «${raw}» (сайт должен работать под любым префиксом)`);
      continue;
    }
    checked++;
    const [p, hash] = raw.split('#');
    let target = p ? path.resolve(path.dirname(f), p) : f;
    if (p && (p.endsWith('/') || (existsSync(target) && statSync(target).isDirectory()))) target = path.join(target, 'index.html');
    if (!target.startsWith(root)) {
      errors.push(`${path.relative(root, f)}: «${raw}» выходит за пределы сайта`);
      continue;
    }
    if (!existsSync(target)) {
      errors.push(`${path.relative(root, f)}: нет файла для «${raw}»`);
      continue;
    }
    if (hash && target.endsWith('.html') && !ids.get(target)?.has(hash)) {
      errors.push(`${path.relative(root, f)}: нет якоря #${hash} в ${path.relative(root, target)}`);
    }
  }
}

// Ссылки на файлы репозитория (…/blob/<ветка>/<путь>) сверяются с рабочей копией.
// Файлы, которые готовят другие исполнители цикла OPE-005, допускаются с предупреждением.
const PENDING = new Set(['THIRD_PARTY_NOTICES.md', 'docs/API/PROJECT_FORMAT.md']);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
for (const url of external) {
  const m = /\/blob\/[^/]+\/[^/]+\/(.+)$/.exec(url.replace(/^https?:\/\/[^/]+\/[^/]+\/[^/]+/, ''));
  const rel = m ? m[1] : null;
  if (!rel) continue;
  if (existsSync(path.join(repoRoot, rel))) continue;
  if (PENDING.has(rel)) console.log(`  предупреждение: в рабочей копии пока нет ${rel} (готовит другой исполнитель)`);
  else errors.push(`ссылка на несуществующий файл репозитория: ${rel}`);
}

console.log(`Страниц: ${pages.length}; проверено внутренних ссылок: ${checked}; внешних адресов: ${external.size}`);
for (const e of [...external].sort()) console.log(`  внешний: ${e}`);
if (errors.length) {
  console.error(`Ошибки (${errors.length}):`);
  for (const e of errors) console.error(`  ${e}`);
  process.exit(1);
}
console.log('Ссылки: OK');
