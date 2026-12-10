/** App Builder: операции UI-дерева, события, маршруты и поля БД, FK, sandbox превью, export check. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  addField,
  addRoute,
  addUiNode,
  calcWebTemplate,
  eventChain,
  findNode,
  findParent,
  fkCandidates,
  fkProblems,
  injectPreviewBridge,
  isEmptyModel,
  moveUiNode,
  newUiNode,
  normalizeModel,
  parsePreviewLog,
  pathParams,
  PREVIEW_MSG,
  PREVIEW_SANDBOX,
  removeField,
  removeUiNode,
  renameField,
  renameUiNode,
  resolveAppUpg,
  setEvent,
  shiftUiNode,
  syncPathParams,
  updateField,
  updateRoute,
  validateClient,
} from './model';
import { ExportChecks, ExportPane, groupFiles, PreviewFrame } from './PreviewExport';
import { useAppBuilder } from './store';
import type { AppModel } from './types';
import { jsonResponse, mockFetch } from '../../test-utils';
import './i18n';

const tpl = (): AppModel => calcWebTemplate();
const root = (m: AppModel) => m.ui.pages[0].root;
const ids = (m: AppModel, id: string) => findNode(root(m), id)!.children.map((c) => c.id);

describe('операции UI-дерева', () => {
  it('добавить кнопку в контейнер', () => {
    const m = tpl();
    const btn = newUiNode(m, 'Button');
    const r = addUiNode(m, 'CalcCard', btn);
    expect(r.ok).toBe(true);
    expect(ids(r.model, 'CalcCard').at(-1)).toBe(btn.id);
    expect(validateClient(r.model)).toEqual([]);
  });

  it('нельзя вложить в не-контейнер', () => {
    const m = tpl();
    const r = addUiNode(m, 'EvaluateButton', newUiNode(m, 'Text'));
    expect(r).toMatchObject({ ok: false, reason: 'notContainer' });
  });

  it('вложить контейнер с детьми и переместить элемент внутрь него', () => {
    let m = tpl();
    const card = newUiNode(m, 'Card');
    m = (addUiNode(m, root(m).id, card) as { model: AppModel }).model;
    const r = moveUiNode(m, 'EvaluateButton', card.id);
    expect(r.ok).toBe(true);
    expect(findParent(root(r.model), 'EvaluateButton')!.parent.id).toBe(card.id);
  });

  it('нельзя переместить контейнер внутрь своего потомка и удалить корень', () => {
    const m = tpl();
    expect(moveUiNode(m, 'CalcCard', 'Keypad')).toMatchObject({ ok: false, reason: 'cannotMove' });
    expect(removeUiNode(m, root(m).id)).toMatchObject({ ok: false, reason: 'rootLocked' });
  });

  it('удаление элемента очищает target событий, ссылающихся на него', () => {
    const m = tpl();
    const r = removeUiNode(m, 'ResultText');
    expect(r.ok).toBe(true);
    expect(findNode(root(r.model), 'ResultText')).toBeNull();
    expect(findNode(root(r.model), 'EvaluateButton')!.events.on_click.target).toBeNull();
  });

  it('сдвиг вверх/вниз среди соседей', () => {
    const m = tpl();
    const before = ids(m, 'Keypad');
    const r = shiftUiNode(m, before[0], 1);
    expect(ids(r.model, 'Keypad').slice(0, 2)).toEqual([before[1], before[0]]);
    const back = shiftUiNode(r.model, before[0], -1);
    expect(ids(back.model, 'Keypad')).toEqual(before);
  });

  it('переименование id обновляет ссылки событий и отклоняет дубликаты', () => {
    const m = tpl();
    const r = renameUiNode(m, 'ExpressionInput', 'Expr');
    expect(r.ok).toBe(true);
    expect(findNode(root(r.model), 'ClearButton')!.events.on_click.target).toBe('Expr');
    expect(renameUiNode(m, 'ExpressionInput', 'ClearButton').ok).toBe(false);
  });
});

describe('события', () => {
  it('setEvent ставит и снимает on_click', () => {
    let m = tpl();
    const btn = newUiNode(m, 'Button');
    m = (addUiNode(m, 'CalcCard', btn) as { model: AppModel }).model;
    m = setEvent(m, btn.id, { action: 'navigate', target: 'calc' });
    expect(findNode(root(m), btn.id)!.events.on_click.action).toBe('navigate');
    expect(validateClient(m)).toEqual([]);
    m = setEvent(m, btn.id, null);
    expect(findNode(root(m), btn.id)!.events.on_click).toBeUndefined();
  });

  it('цепочка call_api: элемент → маршрут → функция → цель', () => {
    const m = tpl();
    expect(eventChain(m, findNode(root(m), 'EvaluateButton')!)).toEqual(['EvaluateButton', 'POST /api/evaluate', 'CalcService.evaluate', '→ ResultText']);
  });

  it('клиентская валидация ловит неизвестный маршрут и цель', () => {
    let m = tpl();
    m = setEvent(m, 'ClearButton', { action: 'call_api', route_id: 'nope', target: 'Ghost' });
    const codes = validateClient(m).map((i) => i.code);
    expect(codes).toContain('unknown_route');
    expect(codes).toContain('unknown_target');
  });
});

describe('редактор маршрутов', () => {
  it('pathParams и синхронизация path-параметров', () => {
    expect(pathParams('/api/items/{id}/sub/{sub_id}')).toEqual(['id', 'sub_id']);
    const { model, id } = addRoute(tpl());
    const r = model.api.routes.find((x) => x.id === id)!;
    const synced = syncPathParams({ ...r, path: '/api/history/{id}' });
    expect(synced.params).toEqual([{ name: 'id', location: 'path', type: 'uuid', required: true }]);
    expect(syncPathParams({ ...synced, path: '/api/history' }).params).toEqual([]);
  });

  it('валидация: путь вне /api/, необъявленный параметр, дубликат маршрута', () => {
    let m = tpl();
    m = updateRoute(m, 'health', { path: '/health' });
    expect(validateClient(m).map((i) => i.code)).toContain('invalid_path');
    m = updateRoute(tpl(), 'health', { path: '/api/health/{x}' });
    expect(validateClient(m).map((i) => i.code)).toContain('undeclared_path_param');
    m = updateRoute(tpl(), 'health', { method: 'GET', path: '/api/history' });
    expect(validateClient(m).map((i) => i.code)).toContain('duplicate_route');
  });
});

describe('поля БД и FK', () => {
  it('addField/removeField и PK ⇒ not nullable', () => {
    const { model, name } = addField(tpl(), 'sessions');
    expect(model.db.entities[0].fields.some((f) => f.name === name)).toBe(true);
    const pk = updateField(model, 'sessions', name, { nullable: true, primary_key: true });
    expect(pk.db.entities[0].fields.find((f) => f.name === name)).toMatchObject({ primary_key: true, nullable: false });
    expect(removeField(model, 'sessions', name).db.entities[0].fields.some((f) => f.name === name)).toBe(false);
  });

  it('шаблон calc_web без FK-проблем', () => {
    expect(fkProblems(tpl())).toEqual([]);
    expect(validateClient(tpl())).toEqual([]);
  });

  it('FK на несуществующую сущность / поле', () => {
    let m = updateField(tpl(), 'history', 'session_id', { foreign_key: { entity: 'ghost', field: 'id' } });
    expect(fkProblems(m).map((p) => p.code)).toEqual(['unknown_entity']);
    m = updateField(tpl(), 'history', 'session_id', { foreign_key: { entity: 'sessions', field: 'nope' } });
    expect(fkProblems(m).map((p) => p.code)).toEqual(['unknown_field']);
  });

  it('FK на не-уникальное поле другого типа', () => {
    const m = updateField(tpl(), 'history', 'session_id', { foreign_key: { entity: 'sessions', field: 'client' } });
    expect(fkProblems(m).map((p) => p.code).sort()).toEqual(['fk_not_unique', 'fk_type_mismatch']);
  });

  it('fkCandidates — только PK/UNIQUE того же типа', () => {
    expect(fkCandidates(tpl(), 'uuid').map((c) => c.label)).toEqual(['Session.id', 'History.id']);
    expect(fkCandidates(tpl(), 'text')).toEqual([]);
  });

  it('переименование PK каскадно обновляет FK', () => {
    const r = renameField(tpl(), 'sessions', 'id', 'session_pk');
    expect(r.ok).toBe(true);
    expect(r.model.db.entities[1].fields.find((f) => f.name === 'session_id')!.foreign_key).toEqual({ entity: 'sessions', field: 'session_pk' });
    expect(fkProblems(r.model)).toEqual([]);
    expect(renameField(tpl(), 'sessions', 'id', 'Bad Name').ok).toBe(false);
  });
});

describe('модель и UPG', () => {
  it('normalizeModel заполняет дефолты, пустая модель распознаётся', () => {
    const m = normalizeModel({ db: { entities: [{ id: 'a', name: 'A', table: 'a', fields: [{ name: 'id', type: 'uuid' } as never] }] } });
    expect(m.db.entities[0].fields[0]).toMatchObject({ primary_key: false, nullable: false, unique: false });
    expect(isEmptyModel(normalizeModel({}))).toBe(true);
    expect(isEmptyModel(tpl())).toBe(false);
  });

  it('resolveAppUpg: uicomponent / apiendpoint / datamodel', () => {
    const m = tpl();
    expect(resolveAppUpg('uicomponent:p:app::calc::EvaluateButton', m)).toEqual({ section: 'ui', page: 'calc', node: 'EvaluateButton' });
    expect(resolveAppUpg('apiendpoint:p:app::POST::/api/evaluate', m)).toEqual({ section: 'api', route: 'evaluate' });
    expect(resolveAppUpg('datamodel:p:app::history', m)).toEqual({ section: 'db', entity: 'history' });
  });
});

describe('превью', () => {
  it('iframe только с allow-scripts, без allow-same-origin', () => {
    render(<PreviewFrame html="<html><body><p>hi</p></body></html>" device="mobile" title="Mobile" />);
    const iframe = screen.getByTestId('ab-preview-iframe-mobile') as HTMLIFrameElement;
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts');
    expect(iframe.getAttribute('sandbox')).not.toMatch(/allow-same-origin/);
    expect(PREVIEW_SANDBOX).not.toMatch(/same-origin/);
    expect(iframe.getAttribute('srcdoc')).toContain('<p>hi</p>');
  });

  it('мост журнала внедряется перед </body> и шлёт postMessage', () => {
    const html = injectPreviewBridge('<html><body><div id="bc-preview-log"></div></body></html>');
    expect(html.indexOf('<script>')).toBeLessThan(html.indexOf('</body>'));
    expect(html).toContain(PREVIEW_MSG);
    expect(parsePreviewLog('Запрос: POST /api/evaluate {"expression":"1+1"}')).toEqual({ method: 'POST', url: '/api/evaluate', body: '{"expression":"1+1"}' });
    expect(parsePreviewLog('просто текст')).toBeNull();
  });
});

describe('export check', () => {
  it('ExportChecks показывает статусы и data-ok', () => {
    render(
      <ExportChecks
        result={{
          ok: false,
          checks: [
            { id: 'model', status: 'ok', message: 'Модель корректна' },
            { id: 'pytest', status: 'failed', message: 'Тесты упали' },
          ],
        }}
      />,
    );
    const ul = screen.getByTestId('ab-export-checks');
    expect(ul.dataset.ok).toBe('false');
    expect(ul.textContent).toContain('Тесты упали');
  });

  it('ExportPane: скачивание неактивно до успешной проверки, затем активно', async () => {
    const calls = mockFetch({
      'POST /api/v2/projects/p1/app/export/check': () => jsonResponse({ ok: true, checks: [{ id: 'model', status: 'ok', message: 'ok' }] }),
    });
    act(() => {
      useAppBuilder.getState().reset('p1');
      useAppBuilder.setState({ model: tpl(), saved: tpl(), ctl: { ensureSaved: async () => true } as never });
    });
    render(<ExportPane />);
    const dl = screen.getByTestId('ab-export-download');
    expect(dl.getAttribute('aria-disabled') === 'true' || (dl as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('ab-export-check'));
    await waitFor(() => expect(screen.getByTestId('ab-export-checks').dataset.ok).toBe('true'));
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/app/export/check'))).toBe(true);
    const dl2 = screen.getByTestId('ab-export-download');
    expect(dl2.getAttribute('aria-disabled') === 'true' || (dl2 as HTMLButtonElement).disabled).toBe(false);
  });

  it('groupFiles группирует по каталогам', () => {
    const g = groupFiles([
      { path: 'app/main.py', content: '' },
      { path: 'README.md', content: '' },
      { path: 'app/db.py', content: '' },
    ] as never);
    expect(g.map((x) => x.dir)).toEqual(['', 'app']);
    expect(g[1].files.map((f) => f.path)).toEqual(['app/db.py', 'app/main.py']);
  });
});
