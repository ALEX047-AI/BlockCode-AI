/**
 * Проект масштаба CAD-системы в Block Studio: 220 файлов (Python, TypeScript, C++), более 50 000 строк.
 * Проект синтетический (генерируется здесь же): модули геометрии, эскизов, ограничений, решателя, сеток,
 * импорта/экспорта и интерфейса со ссылками между файлами. Измеряется: разбор проекта для поиска,
 * поиск, переход к определению в другой файл, открытие файлов блоками (без ошибок разбора) и выбор блока.
 *
 *   BC_URL=http://127.0.0.1:8790 CHROME=/opt/pw-browsers/chromium node e2e/ub-project-scale.mjs
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, '..', 'package.json'));
const { chromium } = require('playwright');
const BASE = process.env.BC_URL ?? 'http://127.0.0.1:8000';
const api = async (method, url, body) => {
  const r = await fetch(`${BASE}/api/v2${url}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${await r.text()}`);
  return r.json();
};
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

/* ------------------------------------------------------------ генерация */

const PACKAGES = ['geometry', 'sketch', 'constraints', 'solver', 'features', 'assembly', 'mesh', 'render', 'io', 'history', 'units',
  'materials', 'analysis', 'drawing', 'cam', 'plugins', 'scripting', 'ui', 'commands', 'selection', 'document', 'kernel'];
const cap = (s) => s[0].toUpperCase() + s.slice(1);

function pyFile(pkg, i) {
  const dep = PACKAGES[(PACKAGES.indexOf(pkg) + 1) % PACKAGES.length];
  let s = `"""${cap(pkg)}: модуль ${i}."""\nfrom __future__ import annotations\n\nimport math\nfrom ${dep}.part_${i % 8} import ${cap(dep)}Part${i % 8}A\n\n\n`;
  for (const k of ['A', 'B', 'C']) {
    s += `class ${cap(pkg)}Part${i}${k}:\n    """Элемент ${k} модуля ${pkg}."""\n\n    def __init__(self, size: float, items: list | None = None):\n        self.size = size\n        self.items = items or []\n        self.cache = {}\n\n`;
    for (let m = 0; m < 6; m++) {
      s += `    def step_${m}(self, k: int) -> float:\n        total = 0.0\n        for x in range(k):\n            if x % ${m + 2} == 0:\n                total += math.sqrt(x) * self.size\n            elif x in self.cache:\n                total -= self.cache[x]\n            else:\n                self.cache[x] = x * ${m + 1}\n        try:\n            ratio = total / max(k, 1)\n        except ZeroDivisionError:\n            ratio = 0.0\n        return ratio\n\n`;
    }
    s += `    def link(self) -> ${cap(dep)}Part${i % 8}A:\n        return ${cap(dep)}Part${i % 8}A(self.size)\n\n\n`;
  }
  s += `def build_${pkg}_${i}(n: int) -> list:\n    return [${cap(pkg)}Part${i}A(float(j)) for j in range(n)]\n`;
  return s;
}

function tsFile(pkg, i) {
  let s = `// ${cap(pkg)}: представление ${i}\nimport { ${cap(pkg)}Part${i % 8}A } from './${pkg}_${i % 8}';\n\n`;
  for (const k of ['View', 'Panel']) {
    s += `export interface ${cap(pkg)}${k}${i}Props {\n  id: string;\n  size: number;\n  items: string[];\n}\n\nexport class ${cap(pkg)}${k}${i} {\n  private state = new Map<string, number>();\n\n  constructor(private readonly props: ${cap(pkg)}${k}${i}Props) {}\n\n`;
    for (let m = 0; m < 8; m++) {
      s += `  update${m}(delta: number): number {\n    let acc = 0;\n    for (const item of this.props.items) {\n      if (item.length > ${m}) {\n        acc += delta * item.length;\n      } else {\n        this.state.set(item, acc);\n      }\n    }\n    return acc;\n  }\n\n`;
    }
    s += `}\n\n`;
  }
  s += `export const make${cap(pkg)}${i} = (id: string) => new ${cap(pkg)}View${i}({ id, size: 1, items: [] });\n`;
  return s;
}

function cppFile(pkg, i) {
  let s = `// ${cap(pkg)}: ядро ${i}\n#include <vector>\n#include <cmath>\n\nnamespace ${pkg} {\n\n`;
  for (const k of ['Solver', 'Grid']) {
    s += `class ${cap(pkg)}${k}${i} {\npublic:\n    explicit ${cap(pkg)}${k}${i}(int n) : n_(n) {}\n\n`;
    for (let m = 0; m < 8; m++) {
      s += `    double pass${m}(const std::vector<double>& v) const {\n        double acc = 0.0;\n        for (size_t j = 0; j < v.size(); ++j) {\n            if (j % ${m + 2} == 0) {\n                acc += std::sqrt(v[j]) * n_;\n            } else {\n                acc -= v[j];\n            }\n        }\n        return acc;\n    }\n\n`;
    }
    s += `private:\n    int n_;\n};\n\n`;
  }
  s += `}  // namespace ${pkg}\n`;
  return s;
}

