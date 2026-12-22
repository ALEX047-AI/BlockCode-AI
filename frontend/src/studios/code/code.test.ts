/**
 * Тесты Code Studio и общего слоя редактора: дерево файлов, группы вкладок, конфликт 409,
 * языки по расширению, отметки строк, форматирование пробелов, маркеры, F12 по UPG, канал exec-line,
 * полнота i18n-пакетов bcCode/bcBlocks (ru ⇄ en).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueryClient } from '@tanstack/react-query';
import type { FileMeta, UPGGraph, UPGNode } from '../../api/types';
import { ApiError } from '../../api/errors';

// Модели Monaco подменяются простыми буферами: тесту нужен только текст и «сохранённая» версия.
const buffers = new Map<string, { value: string }>();
const savedState = new Map<string, { content: string; version: string }>();
vi.mock('../../editor/models', () => ({
  getModel: (pid: string, path: string) => {
    const b = buffers.get(`${pid}/${path}`);
    return b ? { getValue: () => b.value, setValue: (v: string) => { b.value = v; } } : null;
  },
  getSaved: (pid: string, path: string) => savedState.get(`${pid}/${path}`) ?? null,
  setSaved: (pid: string, path: string, content: string, version: string) => savedState.set(`${pid}/${path}`, { content, version }),
  ensureModel: vi.fn(),
  renameModel: vi.fn(),
  disposeModel: vi.fn(),
}));
const writeFile = vi.fn();
const readFile = vi.fn();
vi.mock('../../api/api', () => ({
  api: {
    writeFile: (...a: unknown[]) => writeFile(...a),
    readFile: (...a: unknown[]) => readFile(...a),
    analyzeProject: vi.fn(async () => ({ diagnostics: [] })),
  },
}));
vi.mock('../../sync', async (orig) => {
  const real = await orig<typeof import('../../sync')>();
  return { ...real, syncApi: { ...real.syncApi, check: vi.fn(async () => ({ state: 'in_sync' })) } };
});

import { buildFileTree, renamePlan, remapVirtualDirs, pruneVirtualDirs, validateName, ancestorsOf, fileIcon } from './fileTree';
import { useCodeStudio } from './store';
import { saveFile, resolveConflictWith, acceptTheirs } from './fileOps';
import { resolveDefinition, wordAt, enclosingNode } from './definition';
import { languageOf } from '../../editor/language';
import { computeLineMarks, expandRanges, glyphClass, lineClass } from '../../editor/lineMarks';
import { normalizeWhitespace } from '../../editor/format';
import { toMarkers, countProblems } from '../../editor/diagnostics';
import { emitExecLine, getExecLine, onExecLine } from '../../editor/execLine';
import { codeRu, codeEn } from './i18n';
import { blocksRu, blocksEn } from '../blocks/i18n';
import { useProjectStore } from '../../state/project';

const meta = (path: string): FileMeta => ({ path, version: 'sha256:0', size: 1 }) as unknown as FileMeta;
const qc = { invalidateQueries: vi.fn() } as unknown as QueryClient;

describe('дерево файлов', () => {
  const files = ['main.py', 'calculator/evaluator.py', 'calculator/parser.py', 'web/index.html', 'README.md'].map(meta);

  it('папки идут раньше файлов, обе группы по алфавиту, пустые папки сессии видны', () => {
    const tree = buildFileTree(files, ['docs/empty']);
    expect(tree.map((n) => n.name)).toEqual(['calculator', 'docs', 'web', 'main.py', 'README.md']);
    const docs = tree.find((n) => n.name === 'docs');
    expect(docs?.children?.[0]).toMatchObject({ name: 'empty', dir: true, path: 'docs/empty', id: 'dir:docs/empty' });
    expect(tree.find((n) => n.name === 'calculator')?.children?.map((c) => c.name)).toEqual(['evaluator.py', 'parser.py']);
  });

  it('переименование папки переносит все вложенные файлы', () => {
    expect(renamePlan(files, 'calculator', 'calc', true)).toEqual([
      ['calculator/evaluator.py', 'calc/evaluator.py'],
      ['calculator/parser.py', 'calc/parser.py'],
    ]);
    expect(renamePlan(files, 'main.py', 'app.py', false)).toEqual([['main.py', 'app.py']]);
  });

  it('пустые папки: перенос, удаление и забывание после появления файла', () => {
    expect(remapVirtualDirs(['a', 'a/b', 'c'], 'a', 'x')).toEqual(['x', 'x/b', 'c']);
    expect(remapVirtualDirs(['a', 'a/b', 'c'], 'a', null)).toEqual(['c']);
    expect(pruneVirtualDirs(['calculator', 'empty'], files)).toEqual(['empty']);
    expect(ancestorsOf('a/b/c.py')).toEqual(['dir:a', 'dir:a/b']);
  });

  it('проверка имён', () => {
    const existing = new Set(['main.py']);
    expect(validateName('', 'x', existing)).toBe('empty');
    expect(validateName('a/b', 'a/b', existing)).toBe('slash');
    expect(validateName('..', '..', existing)).toBe('dots');
    expect(validateName('main.py', 'main.py', existing)).toBe('exists');
    expect(validateName('ok.py', 'ok.py', existing)).toBeNull();
  });

  it('иконки по типу файла различаются', () => {
    expect(fileIcon('a.py')).toBe(fileIcon('b.ts'));
    expect(fileIcon('a.json')).not.toBe(fileIcon('a.py'));
    expect(fileIcon('a.css')).not.toBe(fileIcon('a.html'));
  });
});

describe('вкладки и разделение редактора', () => {
  beforeEach(() => useCodeStudio.setState({ split: false, focused: 'A', groupB: { files: [], active: null } }));

  it('Ctrl+\\ открывает вторую группу с текущим файлом, закрытие последней вкладки сворачивает её', () => {
    const cs = useCodeStudio.getState();
    cs.setSplit(true, 'main.py');
    expect(useCodeStudio.getState()).toMatchObject({ split: true, focused: 'B', groupB: { files: ['main.py'], active: 'main.py' } });
    useCodeStudio.getState().openInB('lib.py');
    expect(useCodeStudio.getState().groupB).toEqual({ files: ['main.py', 'lib.py'], active: 'lib.py' });
    useCodeStudio.getState().closeInB('lib.py');
    expect(useCodeStudio.getState().groupB.active).toBe('main.py');
    useCodeStudio.getState().closeInB('main.py');
    expect(useCodeStudio.getState().split).toBe(false);
  });

  it('переименование файла обновляет вкладки второй группы', () => {
    useCodeStudio.getState().setSplit(true, 'a.py');
    useCodeStudio.getState().renameEverywhere('a.py', 'b.py');
    expect(useCodeStudio.getState().groupB).toEqual({ files: ['b.py'], active: 'b.py' });
  });

  it('грязная вкладка становится чистой после markSaved', () => {
    const ps = useProjectStore.getState();
    ps.openFile('dirty.py', { baseVersion: 'v1' });
    ps.setBuffer('dirty.py', 'x = 1\n');
    expect(useProjectStore.getState().dirtyFiles().map((f) => f.path)).toContain('dirty.py');
    useProjectStore.getState().markSaved('dirty.py', 'v2');
    expect(useProjectStore.getState().dirtyFiles().map((f) => f.path)).not.toContain('dirty.py');
  });
});

describe('сохранение и конфликт 409', () => {
  beforeEach(() => {
    buffers.clear();
    savedState.clear();
    writeFile.mockReset();
    readFile.mockReset();
    useCodeStudio.setState({ conflict: null });
  });

  it('PUT уходит с base_version сохранённой версии', async () => {
    buffers.set('p/a.py', { value: 'x = 2\n' });
    savedState.set('p/a.py', { content: 'x = 1\n', version: 'sha256:old' });
    writeFile.mockResolvedValue({ path: 'a.py', version: 'sha256:new' });
    expect(await saveFile('p', 'a.py', qc, { quiet: true })).toBe('saved');
    expect(writeFile).toHaveBeenCalledWith('p', { path: 'a.py', content: 'x = 2\n', base_version: 'sha256:old', source: 'code' });
    expect(savedState.get('p/a.py')).toEqual({ content: 'x = 2\n', version: 'sha256:new' });
  });

  it('без изменений запрос не отправляется', async () => {
    buffers.set('p/a.py', { value: 'x = 1\n' });
    savedState.set('p/a.py', { content: 'x = 1\n', version: 'v' });
    expect(await saveFile('p', 'a.py', qc)).toBe('clean');
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('409 открывает сравнение «моя / их» с актуальной версией сервера', async () => {
    buffers.set('p/a.py', { value: 'mine\n' });
    savedState.set('p/a.py', { content: 'base\n', version: 'v1' });
    writeFile.mockRejectedValue(new ApiError(409, 'version_conflict', 'conflict'));
    readFile.mockResolvedValue({ path: 'a.py', content: 'theirs\n', version: 'v2' });
    expect(await saveFile('p', 'a.py', qc)).toBe('conflict');
    expect(useCodeStudio.getState().conflict).toMatchObject({ path: 'a.py', mine: 'mine\n', theirs: { content: 'theirs\n', version: 'v2' } });
  });

  it('«моя» записывается поверх их версии (base_version = их), «их» заменяет буфер', async () => {
    buffers.set('p/a.py', { value: 'mine\n' });
    writeFile.mockResolvedValue({ version: 'v3' });
    expect(await resolveConflictWith('p', qc, 'mine\n', 'v2', 'a.py')).toBe(true);
    expect(writeFile).toHaveBeenLastCalledWith('p', { path: 'a.py', content: 'mine\n', base_version: 'v2', source: 'code' });
    acceptTheirs('p', 'a.py', { content: 'theirs\n', version: 'v2' });
    expect(buffers.get('p/a.py')?.value).toBe('theirs\n');
    expect(savedState.get('p/a.py')?.version).toBe('v2');
  });
});

describe('languageOf', () => {
  it.each([
    ['a/b.py', 'python'], ['x.pyi', 'python'], ['index.html', 'html'], ['s.css', 'css'], ['s.scss', 'scss'],
    ['app.js', 'javascript'], ['m.cjs', 'javascript'], ['c.tsx', 'typescript'], ['p.json', 'json'], ['README.md', 'markdown'],
    ['pyproject.toml', 'ini'], ['c.yml', 'yaml'], ['Dockerfile', 'dockerfile'], ['.env', 'ini'], ['.env.local', 'ini'], ['run.sh', 'shell'],
    ['main.cpp', 'cpp'], ['a.h', 'cpp'], ['A.java', 'java'], ['P.cs', 'csharp'], ['m.go', 'go'], ['l.rs', 'rust'], ['x.c', 'c'],
    ['noext', 'plaintext'],
  ])('%s → %s', (p, lang) => expect(languageOf(p)).toBe(lang));
});

describe('отметки строк', () => {
  it('приоритет значка ✕ > ▶ > AI > ✎, фон — по всем отметкам, строки вне файла отбрасываются', () => {
    const marks = computeLineMarks({ manual: [2, 3, 99], ai: [[3, 4]], exec: 3, errors: [4], lineCount: 10 });
    expect(marks).toEqual([
      { line: 2, glyph: 'manual', kinds: ['manual'] },
      { line: 3, glyph: 'exec', kinds: ['exec', 'ai', 'manual'] },
      { line: 4, glyph: 'error', kinds: ['error', 'ai'] },
    ]);
    expect(expandRanges([1, [5, 7]])).toEqual([1, 5, 6, 7]);
    expect(glyphClass('ai')).toBe('bc-glyph bc-glyph--ai');
    expect(lineClass(['exec', 'ai'])).toBe('bc-line--exec bc-line--ai');
  });
});

describe('форматирование (только пробелы)', () => {
  it('табы в отступе → пробелы, хвостовые пробелы и лишние пустые строки удаляются', () => {
    const r = normalizeWhitespace('def f():\r\n\treturn 1   \n\n\n', { tabSize: 4, python: true });
    expect(r.text).toBe('def f():\n    return 1\n');
    expect(r.changedLines).toBeGreaterThan(0);
  });

  it('содержимое многострочных литералов не меняется, уже чистый текст — без изменений', () => {
    const src = 's = """a  \n\tb  \n"""\nx = 1\n';
    expect(normalizeWhitespace(src, { python: true }).text).toBe(src);
    expect(normalizeWhitespace('x = 1\n').changedLines).toBe(0);
  });
});

describe('диагностика → маркеры', () => {
  it('колонки backend с 0 → Monaco с 1; без конца — до конца строки', () => {
    const m = toMarkers([
      { file: 'a.py', line: 3, col: 4, severity: 'error', code: 'E1', message: 'boom' },
      { file: 'a.py', line: 1, col: 0, end_line: 1, end_col: 5, severity: 'warning', code: 'W1', message: 'w' },
    ], () => 20);
    expect(m[0]).toMatchObject({ startLineNumber: 3, startColumn: 5, endLineNumber: 3, endColumn: 21, severity: 'error' });
    expect(m[1]).toMatchObject({ startColumn: 1, endColumn: 6 });
    expect(countProblems({ 'a.py': [{ severity: 'error' }, { severity: 'warning' }, { severity: 'info' }] as never })).toEqual({ errors: 1, warnings: 1 });
  });
});

describe('F12 по UPG', () => {
  const node = (id: string, kind: string, name: string, file: string, line: number, end: number): UPGNode =>
    ({ id, kind, name, qualname: name, project_id: 'p', file, range: { line, end_line: end }, origin: 'static', confidence: 'certain', attrs: {} }) as unknown as UPGNode;
  const graph = {
    nodes: [
      node('f:main', 'Function', 'main', 'main.py', 1, 5),
      node('f:evaluate', 'Function', 'evaluate', 'calculator/evaluator.py', 10, 30),
      node('f:evaluate2', 'Function', 'evaluate', 'other.py', 1, 3),
      node('v:x', 'Variable', 'x', 'main.py', 7, 7),
    ],
    edges: [{ id: 'e', kind: 'CALLS', source: 'f:main', target: 'f:evaluate' }],
  } as unknown as UPGGraph;

  it('предпочитает цель ребра CALLS из объемлющей функции', () => {
    expect(enclosingNode(graph, 'main.py', 3)?.id).toBe('f:main');
    expect(resolveDefinition(graph, 'main.py', 3, 'evaluate')?.id).toBe('f:evaluate');
    expect(resolveDefinition(graph, 'main.py', 9, 'x')?.id).toBe('v:x');
    expect(resolveDefinition(graph, 'main.py', 3, 'missing')).toBeNull();
  });

  it('слово под курсором', () => {
    expect(wordAt('    return evaluate(tokens)', 14)).toBe('evaluate');
    expect(wordAt('    return evaluate(tokens)', 2)).toBe('');
  });
});

describe('канал exec:line', () => {
  it('событие доходит до подписчика, последнее значение доступно', () => {
    const seen: unknown[] = [];
    const off = onExecLine((d) => seen.push(d));
    emitExecLine({ file: 'main.py', line: 4, mode: 'live' });
    emitExecLine(null);
    off();
    emitExecLine({ file: 'x.py', line: 1 });
    expect(seen).toEqual([{ file: 'main.py', line: 4, mode: 'live' }, null]);
    expect(getExecLine()).toEqual({ file: 'x.py', line: 1 });
  });
});

describe('i18n пакеты студий', () => {
  const keys = (o: object, p = ''): string[] =>
    Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' && v ? keys(v as object, `${p}${k}.`) : [`${p}${k}`])).sort();

  it('ru и en совпадают по ключам (bcCode, bcBlocks)', () => {
    expect(keys(codeEn)).toEqual(keys(codeRu));
    expect(keys(blocksEn)).toEqual(keys(blocksRu));
  });

  it('все ключи bcBlocks/bcCode из исходников есть в ru', async () => {
    const mods = import.meta.glob(['../blocks/*.tsx', '../blocks/blockly/*.ts', './*.tsx', './*.ts', '!./*.test.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const ruKeys = { bcBlocks: new Set(keys(blocksRu)), bcCode: new Set(keys(codeRu)) };
    const missing: string[] = [];
    for (const [file, src] of Object.entries(mods)) {
      for (const m of src.matchAll(/'(bcBlocks|bcCode):([A-Za-z0-9_.]+)'/g)) {
        const ns = m[1] as 'bcBlocks' | 'bcCode';
        if (!ruKeys[ns].has(m[2])) missing.push(`${file}: ${m[1]}:${m[2]}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
