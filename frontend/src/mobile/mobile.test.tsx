/** Компоненты Mobile Workspace: вкладки, код с переносом, правка строки, карта, блоки, исполнение, AI, workflow. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { ReactElement } from 'react';
import { jsonResponse, mockFetch, type FetchCall } from '../test-utils';
import { CodeView, LineEditorScreen } from './screens/Code';
import { DrillDownList } from './screens/MapScreen';
import BlocksScreen from './screens/Blocks';
import { RunControlGrid } from './screens/Exec';
import { ChangesetReview, ConsentSheet, hunkSelection } from './screens/Ai';
import { StepListEditor } from './screens/Workflows';
import { buildSteps } from './lib/workflow';
import { toConsent } from './lib/chat';
import { sampleGraph, sampleWorkflow } from './test-fixtures';
import { join, resolve } from 'node:path';
import { fromCode } from '../ub/fromCode';
import { setWasmLocator } from '../ub/parser';
import { langById } from '../ub/languages';
import { walk, type UDocument } from '../ub/model';
import type { Changeset } from '../api/types';

// Экраны оболочки подменяются заглушками: тест проверяет навигацию вкладок, а не содержимое.
vi.mock('./screens/Projects', () => ({ default: () => <div data-testid="scr-projects" /> }));
vi.mock('./screens/Inbox', () => ({ default: () => <div data-testid="scr-inbox" /> }));
vi.mock('./screens/MapScreen', async (orig) => ({ ...(await orig<object>()), default: () => <div data-testid="scr-map" /> }));
vi.mock('./screens/Code', async (orig) => ({ ...(await orig<object>()), default: () => <div data-testid="scr-code" /> }));
// Блоки: документ разбирается настоящим tree-sitter, запись в модель файла подменена (Monaco в jsdom не нужен).
const ubState = vi.hoisted(() => ({ doc: null as unknown, writes: [] as unknown[] }));
vi.mock('../ub/editor/useDocument', () => ({
  useUbDocument: () => ({
    status: ubState.doc ? 'ready' : 'loading', doc: ubState.doc, spec: null, error: null, revision: 1,
    write: (d: unknown) => ubState.writes.push(d), writeText: vi.fn(), undo: vi.fn(), redo: vi.fn(), retry: vi.fn(),
  }),
}));
vi.mock('../editor/models', () => ({ getModel: () => null, getSaved: () => null }));

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="loc">{loc.pathname + loc.search}</div>;
}

function renderAt(ui: ReactElement, url = '/', path = '*') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path={path} element={<>{ui}<LocationProbe /></>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const loc = () => screen.getByTestId('loc').textContent;

let calls: FetchCall[] = [];
beforeEach(() => {
  calls = mockFetch({ 'GET /api/v2/inbox': () => jsonResponse([]) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/* ------------------------------------------------------------- вкладки */

describe('MobileShell — вкладки', () => {
  it('5 вкладок; без проекта «Код» и «Карта» недоступны; Проекты активны на /', async () => {
    const { default: MobileShell } = await import('./MobileShell');
    renderAt(<MobileShell />, '/');
    expect(await screen.findByTestId('scr-projects')).toBeInTheDocument();
    const tabs = within(screen.getByTestId('m-tabbar')).getAllByRole('button');
    expect(tabs.map((b) => b.dataset.testid)).toEqual(['m-tab-projects', 'm-tab-inbox', 'm-tab-code', 'm-tab-map', 'm-tab-ai']);
    expect(screen.getByTestId('m-tab-projects')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('m-tab-code')).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(screen.getByTestId('m-tab-code'));
    expect(loc()).toBe('/');
    expect(document.documentElement.dataset.touch).toBe('mobile');
  });

  it('в проекте: Входящие — оверлей ?tab, Карта — студия проекта, возврат помнит адрес', async () => {
    const { default: MobileShell } = await import('./MobileShell');
    renderAt(<MobileShell />, '/p/calc/code?f=main.py');
    expect(await screen.findByTestId('scr-code')).toBeInTheDocument();
    expect(screen.getByTestId('m-tab-code')).toHaveAttribute('aria-current', 'page');
    fireEvent.click(screen.getByTestId('m-tab-inbox'));
    expect(await screen.findByTestId('scr-inbox')).toBeInTheDocument();
    expect(loc()).toBe('/p/calc/code?tab=inbox');
    expect(screen.getByTestId('m-tab-inbox')).toHaveAttribute('aria-current', 'page');
    fireEvent.click(screen.getByTestId('m-tab-map'));
    expect(await screen.findByTestId('scr-map')).toBeInTheDocument();
    expect(loc()).toBe('/p/calc/map');
    fireEvent.click(screen.getByTestId('m-tab-code'));
    expect(loc()).toBe('/p/calc/code?f=main.py');
  });
});

