/**
 * Замеры производительности интерфейса (OPE-005, docs/QA/PERFORMANCE.md). Не входит в vitest.
 * Запускается из backend/research/perf_suite.py (часть ui), который поднимает backend со статикой frontend/dist
 * и создаёт проанализированные контрольные проекты. Переменные окружения:
 *   BC_URL           адрес backend (статика + /api)
 *   BC_PERF_PIDS     JSON {"small": pid, "medium": pid, "large": pid}
 *   BC_PERF_REPEATS  число измерений (по умолчанию 10), BC_PERF_WARMUP — прогрев (по умолчанию 1)
 *   BC_PERF_OUT      путь JSON-файла с результатами
 *   CHROME           путь к Chromium (по умолчанию /opt/pw-browsers/chromium-1243 или google-chrome)
 * Метрики (все — мс, кроме heap):
 *   open_project_ui      goto /p/<pid>/code → видны студия и дерево файлов;
 *   graph_render_ui      goto /p/<pid>/map → первый узел React Flow, затем стабилизация числа узлов;
 *   js_heap_used         CDP Performance.getMetrics JSHeapUsedSize после открытия карты, МиБ;
 *   monaco_input_latency keydown → следующий кадр после изменения DOM строк редактора (small, main.py);
 *   studio_switch_<id>   клик по вкладке студии → корневой элемент студии виден.
 */
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = process.env.BC_URL ?? 'http://127.0.0.1:8893';
const PIDS = JSON.parse(process.env.BC_PERF_PIDS ?? '{}');
const REPEATS = Number(process.env.BC_PERF_REPEATS ?? 10);
const WARMUP = Number(process.env.BC_PERF_WARMUP ?? 1);
const OUT = process.env.BC_PERF_OUT ?? 'perf-ui.json';

const round = (x) => Math.round(x * 100) / 100;
/** Медиана и p95 — как statistics.quantiles(method="inclusive") в perf_suite.py. */
function stats(samples, unit = 'ms') {
  const xs = [...samples].sort((a, b) => a - b);
  const q = (p) => {
    const pos = (xs.length - 1) * p;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    return xs[lo] + (xs[hi] - xs[lo]) * (pos - lo);
  };
  return {
    n: xs.length, unit, median: round(q(0.5)), p95: round(q(0.95)), min: round(xs[0]), max: round(xs[xs.length - 1]),
    samples: samples.map(round),
  };
}

async function repeat(fn) {
  for (let i = 0; i < WARMUP; i++) await fn();
  const out = [];
  for (let i = 0; i < REPEATS; i++) out.push(await fn());
  return out;
}

const CHROME = process.env.CHROME
  ?? ['/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', '/usr/bin/google-chrome'].find((p) => fs.existsSync(p));
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
await cdp.send('Performance.enable');
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

const heapMiB = async () => {
  const { metrics } = await cdp.send('Performance.getMetrics');
  return metrics.find((m) => m.name === 'JSHeapUsedSize').value / 1048576;
};

async function openProject(pid) {
  const t0 = performance.now();
  await page.goto(`${BASE}/p/${encodeURIComponent(pid)}/code`);
  await page.getByTestId('code-studio').waitFor({ timeout: 60_000 });
  await page.getByTestId('file-tree').locator('[role="treeitem"]').first().waitFor({ timeout: 60_000 });
  return performance.now() - t0;
}

async function renderGraph(pid) {
  const t0 = performance.now();
  await page.goto(`${BASE}/p/${encodeURIComponent(pid)}/map`);
  const nodes = page.locator('.react-flow__node');
  await nodes.first().waitFor({ timeout: 120_000 });
  // раскладка ELK может добавлять узлы порциями: ждём, пока число узлов не изменится за 2 кадра подряд
  let prev = -1;
  for (;;) {
    const n = await nodes.count();
    if (n === prev) break;
    prev = n;
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  }
  return { ms: performance.now() - t0, nodes: prev };
}

