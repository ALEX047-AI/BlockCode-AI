/** Ревью changeset: частичное принятие, отклонение, откат, конфликт ревизии, событие для студий. */
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { jsonResponse } from '../../test-utils';
import { ApiError } from '../../api/errors';
import type { Changeset } from '../../api/types';
import { useAiUi } from '../store';
import { mockAi, renderAi } from '../testing';
import { ChangesetReviewHost } from './ChangesetReview';
import { ChangesetHistory } from './ChangesetHistory';
import { applyPayload, conflictOf, impactOf, initialSelection, onChangesetApplied, type ChangesetEventDetail } from './logic';

vi.mock('./MonacoDiff', () => ({
  default: ({ original, modified }: { original: string; modified: string }) => (
    <div data-testid="monaco-diff">
      {original.length}/{modified.length}
    </div>
  ),
}));

const CS: Changeset = {
  id: 'cs_1',
  title: 'AI: деление на ноль',
  explanation: 'apply_op — единственное место деления.',
  origin: { kind: 'ai', model: 'mistralai/codestral-2508', profile_id: 'aip_or' },
  status: 'pending',
  created_at: '2026-12-10T10:00:00Z',
  files: [
    { path: 'ops.py', base_version: 'sha256:a', old_content: 'a\nb\n', new_content: 'a\nB\nc\n', status: 'modified' },
    { path: 'tests/test_ops.py', base_version: null, old_content: null, new_content: 'def test(): pass\n', status: 'added' },
  ],
  hunks: [
    { id: 'h1', path: 'ops.py', old_start: 2, old_lines: 1, new_start: 2, new_lines: 2, header: '@@ -2 +2,2 @@', lines: ['-b', '+B', '+c'] },
    { id: 'h2', path: 'tests/test_ops.py', old_start: 0, old_lines: 0, new_start: 1, new_lines: 1, header: '@@ -0,0 +1 @@', lines: ['+def test(): pass'] },
  ],
};

function openReview() {
  act(() => useAiUi.getState().openReview('p1', 'cs_1'));
}

afterEach(() => act(() => useAiUi.getState().closeReview()));

describe('логика changeset', () => {
  it('все ханки → apply без hunk_ids (атомарно целиком); часть → список', () => {
    const all = initialSelection(CS);
    expect(applyPayload(CS, all)).toBeUndefined();
    expect(applyPayload(CS, new Set(['h2']))).toEqual(['h2']);
  });

  it('последствия: блоки, тесты, новый файл, метка AI; конфликт 409 распознаётся', () => {
    const keys = impactOf(CS, null).map((l) => l.key);
    expect(keys).toEqual(expect.arrayContaining(['impact.blocks', 'impact.add', 'impact.tests', 'impact.origin', 'impact.mapUnknown']));
    const graph = { nodes: [{ id: 'fn:ops.apply', file: 'ops.py' }], edges: [] } as never;
    expect(impactOf(CS, graph).find((l) => l.key === 'impact.map')?.vars).toEqual({ path: 'ops.py', n: 1 });
    expect(conflictOf(new ApiError(409, 'revision_conflict', 'Файл изменился', { path: 'ops.py' }))).toEqual({ path: 'ops.py', message: 'Файл изменился' });
    expect(conflictOf(new ApiError(409, 'invalid_state', 'x'))).toBeNull();
  });
});