/* ---------------------------------------------------- код и правка строки */

describe('CodeView — перенос с исходной нумерацией', () => {
  it('номера только у первых частей строк; касание продолжения даёт исходную строку', () => {
    const onTap = vi.fn();
    const src = 'x = 1\nresult = compute(alpha, beta, gamma, delta, epsilon)\ny = 2';
    renderAt(<CodeView content={src} cols={20} onLineTap={onTap} />);
    const code = screen.getByTestId('m-code');
    const firsts = code.querySelectorAll('[data-first="1"]');
    expect([...firsts].map((e) => (e as HTMLElement).dataset.line)).toEqual(['1', '2', '3']);
    const cont = [...code.querySelectorAll<HTMLElement>('[data-line="2"]')].filter((e) => e.dataset.first !== '1');
    expect(cont.length).toBeGreaterThan(0);
    fireEvent.click(cont[0]);
    expect(onTap).toHaveBeenCalledWith(2, expect.any(HTMLElement));
  });
});

const FILE = { path: 'main.py', content: 'a = 1\nb = 2\nc = 3\n', version: 'v1', language: 'python' };

describe('LineEditorScreen — правка строки и конфликт', () => {
  it('сохраняет одну строку с base_version', async () => {
    const onDone = vi.fn();
    calls = mockFetch({
      'GET /api/v2/projects/calc/files/content': () => jsonResponse(FILE),
      'PUT /api/v2/projects/calc/files/content': () => jsonResponse({ path: 'main.py', version: 'v2', size: 1, language: 'python', updated_at: '', origin: 'mobile' }),
    });
    renderAt(<LineEditorScreen pid="calc" path="main.py" line={2} onDone={onDone} />);
    const input = (await screen.findByTestId('m-line-input')) as HTMLTextAreaElement;
    expect(input.value).toBe('b = 2');
    fireEvent.change(input, { target: { value: 'b = 20' } });
    fireEvent.click(screen.getByTestId('m-line-save'));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const put = calls.find((c) => c.method === 'PUT');
    expect(put?.body).toMatchObject({ path: 'main.py', content: 'a = 1\nb = 20\nc = 3\n', base_version: 'v1' });
  });

  it('409: честный конфликт со строкой сервера; «применить к новой» сохраняет на свежую версию', async () => {
    const onDone = vi.fn();
    let n = 0;
    let reads = 0;
    calls = mockFetch({
      'GET /api/v2/projects/calc/files/content': () =>
        jsonResponse(reads++ === 0 ? FILE : { ...FILE, content: 'a = 1\nb = 99\nc = 3\nd = 4\n', version: 'v3' }),
      'PUT /api/v2/projects/calc/files/content': () =>
        n++ === 0
          ? jsonResponse({ error: { code: 'version_conflict', message: 'conflict', details: { current_version: 'v3' } } }, 409)
          : jsonResponse({ path: 'main.py', version: 'v4', size: 1, language: 'python', updated_at: '', origin: 'mobile' }),
    });
    renderAt(<LineEditorScreen pid="calc" path="main.py" line={2} onDone={onDone} />);
    const input = await screen.findByTestId('m-line-input');
    fireEvent.change(input, { target: { value: 'b = 20' } });
    fireEvent.click(screen.getByTestId('m-line-save'));
    const banner = await screen.findByTestId('m-conflict');
    expect(banner).toHaveTextContent('b = 99');
    expect(banner).toHaveTextContent('b = 20');
    expect(onDone).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('m-conflict-apply'));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const puts = calls.filter((c) => c.method === 'PUT');
    expect(puts).toHaveLength(2);
    expect(puts[1].body).toMatchObject({ base_version: 'v3', content: 'a = 1\nb = 20\nc = 3\nd = 4\n' });
  });
});

