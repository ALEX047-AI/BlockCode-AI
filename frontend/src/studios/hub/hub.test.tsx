/** Project Hub с моком fetch: первый запуск, создание из шаблона, таблица/инспектор, удаление с вводом id. */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import HubPage from './index';
import { jsonResponse, mockFetch, type FetchCall } from '../../test-utils';
import type { Project, ProjectSummary, Template } from '../../api/types';

const templates: Template[] = [
  { id: 'empty_python', name: 'Пустой Python-проект', description: 'Минимальный проект с main.py', kind: 'python', files: 1 },
  { id: 'calc_engine', name: 'Python Calculator', description: 'Демо-проект: калькулятор выражений', kind: 'demo', files: 9 },
];

function summary(id: string, name: string, extra: Partial<ProjectSummary> = {}): ProjectSummary {
  return {
    id,
    name,
    description: '',
    version: '0.1.0',
    template: 'calc_engine',
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-02T10:00:00Z',
    opened_at: null,
    revision: 1,
    file_count: 9,
    demo: true,
    ...extra,
  };
}

function project(s: ProjectSummary): Project {
  return {
    ...s,
    files: [],
    settings: {
      language: 'ru',
      generation: { indent: 4, debounce_ms: 300 },
      analysis: { include: ['**/*.py'], exclude: [] },
      execution: { timeout_s: 5, max_steps: 200000, max_events: 5000, max_output_chars: 65536, entry: 'main.py' },
      autosave: { enabled: true, interval_ms: 1500 },
    },
  };
}

function Workspace() {
  const { pid, studio } = useParams();
  return <div data-testid="workspace">{`${pid}/${studio}`}</div>;
}

function renderHub() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route path="/" element={<HubPage />} />
          <Route path="/p/:pid/:studio" element={<Workspace />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Project Hub', () => {
  it('первый запуск: создание проекта из шаблона calc_engine и переход в Block Studio', async () => {
    const created: ProjectSummary[] = [];
    const calls: FetchCall[] = mockFetch({
      'GET /api/v2/projects': () => jsonResponse(created),
      'GET /api/v2/templates': () => jsonResponse(templates),
      'POST /api/v2/projects': (c) => {
        const body = c.body as { name: string; template_id: string };
        const p = summary('calc_engine', body.name);
        created.push(p);
        return jsonResponse(project(p));
      },
      'POST /api/v2/projects/calc_engine/open': () => jsonResponse(project({ ...created[0], opened_at: '2026-12-10T10:00:00Z' })),
    });
    renderHub();

    expect(await screen.findByTestId('hub-first-run')).toHaveTextContent('Добро пожаловать в BlockCode');
    const card = await screen.findByText('Python Calculator', { selector: '.bc-hub-template__name' });
    fireEvent.click(card.closest('button') as HTMLElement);

    const dialog = await screen.findByRole('dialog', { name: 'Новый проект' });
    const name = within(dialog).getByTestId('create-name') as HTMLInputElement;
    await waitFor(() => expect(name.value).toBe('Python Calculator'));
    fireEvent.change(name, { target: { value: 'Мой калькулятор' } });
    fireEvent.click(within(dialog).getByTestId('create-submit'));

    expect(await screen.findByTestId('workspace')).toHaveTextContent('calc_engine/blocks');
    const post = calls.find((c) => c.method === 'POST' && c.url === '/api/v2/projects');
    expect(post?.body).toEqual({ name: 'Мой калькулятор', template_id: 'calc_engine' });
    expect(calls.some((c) => c.method === 'POST' && c.url === '/api/v2/projects/calc_engine/open')).toBe(true);
  });

  it('пустое имя не отправляется — показывается ошибка поля', async () => {
    const calls = mockFetch({
      'GET /api/v2/projects': () => jsonResponse([]),
      'GET /api/v2/templates': () => jsonResponse(templates),
    });
    renderHub();
    fireEvent.click(await screen.findByTestId('hub-new'));
    const dialog = await screen.findByRole('dialog', { name: 'Новый проект' });
    fireEvent.click(within(dialog).getByTestId('create-submit'));
    expect(await within(dialog).findByText('Введите название')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('таблица и инспектор; удаление требует ввода id проекта', async () => {
    let list = [summary('calc_engine', 'Python Calculator'), summary('notes', 'Notes API', { template: 'api_service', demo: false, file_count: 6 })];
    const calls = mockFetch({
      'GET /api/v2/projects': () => jsonResponse(list),
      'GET /api/v2/templates': () => jsonResponse(templates),
      'GET /api/v2/projects/calc_engine/graph': () => jsonResponse({ error: { code: 'graph_not_found', message: 'нет графа' } }, 404),
      'GET /api/v2/projects/notes/graph': () => jsonResponse({ error: { code: 'graph_not_found', message: 'нет графа' } }, 404),
      'DELETE /api/v2/projects/notes': () => {
        list = list.filter((p) => p.id !== 'notes');
        return jsonResponse({ deleted: true });
      },
    });
    renderHub();

    const table = await screen.findByRole('table', { name: 'Проекты' });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    fireEvent.click(within(table).getByText('Notes API'));
    const inspector = await screen.findByTestId('project-inspector');
    expect(inspector).toHaveTextContent('notes');
    expect(await within(inspector).findByText('UPG ещё не построен.')).toBeInTheDocument();

    fireEvent.click(within(inspector).getByRole('button', { name: 'Удалить' }));
    const dialog = await screen.findByRole('dialog', { name: 'Удалить «Notes API»?' });
    const submit = within(dialog).getByTestId('delete-submit');
    fireEvent.change(within(dialog).getByTestId('delete-confirm'), { target: { value: 'note' } });
    expect(submit).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(submit);
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);

    fireEvent.change(within(dialog).getByTestId('delete-confirm'), { target: { value: 'notes' } });
    const enabled = within(dialog).getByTestId('delete-submit');
    expect(enabled).not.toHaveAttribute('aria-disabled');
    fireEvent.click(enabled);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls.find((c) => c.method === 'DELETE')?.url).toBe('/api/v2/projects/notes?confirm=notes');
    await waitFor(() => expect(within(screen.getByRole('table', { name: 'Проекты' })).getAllByRole('row')).toHaveLength(2));
  });

  it('backend недоступен — честное состояние с повтором', async () => {
    globalThis.fetch = (() => Promise.reject(new TypeError('Failed to fetch'))) as typeof fetch;
    renderHub();
    expect(await screen.findByText('Нет связи с backend')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Повторить/ }).length).toBeGreaterThan(0);
  });
});