const result = { base: BASE, repeats: REPEATS, warmup: WARMUP, viewport: '1440x900', projects: {}, global: {} };
for (const [name, pid] of Object.entries(PIDS)) {
  const row = {};
  row.open_project_ui = stats(await repeat(() => openProject(pid)));
  const graph = await repeat(() => renderGraph(pid));
  row.graph_render_ui = stats(graph.map((g) => g.ms));
  row.graph_nodes_rendered = graph[graph.length - 1].nodes;
  const heap = [];
  for (let i = 0; i < Math.min(REPEATS, 3); i++) {
    await renderGraph(pid);
    await cdp.send('HeapProfiler.collectGarbage').catch(() => {});
    heap.push(await heapMiB());
  }
  row.js_heap_used = stats(heap, 'MiB');
  result.projects[name] = row;
  console.log(name, 'open', row.open_project_ui.median, 'graph', row.graph_render_ui.median, 'heap', row.js_heap_used.median);
}

// Задержка ввода в Monaco (малый проект, main.py)
const small = PIDS.small ?? Object.values(PIDS)[0];
await openProject(small);
await page.locator('[role="treeitem"][data-path="main.py"]').dblclick();
const editor = page.getByTestId('code-editor-A');
await editor.locator('.view-lines').waitFor({ timeout: 30_000 });
await editor.locator('.view-lines').click();
await page.keyboard.press('Control+End');
await page.evaluate(() => {
  const lines = document.querySelector('[data-testid="code-editor-A"] .view-lines');
  window.__bcLat = [];
  let t = null;
  document.addEventListener('keydown', () => { t = performance.now(); }, true);
  new MutationObserver(() => {
    if (t === null) return;
    const start = t;
    t = null;
    requestAnimationFrame(() => window.__bcLat.push(performance.now() - start));
  }).observe(lines, { childList: true, subtree: true, characterData: true });
});
const KEYS = 'x = 1  # perf\n';
for (let i = 0; i < WARMUP + REPEATS; i++) {
  for (const ch of KEYS) {
    await page.keyboard.press(ch === '\n' ? 'Enter' : ch === ' ' ? 'Space' : ch);
    await page.waitForTimeout(30);
  }
}
const lat = await page.evaluate(() => window.__bcLat);
result.global.monaco_input_latency = stats(lat.slice(WARMUP * KEYS.length));
result.global.monaco_input_latency.note = 'keydown → кадр после изменения DOM строк; нажатия с паузой 30 мс';

// Переключение студий (малый проект); правки в редакторе не сохраняются: перезагрузка сбрасывает их
await openProject(small);
const STUDIOS = [['blocks', 'ub-studio'], ['map', null], ['exec', 'exec-studio'], ['agents', 'agents-studio'],
  ['app', 'app-studio'], ['code', 'code-studio']];
const switchTimes = Object.fromEntries(STUDIOS.map(([id]) => [id, []]));
for (let i = 0; i < WARMUP + REPEATS; i++) {
  for (const [id, testid] of STUDIOS) {
    const t0 = performance.now();
    // Редкие разделы (Агенты, Приложение) открываются через меню «Ещё».
    const tab = page.locator(`.bc-studio-tab[data-studio="${id}"]`).first();
    if (await tab.isVisible().catch(() => false)) await tab.click();
    else {
      await page.locator('.bc-studio-tab--more').first().click();
      await page.getByRole('menuitem').nth(['agents', 'app'].indexOf(id)).click();
    }
    const root = testid ? page.getByTestId(testid) : page.locator('.bc-arch .react-flow__node').first();
    await root.waitFor({ timeout: 60_000 });
    if (i >= WARMUP) switchTimes[id].push(performance.now() - t0);
  }
}
for (const [id, xs] of Object.entries(switchTimes)) result.global[`studio_switch_${id}`] = stats(xs);
result.page_errors = errors;
await browser.close();
fs.writeFileSync(OUT, JSON.stringify(result, null, 1));
console.log('ok', OUT);