/* ------------------------------------------------------------- карта */

describe('DrillDownList', () => {
  it('показывает вложенные уровни и соседей; касание уровня — переход', () => {
    const onOpen = vi.fn();
    renderAt(<DrillDownList pid="calc" graph={sampleGraph()} nodeId="proj" onOpen={onOpen} />);
    expect(screen.getByTestId('m-node-app')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('m-node-core'));
    expect(onOpen).toHaveBeenCalledWith('m:b');
  });

  it('у модуля — исходящие зависимости; лист без детей открывает лист действий', () => {
    const onOpen = vi.fn();
    renderAt(<DrillDownList pid="calc" graph={sampleGraph()} nodeId="m:a" onOpen={onOpen} />);
    expect(screen.getByTestId('m-edge-out-core')).toBeInTheDocument();
    expect(screen.queryByTestId('m-edge-out-app')).toBeNull();
    const main = screen.getByTestId('m-node-main');
    fireEvent.click(main);
    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.getAllByText('main').length).toBeGreaterThan(1);
  });
});

/* ------------------------------------------------------------ блоки */

describe('Блоки на телефоне (универсальный редактор)', () => {
  const NM = resolve(__dirname, '../../node_modules');
  beforeEach(async () => {
    setWasmLocator((file) => (file === 'tree-sitter.wasm' ? join(NM, 'web-tree-sitter', file) : join(NM, 'tree-sitter-wasms', 'out', file)));
    ubState.doc = await fromCode('a = 1\nb = 2\nprint(a + b)\n', langById('python')!);
    ubState.writes = [];
  });

  it('список файлов: открываются блоками файлы всех поддержанных языков', async () => {
    calls = mockFetch({
      'GET /api/v2/inbox': () => jsonResponse([]),
      'GET /api/v2/projects/calc/files': () => jsonResponse([
        { path: 'main.py', size: 1, language: 'python' }, { path: 'app.js', size: 1, language: 'javascript' },
        { path: 'server.go', size: 1, language: 'go' }, { path: 'notes.txt', size: 1, language: 'text' },
      ]),
    });
    renderAt(<BlocksScreen pid="calc" />, '/p/calc/blocks');
    expect(await screen.findByText('main.py')).toBeInTheDocument();
    expect(screen.getByText('app.js')).toBeInTheDocument();
    expect(screen.getByText('server.go')).toBeInTheDocument();
    expect(screen.queryByText('notes.txt')).toBeNull();
  });

  it('касание выделяет блок, «Ниже» переставляет его, «Удалить» убирает', async () => {
    renderAt(<BlocksScreen pid="calc" />, '/p/calc/blocks?f=main.py');
    const first = (await screen.findByTestId('m-ub-blocks')).querySelector<HTMLElement>('.ub-block[aria-label="a = 1"] > .ub-head');
    fireEvent.click(first as HTMLElement);
    const bar = await screen.findByTestId('m-ub-actions');
    fireEvent.click(within(bar).getByRole('button', { name: 'Ниже' }));
    const moved = ubState.writes.at(-1) as UDocument;
    expect(moved.root.blocks.map((b) => b.parts[0])).toEqual(['b = 2', 'a = 1', 'print(a + b)']);
    // Подмена документа не применяет запись: выделение осталось на позиции 2 исходного файла («b = 2»).
    fireEvent.click(screen.getByTestId('m-ub-delete'));
    const left = ubState.writes.at(-1) as UDocument;
    expect([...walk(left.root)].map((w) => w.block.parts[0])).toEqual(['a = 1', 'print(a + b)']);
  });

  it('«Добавить блок» открывает палитру языка файла; блок вставляется в конец', async () => {
    renderAt(<BlocksScreen pid="calc" />, '/p/calc/blocks?f=main.py');
    fireEvent.click(await screen.findByTestId('m-ub-add'));
    const sheet = await screen.findByTestId('m-ub-palette');
    fireEvent.click(within(sheet).getByTestId('ub-snippet-print'));
    const next = ubState.writes.at(-1) as UDocument;
    expect(next.root.blocks).toHaveLength(4);
    expect(String(next.root.blocks[3].parts[0])).toContain('print(');
  });
});

/* -------------------------------------------------------- исполнение */

