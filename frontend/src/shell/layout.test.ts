/** BC-TC-073: компоновка дока сохраняется по студиям (localStorage + settings.layout) и проверяется на совместимость. */
import { clearLayout, isLayoutCompatible, layoutPanelIds, loadLayout, resetAllLayouts, saveLayout } from './layout';
import { toGlobalSettings, UI_STORAGE_KEY, useUiStore } from '../state/ui';
import { panelsFor, registerBottomTab, registerDockPanel } from './dockRegistry';

const layout = (ids: string[]) => ({ grid: { root: {} }, panels: Object.fromEntries(ids.map((id) => [id, { id }])) });

describe('сохранение компоновки (BC-TC-073)', () => {
  beforeEach(() => resetAllLayouts());

  it('раскладка сохраняется отдельно для каждой студии и попадает в localStorage', () => {
    saveLayout('code', layout(['center', 'project']));
    saveLayout('map', layout(['center']));
    expect(loadLayout('code')).toEqual(layout(['center', 'project']));
    expect(loadLayout('blocks')).toBeNull();
    const stored = JSON.parse(localStorage.getItem(UI_STORAGE_KEY) ?? '{}');
    expect(Object.keys(stored.state.layouts).sort()).toEqual(['code', 'map']);
    // и уходит на сервер в GlobalSettings.layout
    expect(toGlobalSettings(useUiStore.getState()).layout).toHaveProperty('code');
  });

  it('несовместимая раскладка (нет центра или неизвестная панель) отбрасывается', () => {
    const known = ['center', 'project', 'inspector'];
    expect(isLayoutCompatible(layout(['center', 'project']), known, 'center')).toBe(true);
    expect(isLayoutCompatible(layout(['project']), known, 'center')).toBe(false);
    expect(isLayoutCompatible(layout(['center', 'ghost']), known, 'center')).toBe(false);
    expect(isLayoutCompatible(null, known, 'center')).toBe(false);
    expect(layoutPanelIds(layout(['a', 'b']))).toEqual(['a', 'b']);
  });

  it('сброс очищает раскладку студии и все раскладки', () => {
    saveLayout('code', layout(['center']));
    saveLayout('exec', layout(['center']));
    clearLayout('code');
    expect(loadLayout('code')).toBeNull();
    expect(loadLayout('exec')).not.toBeNull();
    resetAllLayouts();
    expect(useUiStore.getState().layouts).toEqual({});
  });

  it('реестр панелей: регистрация, порядок, фильтр по студии, снятие', () => {
    const Dummy = () => null;
    const off1 = registerDockPanel({ id: 't.outline', region: 'left', title: 'Структура', studios: ['code'], component: Dummy, order: 5 });
    const off2 = registerBottomTab({ id: 't.trace', title: 'Trace', component: Dummy, order: 1 });
    expect(panelsFor('code', 'left').map((p) => p.id)).toContain('t.outline');
    expect(panelsFor('map', 'left').map((p) => p.id)).not.toContain('t.outline');
    expect(panelsFor('map', 'bottom').map((p) => p.id)).toContain('t.trace');
    off1();
    off2();
    expect(panelsFor('code', 'left').map((p) => p.id)).not.toContain('t.outline');
  });
});