describe('ChangesetReview', () => {
  it('частичное принятие: «Принять 1 из 2» → apply с hunk_ids, событие для студий', async () => {
    const events: ChangesetEventDetail[] = [];
    const off = onChangesetApplied((d) => events.push(d));
    const calls = mockAi({
      'GET /api/v2/projects/p1/changesets/cs_1': () => jsonResponse(CS),
      'POST /api/v2/projects/p1/changesets/cs_1/apply': () =>
        jsonResponse({ ...CS, status: 'partially_applied', revision_after: 5, hunks: CS.hunks.map((h) => ({ ...h, accepted: h.id === 'h1' })) }),
    });
    renderAi(<ChangesetReviewHost />);
    openReview();
    expect(await screen.findByTestId('cs-apply')).toHaveTextContent('Принять 2 из 2');
    expect(screen.getByTestId('cs-explanation')).toHaveTextContent('apply_op');
    expect(screen.getByTestId('cs-impact')).toHaveTextContent('Тесты: изменено файлов 1, не запускались');
    expect(await screen.findByTestId('monaco-diff')).toHaveTextContent('4/6');
    fireEvent.click(screen.getByText('tests/test_ops.py'));
    fireEvent.click(await screen.findByTestId('hunk-toggle-h2'));
    expect(screen.getByTestId('cs-apply')).toHaveTextContent('Принять 1 из 2');
    fireEvent.click(screen.getByTestId('cs-apply'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/apply'))?.body).toEqual({ hunk_ids: ['h1'] }));
    await waitFor(() => expect(screen.getByTestId('cs-status')).toHaveTextContent('принят частично'));
    expect(events).toEqual([{ projectId: 'p1', changesetId: 'cs_1', action: 'applied', paths: ['ops.py', 'tests/test_ops.py'], revision: 5 }]);
    expect(screen.getByTestId('cs-revert')).toBeInTheDocument();
    off();
  });

  it('отклонение', async () => {
    const calls = mockAi({
      'GET /api/v2/projects/p1/changesets/cs_1': () => jsonResponse(CS),
      'POST /api/v2/projects/p1/changesets/cs_1/reject': () => jsonResponse({ ...CS, status: 'rejected' }),
    });
    renderAi(<ChangesetReviewHost />);
    openReview();
    fireEvent.click(await screen.findByTestId('cs-reject'));
    await waitFor(() => expect(screen.getByTestId('cs-status')).toHaveTextContent('отклонён'));
    expect(calls.some((c) => c.url.endsWith('/apply'))).toBe(false);
    expect(screen.queryByTestId('cs-apply')).toBeNull();
  });

  it('откат применённого changeset', async () => {
    const applied = { ...CS, status: 'applied' as const, hunks: CS.hunks.map((h) => ({ ...h, accepted: true })) };
    const events: ChangesetEventDetail[] = [];
    const off = onChangesetApplied((d) => events.push(d));
    const calls = mockAi({
      'GET /api/v2/projects/p1/changesets/cs_1': () => jsonResponse(applied),
      'POST /api/v2/projects/p1/changesets/cs_1/revert': () => jsonResponse({ ...applied, status: 'reverted' }),
    });
    renderAi(<ChangesetReviewHost />);
    openReview();
    fireEvent.click(await screen.findByTestId('cs-revert'));
    await waitFor(() => expect(screen.getByTestId('cs-status')).toHaveTextContent('откатан'));
    expect(calls.some((c) => c.url.endsWith('/revert'))).toBe(true);
    expect(events[0].action).toBe('reverted');
    off();
  });

  it('конфликт ревизии 409 — честный диалог, ничего не применено; пересоздание на текущей версии', async () => {
    const calls = mockAi({
      'GET /api/v2/projects/p1/changesets/cs_1': () => jsonResponse(CS),
      'POST /api/v2/projects/p1/changesets/cs_1/apply': () =>
        jsonResponse({ error: { code: 'revision_conflict', message: 'Файл изменился после того, как была получена его версия: ops.py', details: { path: 'ops.py' } } }, 409),
      'POST /api/v2/projects/p1/changesets': () => jsonResponse({ ...CS, id: 'cs_2' }),
      'POST /api/v2/projects/p1/changesets/cs_1/reject': () => jsonResponse({ ...CS, status: 'rejected' }),
      'GET /api/v2/projects/p1/changesets/cs_2': () => jsonResponse({ ...CS, id: 'cs_2' }),
    });
    renderAi(<ChangesetReviewHost />);
    openReview();
    fireEvent.click(await screen.findByTestId('cs-apply'));
    expect(await screen.findByText('Конфликт ревизии: ничего не применено')).toBeInTheDocument();
    expect(screen.getByTestId('cs-conflict')).toHaveTextContent('ops.py');
    fireEvent.click(screen.getByTestId('cs-recreate'));
    await waitFor(() => expect(useAiUi.getState().review?.changesetId).toBe('cs_2'));
    const created = calls.find((c) => c.method === 'POST' && c.url === '/api/v2/projects/p1/changesets')!.body as { files: unknown[]; origin: unknown };
    expect(created.files).toEqual([{ path: 'ops.py', new_content: 'a\nB\nc\n' }, { path: 'tests/test_ops.py', new_content: 'def test(): pass\n' }]);
    expect(created.origin).toEqual(CS.origin);
  });

  it('история changesets проекта открывает ревью', async () => {
    mockAi({ 'GET /api/v2/projects/p1/changesets': () => jsonResponse([CS, { ...CS, id: 'cs_0', status: 'applied', created_at: '2026-12-09T10:00:00Z' }]) });
    renderAi(<ChangesetHistory pid="p1" />);
    fireEvent.click(await screen.findByTestId('cs-item-cs_0'));
    expect(useAiUi.getState().review).toEqual({ pid: 'p1', changesetId: 'cs_0' });
  });
});