describe('RunControlGrid', () => {
  it('без трассы: запуск доступен, шаги и пауза приглушены с причиной', () => {
    const onRun = vi.fn();
    renderAt(<RunControlGrid running={false} onRun={onRun} />);
    fireEvent.click(screen.getByTestId('m-run-start'));
    expect(onRun).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('m-step-next')).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByTestId('m-step-prev')).toHaveAttribute('aria-disabled', 'true');
    const grid = screen.getByTestId('m-run-grid');
    expect(within(grid).getAllByRole('button').length).toBe(6);
  });

  it('по трассе: шаг вперёд/назад вызывает обработчики, на краях — приглушено', () => {
    const step = { index: 0, total: 3, onPrev: vi.fn(), onNext: vi.fn(), onFirst: vi.fn(), onError: vi.fn() };
    const { rerender } = renderAt(<RunControlGrid running={false} onRun={vi.fn()} step={step} />);
    fireEvent.click(screen.getByTestId('m-step-prev'));
    expect(step.onPrev).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('m-step-next'));
    expect(step.onNext).toHaveBeenCalledTimes(1);
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <RunControlGrid running={false} onRun={vi.fn()} step={{ ...step, index: 2 }} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('m-step-next')).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(screen.getByTestId('m-step-prev'));
    expect(step.onPrev).toHaveBeenCalledTimes(1);
  });
});

/* -------------------------------------------------------------- AI */

const POLICY = { profile_id: null, fallback_chain: [], fallback: 'ask', never_send: [], external_consent_given: false, require_review: true };

describe('ConsentSheet', () => {
  it('согласие: объём и стоимость показаны; «Разрешить» пишет политику и повторяет запрос', async () => {
    calls = mockFetch({
      'GET /api/v2/projects/calc/ai-policy': () => jsonResponse(POLICY),
      'PUT /api/v2/projects/calc/ai-policy': (c) => jsonResponse(c.body),
      'GET /api/v2/ai/profiles': () => jsonResponse([]),
    });
    const onRetry = vi.fn();
    const consent = toConsent('consent', { destination: 'api.example', profile_id: 'p1', model: 'gpt-x', items: [{ type: 'file', ref: 'main.py', tokens: 120 }], cost: 0.0123 });
    renderAt(<ConsentSheet pid="calc" consent={consent} onCancel={vi.fn()} onRetry={onRetry} />);
    const sheet = await screen.findByTestId('m-consent-sheet');
    expect(sheet).toHaveTextContent('main.py · 120');
    expect(sheet).toHaveTextContent('0.0123');
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/ai-policy'))).toBe(true));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    fireEvent.click(screen.getByTestId('m-consent-allow'));
    await waitFor(() => expect(onRetry).toHaveBeenCalledWith());
    expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ external_consent_given: true });
  });

  it('резерв: «Отправить в …» повторяет с fallback_consent, без согласия ничего не уходит', async () => {
    calls = mockFetch({
      'GET /api/v2/projects/calc/ai-policy': () => jsonResponse(POLICY),
      'GET /api/v2/ai/profiles': () => jsonResponse([]),
    });
    const onRetry = vi.fn();
    const onCancel = vi.fn();
    const consent = toConsent('fallback', { profile_id: 'reserve', profile_name: 'Резерв', reason: 'rate_limit', message: 'limit' });
    renderAt(<ConsentSheet pid="calc" consent={consent} onCancel={onCancel} onRetry={onRetry} />);
    expect(await screen.findByTestId('m-consent-sheet')).toHaveTextContent('rate_limit');
    expect(onRetry).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('m-fallback-send'));
    await waitFor(() => expect(onRetry).toHaveBeenCalledWith({ fallback_consent: 'reserve' }));
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('без согласия лист не показывается', () => {
    renderAt(<ConsentSheet pid="calc" consent={null} onCancel={vi.fn()} onRetry={vi.fn()} />);
    expect(screen.queryByTestId('m-consent-sheet')).toBeNull();
  });
});