const files = [];
PACKAGES.forEach((pkg, p) => {
  for (let i = 0; i < 8; i++) files.push([`${pkg}/part_${i}.py`, pyFile(pkg, i)]);
  if (p % 2 === 0) files.push([`${pkg}/view_${p}.ts`, tsFile(pkg, p)]);
  else files.push([`${pkg}/core_${p}.cpp`, cppFile(pkg, p)]);
  files.push([`${pkg}/__init__.py`, `"""Пакет ${pkg}."""\n`]);
});
const totalLines = files.reduce((n, [, c]) => n + c.split('\n').length, 0);
console.log(`Проект: ${files.length} файлов, ${totalLines} строк`);
expect(files.length >= 200 && totalLines >= 50_000, 'масштаб не достигнут');

/* ------------------------------------------------------------ проверка */

await api('PUT', '/settings', { ...(await api('GET', '/settings')), onboarding_done: true }).catch(() => {});
const project = await api('POST', '/projects', { name: `cad scale ${Date.now() % 100000}` });
const pid = encodeURIComponent(project.id);
for (const [p, content] of files) await api('PUT', `/projects/${pid}/files/content`, { path: p, content, source: 'code' });

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const problems = [];
page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
const results = {};
try {
  const t0 = Date.now();
  await page.goto(`${BASE}/p/${pid}/blocks?f=${encodeURIComponent('kernel/part_3.py')}`);
  await page.locator('.ub-block').first().waitFor({ timeout: 60_000 });
  results.openFirstMs = Date.now() - t0;

  // Разбор всего проекта для поиска.
  const t1 = Date.now();
  await page.getByTestId('ub-project-search-toggle').click();
  await page.getByTestId('ub-project-stats').waitFor({ timeout: 180_000 });
  results.indexMs = Date.now() - t1;
  results.indexStats = await page.getByTestId('ub-project-stats').innerText();

  const t2 = Date.now();
  await page.getByTestId('ub-project-search').fill('SolverPart3B');
  await page.getByTestId('ub-search-symbol').first().waitFor({ timeout: 10_000 });
  results.searchMs = Date.now() - t2;
  expect((await page.getByTestId('ub-search-symbol').count()) === 1, 'определение SolverPart3B одно');

  // Переход к определению: kernel/part_3.py ссылается на GeometryPart3A из geometry/part_3.py.
  await page.getByTestId('ub-project-search-toggle').click();
  const target = page.locator('.ub-block[aria-label^="def link(self)"] .ub-text').first();
  await target.waitFor();
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  const text = await target.innerText();
  const at = text.indexOf('GeometryPart3A') + 4;
  const t3 = Date.now();
  await page.keyboard.down('Control');
  await page.mouse.click(box.x + (box.width / text.length) * at, box.y + 8);
  await page.keyboard.up('Control');
  await page.locator('.ub-block.is-sel[aria-label="class GeometryPart3A:"]').waitFor({ timeout: 30_000 });
  results.gotoDefMs = Date.now() - t3;

  // Открытие файлов блоками: каждый 10-й файл, без ошибок разбора.
  const opened = [];
  for (const [p] of files.filter((_, i) => i % 10 === 0)) {
    const t = Date.now();
    await page.goto(`${BASE}/p/${pid}/blocks?f=${encodeURIComponent(p)}`);
    await page.locator('.ub-block').first().waitFor({ timeout: 30_000 });
    const errors = await page.locator('.ub-block.is-error').count();
    expect(errors === 0, `${p}: ошибок разбора ${errors}`);
    opened.push(Date.now() - t);
  }
  opened.sort((a, b) => a - b);
  results.openFiles = { count: opened.length, medianMs: opened[opened.length >> 1], maxMs: opened[opened.length - 1] };

  // Отклик на выбор блока в открытом файле.
  results.selectMs = await page.evaluate(async () => {
    const heads = document.querySelectorAll('.ub-block > .ub-head');
    const t = performance.now();
    heads[Math.min(40, heads.length - 1)].click();
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    return Math.round(performance.now() - t);
  });
  expect(problems.length === 0, `ошибки страницы:\n${problems.join('\n')}`);
  console.log(JSON.stringify(results, null, 2));
  console.log('Итог: проект масштаба CAD-системы открывается и ищется блоками');
} finally {
  await browser.close();
  await api('DELETE', `/projects/${pid}?confirm=${pid}`).catch(() => {});
}
