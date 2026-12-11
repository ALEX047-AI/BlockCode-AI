/** Аудит Code Studio: несохранённые правки не теряются, внешние изменения файла согласуются с моделями. */
import { describe, expect, it, vi, beforeEach } from 'vitest';

interface FakeModel {
  uri: { scheme: string; authority: string; path: string };
  value: string;
  undo: string[];
  getValue: () => string;
  isDisposed: () => boolean;
}
const models: FakeModel[] = [];
const saved = new Map<string, { content: string; version: string }>();

function model(pid: string, path: string, value: string, savedContent = value, version = 'v1'): FakeModel {
  const m: FakeModel = {
    uri: { scheme: 'bc', authority: pid, path: `/${path}` },
    value,
    undo: [],
    getValue: () => m.value,
    isDisposed: () => false,
  };
  models.push(m);
  saved.set(`${pid}/${path}`, { content: savedContent, version });
  return m;
}

vi.mock('./monaco', () => ({ ensureMonaco: () => ({ editor: { getModels: () => models } }) }));
vi.mock('./models', () => ({
  getSaved: (pid: string, path: string) => saved.get(`${pid}/${path}`) ?? null,
  setSaved: (pid: string, path: string, content: string, version: string) => saved.set(`${pid}/${path}`, { content, version }),
  // Как настоящая replaceModelText: правка через undo-стек (прежний текст можно вернуть)
  replaceModelText: (m: FakeModel, text: string) => {
    m.undo.push(m.value);
    m.value = text;
  },
}));

const { dirtyPaths, reconcileModels } = await import('./unsaved');
const { hasUnsavedChanges, installUnsavedGuard } = await import('./unsavedGuard');

beforeEach(() => {
  models.length = 0;
  saved.clear();
});

describe('несохранённые правки', () => {
  it('dirtyPaths находит модели с правками по всем проектам', () => {
    model('p1', 'a.py', 'x = 2\n', 'x = 1\n');
    model('p1', 'b.py', 'y = 1\n');
    model('p2', 'c.py', 'z\n', '');
    expect(dirtyPaths()).toEqual([{ pid: 'p1', path: 'a.py' }, { pid: 'p2', path: 'c.py' }]);
    expect(dirtyPaths('p1')).toEqual([{ pid: 'p1', path: 'a.py' }]);
  });

  it('beforeunload предупреждает только при наличии правок', () => {
    const off = installUnsavedGuard();
    const ev = () => {
      const e = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    model('p1', 'a.py', 'x = 1\n');
    expect(hasUnsavedChanges()).toBe(false);
    expect(ev()).toBe(false);
    models[0].value = 'x = 2\n';
    expect(hasUnsavedChanges()).toBe(true);
    expect(ev()).toBe(true);
    off();
  });
});

describe('внешние изменения файла (блоки, AI changeset, App Builder)', () => {
  it('модель без правок обновляется до версии сервера через undo-стек', async () => {
    const m = model('p', 'main.py', 'old\n');
    const read = vi.fn(async () => ({ content: 'new\n', version: 'v2' }));
    const r = await reconcileModels('p', [{ path: 'main.py', version: 'v2' }], read);
    expect(r).toEqual({ refreshed: ['main.py'], conflicted: [] });
    expect(m.value).toBe('new\n');
    expect(m.undo).toEqual(['old\n']);
    expect(saved.get('p/main.py')).toEqual({ content: 'new\n', version: 'v2' });
  });

  it('модель с правками не перезаписывается — конфликт (сохранение откроет сравнение)', async () => {
    const m = model('p', 'main.py', 'mine\n', 'old\n');
    const read = vi.fn();
    const r = await reconcileModels('p', [{ path: 'main.py', version: 'v2' }], read);
    expect(r).toEqual({ refreshed: [], conflicted: ['main.py'] });
    expect(m.value).toBe('mine\n');
    expect(read).not.toHaveBeenCalled();
    expect(saved.get('p/main.py')?.version).toBe('v1');
  });

  it('правка, начатая во время загрузки новой версии, не теряется', async () => {
    const m = model('p', 'main.py', 'old\n');
    const read = vi.fn(async () => {
      m.value = 'typed while loading\n';
      return { content: 'new\n', version: 'v2' };
    });
    const r = await reconcileModels('p', [{ path: 'main.py', version: 'v2' }], read);
    expect(r.conflicted).toEqual(['main.py']);
    expect(m.value).toBe('typed while loading\n');
  });

  it('та же версия и другие проекты не трогаются', async () => {
    model('p', 'a.py', 'a\n');
    model('q', 'a.py', 'q\n');
    const read = vi.fn();
    const r = await reconcileModels('p', [{ path: 'a.py', version: 'v1' }], read);
    expect(r).toEqual({ refreshed: [], conflicted: [] });
    expect(read).not.toHaveBeenCalled();
  });
});