const CS: Changeset = {
  id: 'cs1',
  title: 'Правка',
  explanation: 'AI предлагает',
  origin: { kind: 'ai', model: 'm' } as Changeset['origin'],
  status: 'pending',
  created_at: '',
  files: [],
  hunks: [
    { id: 'h1', path: 'main.py', old_start: 1, old_lines: 1, new_start: 1, new_lines: 1, header: '@@ -1 +1 @@', lines: ['-a = 1', '+a = 2'] },
    { id: 'h2', path: 'main.py', old_start: 5, old_lines: 1, new_start: 5, new_lines: 1, header: '@@ -5 +5 @@', lines: ['-b = 1', '+b = 2'] },
  ],
};

describe('ревью changeset по ханкам', () => {
  it('hunkSelection считает N из M', () => {
    expect(hunkSelection(CS, new Set(['h1']))).toEqual({ n: 1, m: 2, all: false });
    expect(hunkSelection(CS, new Set(['h1', 'h2']))).toEqual({ n: 2, m: 2, all: true });
  });

  it('снятие ханка → «Принять 1 из 2» отправляет hunk_ids', async () => {
    calls = mockFetch({
      'GET /api/v2/projects/calc/changesets/cs1': () => jsonResponse(CS),
      'POST /api/v2/projects/calc/changesets/cs1/apply': () => jsonResponse({ ...CS, status: 'applied' }),
      'GET /api/v2/inbox': () => jsonResponse([]),
    });
    renderAt(<ChangesetReview pid="calc" cid="cs1" />, '/p/calc/code?tab=ai&cs=cs1');
    await screen.findByTestId('m-hunk-h2');
    await waitFor(() => expect(screen.getByTestId('m-review-apply')).toHaveTextContent(/2\D+2/));
    fireEvent.click(within(screen.getByTestId('m-hunk-h2')).getByRole('checkbox'));
    await waitFor(() => expect(screen.getByTestId('m-review-apply')).toHaveTextContent(/1\D+2/));
    fireEvent.click(screen.getByTestId('m-review-apply'));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/apply'))).toBe(true));
    expect(calls.find((c) => c.url.endsWith('/apply'))?.body).toEqual({ hunk_ids: ['h1'] });
  });

  it('«Отклонить» — reject; после решения действия скрыты', async () => {
    let cur: Changeset = CS;
    calls = mockFetch({
      'GET /api/v2/projects/calc/changesets/cs1': () => jsonResponse(cur),
      'POST /api/v2/projects/calc/changesets/cs1/reject': () => {
        cur = { ...CS, status: 'rejected' };
        return jsonResponse(cur);
      },
      'GET /api/v2/inbox': () => jsonResponse([]),
    });
    renderAt(<ChangesetReview pid="calc" cid="cs1" />, '/p/calc/code?tab=ai&cs=cs1');
    await screen.findByTestId('m-hunk-h1');
    fireEvent.click(screen.getByTestId('m-review-reject'));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/reject'))).toBe(true));
    await waitFor(() => expect(screen.queryByTestId('m-review-apply')).toBeNull());
  });
});

/* ----------------------------------------------------------- workflow */

describe('StepListEditor', () => {
  it('ветки отступом с меткой порта, слияние — ссылка без действий', () => {
    const onOpen = vi.fn();
    const onAddAfter = vi.fn();
    renderAt(<StepListEditor steps={buildSteps(sampleWorkflow())} types={new Map()} onOpen={onOpen} onAddAfter={onAddAfter} />);
    expect(screen.getByTestId('m-step-yes')).toHaveAttribute('data-depth', '1');
    expect(screen.getByTestId('m-step-start')).toHaveAttribute('data-depth', '0');
    expect(screen.getByTestId('m-step-yes')).toHaveTextContent('true');
    expect(screen.getByTestId('m-step-end-ref')).toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('m-step-check')).getAllByRole('button')[0]);
    expect(onOpen).toHaveBeenCalledWith('check', null);
  });

  it('состояние запуска отображается у шага', () => {
    const run = { node_states: { start: { status: 'ok' }, check: { status: 'waiting' } } } as never;
    renderAt(<StepListEditor steps={buildSteps(sampleWorkflow())} types={new Map()} run={run} onOpen={vi.fn()} onAddAfter={vi.fn()} />);
    expect(screen.getByTestId('m-step-check').textContent).not.toBe(screen.getByTestId('m-step-yes').textContent);
    expect(screen.getByTestId('m-step-start').querySelector('.bc-status, [class*="status"]')).not.toBeNull();
  });
});
