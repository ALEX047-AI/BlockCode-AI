/** API-клиент: структурированные ошибки, недоступность backend, problems[] импорта, query. */
import { http, buildUrl } from './http';
import { ApiError, isApiError, problemsOf } from './errors';
import { api } from './api';
import { jsonResponse, mockFetch } from '../test-utils';

describe('http-клиент', () => {
  it('ответ {error: {...}} превращается в ApiError с кодом и деталями', async () => {
    mockFetch({
      'PATCH /api/v2/projects/calc': () =>
        jsonResponse({ error: { code: 'revision_conflict', message: 'Проект изменился', details: { current_revision: 3 }, request_id: 'r1' } }, 409),
    });
    const err = await api.patchProject('calc', { name: 'x', base_revision: 1 }).catch((e: unknown) => e);
    expect(isApiError(err)).toBe(true);
    const e = err as ApiError;
    expect(e.status).toBe(409);
    expect(e.code).toBe('revision_conflict');
    expect(e.isConflict).toBe(true);
    expect(e.details).toEqual({ current_revision: 3 });
    expect(e.requestId).toBe('r1');
  });

  it('сетевой сбой — ApiError(0, network_error), считается недоступностью backend', async () => {
    globalThis.fetch = (() => Promise.reject(new TypeError('Failed to fetch'))) as typeof fetch;
    const e = (await http('GET', '/health').catch((x: unknown) => x)) as ApiError;
    expect(e.code).toBe('network_error');
    expect(e.status).toBe(0);
    expect(e.isUnavailable).toBe(true);
  });

  it('FastAPI {detail} и 502 прокси распознаются', async () => {
    mockFetch({
      'GET /api/v2/projects': () => jsonResponse({ detail: [{ loc: ['query'], msg: 'bad' }] }, 422),
      'GET /api/v2/health': () => new Response('Bad Gateway', { status: 502 }),
    });
    const v = (await api.listProjects().catch((x: unknown) => x)) as ApiError;
    expect(v.code).toBe('validation_failed');
    const g = (await api.health().catch((x: unknown) => x)) as ApiError;
    expect(g.isUnavailable).toBe(true);
    expect(g.message).toBe('Backend недоступен');
  });

  it('удаление передаёт confirm в query; пустые параметры отбрасываются', async () => {
    const calls = mockFetch({ 'DELETE /api/v2/projects/calc': () => jsonResponse({ deleted: true }) });
    await api.deleteProject('calc', 'calc');
    expect(calls[0].url).toBe('/api/v2/projects/calc?confirm=calc');
    expect(buildUrl('/x', { a: '', b: undefined, c: 0 })).toBe('/x?c=0');
  });

  it('problemsOf достаёт problems[] из 422 импорта', () => {
    const e = new ApiError(422, 'invalid_archive', 'Архив не прошёл проверку', {
      problems: [{ code: 'legacy_invalid', message: 'нет поля files' }, { path: 'a.py', message: 'битый файл' }, 'просто строка'],
    });
    expect(problemsOf(e)).toEqual(['нет поля files', 'a.py: битый файл', 'просто строка']);
    expect(problemsOf(new Error('x'))).toEqual([]);
  });
});
