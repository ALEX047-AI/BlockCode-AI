/** BC-TC-070: имена и описания шаблонов локализуются (backend отдаёт их на русском). */
import { act } from '@testing-library/react';
import { i18n } from '../../i18n';
import { useUiStore } from '../../state/ui';
import { templateText } from './format';

describe('templateText', () => {
  afterEach(() => {
    act(() => useUiStore.getState().setLanguage('ru'));
  });

  it('en: известный шаблон — из словаря, неизвестный — текст backend', () => {
    act(() => useUiStore.getState().setLanguage('en'));
    const t = i18n.t.bind(i18n) as unknown as Parameters<typeof templateText>[1];
    const demo = templateText({ id: 'calc_engine', name: 'Python Calculator', description: 'Демо-проект: калькулятор' }, t);
    expect(demo.description).toMatch(/^Demo project/);
    const custom = templateText({ id: 'my_tpl', name: 'Мой шаблон', description: 'Описание' }, t);
    expect(custom).toEqual({ name: 'Мой шаблон', description: 'Описание' });
  });

  it('ru: тексты шаблонов на русском', () => {
    const t = i18n.t.bind(i18n) as unknown as Parameters<typeof templateText>[1];
    expect(templateText({ id: 'empty_python', name: 'x', description: 'y' }, t).name).toBe('Пустой Python-проект');
  });
});
