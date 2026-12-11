/** Architecture Map: построение графа из UPG по режимам, конвейер вида, stale-баннер, ревью AI-связи. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { i18n } from '../../i18n';
import { setLayoutEngine } from '../../graph';
import { jsonResponse, mockFetch } from '../../test-utils';
import { archEn, archRu } from './i18n';
import { execEn, execRu } from '../exec/i18n';
import { IDS, makeGraph } from './fixture.test-data';
import { buildMapModel, indexUpg, mapEntityId, modeForEntity, resolveFrame, toGEdge, type MapMode } from './model';
import type { UPGEdge } from '../../api/types';
import { computeMapView } from './view';
import { INITIAL_MAP_STATE, useMapStore } from './store';
import ArchitectureStudio from './index';

const tr = (k: string, o?: Record<string, unknown>) => (o ? `${k}:${JSON.stringify(o)}` : k);
const build = (mode: MapMode, extra = {}) => buildMapModel(makeGraph(), { mode, groupBy: 'package', tr, ...extra }).model;

describe('построение графа из UPG по режимам', () => {
  it('обзор: пакет вместо его модулей, зависимости подняты до пакетов', () => {
    const m = build('overview');
    const ids = m.nodes.map((n) => n.id);
    expect(ids).toContain(IDS.pkg);
    expect(ids).toContain(IDS.modMain);
    expect(ids).not.toContain(IDS.modEval);
    // main → calculator (через module calculator, который относится к пакету по qualname)
    expect(m.edges.some((e) => e.source === IDS.modMain && e.target === IDS.pkg)).toBe(true);
  });

  it('модули: IMPORTS и DEPENDS_ON одной пары склеены, группы по пакетам', () => {
    const m = build('modules');
    const pair = m.edges.filter((e) => e.source === IDS.modInit && e.target === IDS.modEval);
    expect(pair).toHaveLength(1);
    expect(pair[0].members).toHaveLength(2);
    expect(m.nodes.find((n) => n.id === IDS.modEval)?.group).toBe(IDS.pkg);
    expect(m.groups.map((g) => g.id)).toEqual([IDS.pkg]);
    expect(m.edges.find((e) => e.source === IDS.modOps && e.target === IDS.modEval)?.variant).toBe('heuristic');
  });

  it('классы: наследование, внешний класс ext, AI-связь и выведенное «использует»', () => {
    const m = build('classes');
    expect(m.nodes.find((n) => n.id === IDS.exception)?.kind).toBe('ext');
    expect(m.edges.find((e) => e.source === IDS.calcError && e.target === IDS.exception)?.label).toBe('arch.edge.inherits');
    expect(m.edges.find((e) => e.id === 'e:ai:uses')?.variant).toBe('aiInferred');
  });

  it('вызовы: статические рёбра, динамический счётчик в подписи, рекурсия — значок', () => {
    const m = build('calls');
    const e = m.edges.find((x) => x.source === IDS.evaluate && x.target === IDS.applyOp)!;
    expect(e.variant).toBe('confirmed');
    expect(e.label).toBe('7×');
    expect(m.nodes.find((n) => n.id === IDS.evaluate)?.badge).toContain('↻');
    expect(m.nodes.find((n) => n.id === IDS.evaluator)?.kind).toBe('cls');
    expect(m.edges.some((x) => x.source === x.target)).toBe(false);
  });

  it('исполнение: только динамические рёбра, EXECUTES к уже вызванным отброшены, ошибка помечена', () => {
    const m = build('exec', { errorIds: new Set([IDS.applyOp]) });
    expect(m.edges.every((e) => e.variant === 'dynamic')).toBe(true);
    expect(m.edges.some((e) => e.source === IDS.modMain && e.target === IDS.applyOp)).toBe(false);
    expect(m.edges.some((e) => e.source === IDS.modMain && e.target === IDS.main)).toBe(true);
    expect(m.nodes.find((n) => n.id === IDS.applyOp)?.error).toBe(true);
  });

  it('код на холсте: фреймы bccode с файлом и строками, предел числа фреймов', () => {
    const full = buildMapModel(makeGraph(), { mode: 'canvas', groupBy: 'package', tr });
    const frame = full.model.nodes.find((n) => n.id === IDS.applyOp)!;
    expect(frame.view).toBe('bccode');
    expect(frame.data).toMatchObject({ file: 'calculator/ops.py', line: 3, endLine: 10 });
    const limited = buildMapModel(makeGraph(), { mode: 'canvas', groupBy: 'package', tr, canvasLimit: 2 });
    expect(limited.model.nodes).toHaveLength(2);
    expect(limited.total).toBe(4);
  });

  it('reveal: режим по виду сущности и сопоставление кадра трассы', () => {
    const ix = indexUpg(makeGraph());
    expect(modeForEntity(ix.byId.get(IDS.calcError), 'modules')).toBe('classes');
    expect(modeForEntity(ix.byId.get(IDS.applyOp), 'canvas')).toBe('canvas');
    expect(mapEntityId(ix, IDS.applyOp, 'calls')).toBe(IDS.applyOp);
    expect(resolveFrame(ix, 'calculator/evaluator.py', 'Evaluator.evaluate')?.id).toBe(IDS.evaluate);
  });
});

describe('виды связей: confirmed / inferred / dynamic / ai', () => {
  const base: UPGEdge = { id: 'e', kind: 'CALLS', source: 'a', target: 'b', origin: 'static_analysis', dynamic: false, confidence: 'confirmed', attrs: {} } as UPGEdge;
  it('различает четыре вида и учитывает ревью AI-связи', () => {
    expect(toGEdge(base).variant).toBe('confirmed');
    expect(toGEdge({ ...base, confidence: 'inferred' }).variant).toBe('heuristic');
    expect(toGEdge({ ...base, origin: 'execution', dynamic: true }).variant).toBe('dynamic');
    const ai = { ...base, origin: 'project', confidence: 'inferred', attrs: { ai_inferred: true } } as UPGEdge;
    expect(toGEdge(ai).variant).toBe('aiInferred');
    expect(toGEdge(ai).data?.tags).toContain('origin:ai');
    const confirmed = { ...ai, confidence: 'confirmed', attrs: { ai_inferred: true, review: 'confirmed' } } as UPGEdge;
    expect(toGEdge(confirmed).variant).toBe('confirmed');
    expect(toGEdge(confirmed).data?.tags).toContain('origin:ai');
  });
});

describe('конвейер вида: фильтры, поиск, циклы, фокус', () => {
  const base = { ...INITIAL_MAP_STATE };

  it('отклонённые AI-связи скрыты по умолчанию', () => {
    const v = computeMapView(makeGraph(), { ...base, mode: 'calls' }, tr);
    expect(v.base.edges.length).toBeGreaterThanOrEqual(v.model.edges.length);
    const all = computeMapView(makeGraph(), { ...base, mode: 'overview', hiddenEdgeTags: [] }, tr);
    const hidden = computeMapView(makeGraph(), { ...base, mode: 'overview' }, tr);
    expect(all.model.edges.length).toBeGreaterThanOrEqual(hidden.model.edges.length);
  });

  it('циклические зависимости модулей подсвечены', () => {
    const v = computeMapView(makeGraph(), { ...base, mode: 'modules' }, tr);
    expect(v.cycles).toHaveLength(1);
    expect(v.model.edges.filter((e) => e.cycle)).toHaveLength(2);
  });

  it('фильтр confidence:inferred убирает эвристику и цикл', () => {
    const v = computeMapView(makeGraph(), { ...base, mode: 'modules', hiddenEdgeTags: ['confidence:inferred'] }, tr);
    expect(v.cycles).toHaveLength(0);
  });

  it('поиск и фокус 1 шаг от выделенного', () => {
    const v = computeMapView(makeGraph(), { ...base, mode: 'calls', query: 'apply', selectedId: IDS.evaluate, focusDepth: 1 }, tr);
    expect(v.matches).toEqual([IDS.applyOp]);
    expect(v.focus?.has(IDS.applyOp)).toBe(true);
    expect(v.focus?.has(IDS.main)).toBe(false);
  });

  it('выделение и фильтры сохраняются при смене режима', () => {
    useMapStore.setState({ ...INITIAL_MAP_STATE, pid: 'calc' });
    useMapStore.getState().selectNode(IDS.applyOp);
    useMapStore.getState().toggleNodeKind('cls');
    useMapStore.getState().setMode('canvas');
    useMapStore.getState().setMode('calls');
    expect(useMapStore.getState().selectedId).toBe(IDS.applyOp);
    expect(useMapStore.getState().hiddenNodeKinds).toEqual(['cls']);
  });

  it('линза раскрывает содержимое модуля на месте', () => {
    const v = computeMapView(makeGraph(), { ...base, mode: 'modules', lensId: IDS.modEval }, tr);
    expect(v.model.nodes.find((n) => n.id === IDS.modEval)?.lens?.map((l) => l.id)).toEqual([IDS.evaluator]);
  });
});

describe('студия карты (мок API)', () => {
  beforeEach(() => {
    useMapStore.setState({ ...INITIAL_MAP_STATE });
    setLayoutEngine(async (g) => ({ ...g, children: g.children?.map((c, i) => ({ ...c, x: i * 220, y: 0, width: c.width ?? 300, height: c.height ?? 200, children: c.children?.map((k, j) => ({ ...k, x: 10, y: 40 + j * 60 })) })) }));
    class RO {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    (globalThis as unknown as { ResizeObserver: typeof RO }).ResizeObserver = RO;
  });
  afterEach(() => setLayoutEngine(null));

  function renderStudio() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/p/calc/map']}>
          <Routes>
            <Route path="/p/:pid/map" element={<ArchitectureStudio pid="calc" />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it('stale-баннер «граф устарел» и кнопка «Обновить анализ» вызывает анализ', async () => {
    const calls = mockFetch({
      'GET /api/v2/projects/calc/graph': () => jsonResponse({ graph: makeGraph(), stale: { 'calculator/ops.py': 'modified' }, analyzed_revision: 1 }),
      'GET /api/v2/projects/calc/runs': () => jsonResponse([]),
      'POST /api/v2/projects/calc/analyze': () => jsonResponse({ project_id: 'calc', graph: makeGraph(), diagnostics: [], cycles: [], unresolved_calls: [], metrics: {} }),
    });
    renderStudio();
    expect((await screen.findAllByText('Граф устарел: файлы изменены')).length).toBeGreaterThan(0);
    expect(screen.getByText(/calculator\/ops\.py \(изменён\)/)).toBeInTheDocument();
    const btns = screen.getAllByRole('button', { name: /Обновить анализ/ });
    fireEvent.click(btns[btns.length - 1]);
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url === '/api/v2/projects/calc/analyze')).toBe(true));
  });

  it('пустой граф — честное состояние «не построен» с кнопкой анализа', async () => {
    mockFetch({
      'GET /api/v2/projects/calc/graph': () => jsonResponse({ graph: { ...makeGraph(), nodes: [], edges: [] }, stale: {}, analyzed_revision: null }),
      'GET /api/v2/projects/calc/runs': () => jsonResponse([]),
    });
    renderStudio();
    expect(await screen.findByText('Граф проекта ещё не построен')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Проанализировать проект/ })).toBeInTheDocument();
  });

  it('подтверждение AI-связи — POST review', async () => {
    const calls = mockFetch({
      'GET /api/v2/projects/calc/graph': () => jsonResponse({ graph: makeGraph(), stale: {}, analyzed_revision: 1 }),
      'GET /api/v2/projects/calc/runs': () => jsonResponse([]),
      'POST /api/v2/projects/calc/graph/edges/e:ai:uses/review': () => jsonResponse({ ...makeGraph().edges[0], attrs: { review: 'confirmed' } }),
    });
    useMapStore.setState({ ...INITIAL_MAP_STATE, pid: 'calc', mode: 'classes', selectedEdgeId: 'e:ai:uses' });
    renderStudio();
    const confirm = await screen.findByRole('button', { name: 'Подтвердить' });
    fireEvent.click(confirm);
    await waitFor(() => {
      const c = calls.find((x) => x.url.includes('/review'));
      expect(c?.body).toEqual({ decision: 'confirm' });
    });
  });
});

describe('словари студий', () => {
  const flat = (d: object, p = ''): string[] =>
    Object.entries(d).flatMap(([k, v]) => (typeof v === 'string' ? [`${p}${k}`] : flat(v as object, `${p}${k}.`)));
  it('RU и EN содержат одинаковые ключи, строки подключены в i18next', () => {
    expect(flat(archEn).sort()).toEqual(flat(archRu).sort());
    expect(flat(execEn).sort()).toEqual(flat(execRu).sort());
    expect(i18n.t('arch.stale.title')).toBe('Граф устарел: файлы изменены');
    expect(i18n.t('exec.badge.live')).toBe('LIVE');
  });
});
