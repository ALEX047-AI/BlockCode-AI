// @vitest-environment jsdom
/**
 * Редактор универсальных блоков: отображение, клавиатура, правка на месте; заготовки палитры дают
 * правильный код во всех языках; подсветка.
 */
import { join, resolve } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { fromCode } from './fromCode';
import { toCode } from './toCode';
import { setWasmLocator } from './parser';
import { langById, LANGUAGES } from './languages';
import { snippetsFor, expandSnippet } from './snippets';
import { tokenize } from './highlight';
import { walk, type UDocument } from './model';
import { BlockEditor } from './editor/BlockEditor';
import { registerUbI18n, ubEn, ubRu } from './i18n';
import { blockAtPath, type BlockPath } from './edit';

const NM = resolve(__dirname, '../../node_modules');

beforeAll(() => {
  registerUbI18n();
  setWasmLocator((file) =>
    file === 'tree-sitter.wasm' ? join(NM, 'web-tree-sitter', file) : join(NM, 'tree-sitter-wasms', 'out', file),
  );
});

/** Обвязка: документ живёт в состоянии, правки проходят через код (как в студии). */
function Harness({ initial, onCode }: { initial: UDocument; onCode: (code: string) => void }) {
  const [doc, setDoc] = useState(initial);
  const [sel, setSel] = useState<BlockPath | null>([0]);
  const selected = sel ? blockAtPath(doc, sel)?.id ?? null : null;
  return (
    <BlockEditor
      doc={doc}
      selected={selected}
      onSelect={(id) => {
        if (!id) return setSel(null);
        for (const { block } of walk(doc.root)) if (block.id === id) setSel(pathOfId(doc, id));
      }}
      onChange={(next, select) => {
        const code = toCode(next);
        onCode(code);
        void fromCode(code, langById(doc.lang)!).then((d) => {
          setDoc(d);
          if (select !== undefined) setSel(select);
        });
      }}
      onUndo={() => undefined}
      onRedo={() => undefined}
      collapsed={new Set()}
      onToggleCollapse={() => undefined}
    />
  );
}

function pathOfId(doc: UDocument, id: string): BlockPath | null {
  const visit = (blocks: UDocument['root']['blocks'], acc: number[]): number[] | null => {
    for (let i = 0; i < blocks.length; i++) {
      if (blocks[i].id === id) return [...acc, i];
      let ord = 0;
      for (const p of blocks[i].parts) {
        if (typeof p === 'string') continue;
        const r = visit(p.blocks, [...acc, i, ord++]);
        if (r) return r;
      }
    }
    return null;
  };
  return visit(doc.root.blocks, []);
}

const flush = () => new Promise((r) => setTimeout(r, 30));

describe('редактор блоков', () => {
  it('показывает блоки как строки кода с вложенностью', async () => {
    const doc = await fromCode('x = 1\nif x:\n    print(x)\n', langById('python')!);
    render(<Harness initial={doc} onCode={() => undefined} />);
    const items = screen.getAllByRole('treeitem');
    expect(items.map((i) => i.getAttribute('aria-label'))).toEqual(['x = 1', 'if x:', 'print(x)']);
    expect(items[1].getAttribute('data-ub-kind')).toBe('branch');
    expect(items[1].getAttribute('aria-expanded')).toBe('true');
  });

  it('клавиатура: Alt+↓ переносит блок, Tab вкладывает, Delete удаляет', async () => {
    const doc = await fromCode('a = 1\nb = 2\nif a:\n    c = 3\n', langById('python')!);
    const onCode = vi.fn();
    render(<Harness initial={doc} onCode={onCode} />);
    const tree = screen.getByRole('tree');
    fireEvent.keyDown(tree, { key: 'ArrowDown', altKey: true });
    expect(onCode).toHaveBeenLastCalledWith('b = 2\na = 1\nif a:\n    c = 3\n');
    await flush();
    // Выделен перенесённый блок a = 1 (вторая строка); Tab — некуда (у b = 2 нет тела).
    fireEvent.keyDown(tree, { key: 'ArrowDown' });
    fireEvent.keyDown(tree, { key: 'ArrowDown' });
    fireEvent.keyDown(tree, { key: 'ArrowDown' });
    // Выделен c = 3; Shift+Tab выносит его из if.
    fireEvent.keyDown(tree, { key: 'Tab', shiftKey: true });
    expect(onCode).toHaveBeenLastCalledWith('b = 2\na = 1\nif a:\n    pass\nc = 3\n');
    await flush();
    fireEvent.keyDown(tree, { key: 'Delete' });
    expect(onCode).toHaveBeenLastCalledWith('b = 2\na = 1\nif a:\n    pass\n');
  });

  it('Enter — правка текста блока, Enter — сохранить', async () => {
    const doc = await fromCode('function f() {\n  return 1;\n}\n', langById('javascript')!);
    const onCode = vi.fn();
    render(<Harness initial={doc} onCode={onCode} />);
    const tree = screen.getByRole('tree');
    fireEvent.keyDown(tree, { key: 'Enter' });
    const input = screen.getByRole('textbox');
    expect((input as HTMLTextAreaElement).value).toBe('function f() {');
    fireEvent.change(input, { target: { value: 'function g(a) {' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCode).toHaveBeenLastCalledWith('function g(a) {\n  return 1;\n}\n');
  });
});

describe('заготовки палитры', () => {
  for (const spec of LANGUAGES.filter((l) => l.id !== 'tsx')) {
    it(`${spec.id}: каждая заготовка — правильный код`, async () => {
      const list = snippetsFor(spec.id);
      expect(list.length).toBeGreaterThan(8);
      for (const sn of list) {
        const { text, start, end } = expandSnippet(sn, spec.indentUnit);
        expect(text.slice(start, end)).toBe(sn.placeholder);
        // Вставляем внутрь функции, если язык не допускает инструкций на верхнем уровне.
        const wrapped = wrap(spec.id, sn.kind, text);
        const doc = await fromCode(wrapped, spec);
        const errors = [...walk(doc.root)].filter((w) => w.block.error).map((w) => w.block.nodeType);
        expect({ snippet: sn.id, errors }).toEqual({ snippet: sn.id, errors: [] });
      }
    });
  }
});

/** Обёртка заготовки в минимальную программу языка. */
function wrap(lang: string, kind: string, code: string): string {
  const ind = (s: string, u: string) => s.split('\n').map((l) => u + l).join('\n');
  const decl = kind === 'import' || kind === 'type' || kind === 'function';
  switch (lang) {
    case 'cpp':
    case 'c':
      return decl ? `${code}\n` : `int main() {\n${ind(code, '    ')}\n}\n`;
    case 'java':
      if (kind === 'import') return `${code}\nclass A {}\n`;
      return kind === 'type' || kind === 'function' ? `class A {\n${ind(code, '    ')}\n}\n` : `class A {\n    void m() {\n${ind(code, '        ')}\n    }\n}\n`;
    case 'csharp':
      return decl ? (kind === 'function' ? `class A\n{\n${ind(code, '    ')}\n}\n` : `${code}\n`) : `class A\n{\n    void M()\n    {\n${ind(code, '        ')}\n    }\n}\n`;
    case 'go':
      return decl ? `package main\n\n${code}\n` : `package main\n\nfunc main() {\n${ind(code, '\t')}\n}\n`;
    case 'rust':
      return decl ? `${code}\n` : `fn main() {\n${ind(code, '    ')}\n}\n`;
    default:
      return `${code}\n`;
  }
}

describe('подсветка и строки', () => {
  it('ключевые слова, строки, числа, комментарии, вызовы', () => {
    const tk = tokenize('if x > 10: print("a")  # c', 'python');
    const by = (k: string) => tk.filter((t) => t.kind === k).map((t) => t.text);
    expect(by('kw')).toEqual(['if', 'print']);
    expect(by('num')).toEqual(['10']);
    expect(by('str')).toEqual(['"a"']);
    expect(by('com')).toEqual(['# c']);
    expect(tokenize('foo(1)', 'go').find((t) => t.text === 'foo')?.kind).toBe('fn');
  });

  it('ru и en совпадают по ключам', () => {
    const keys = (o: object, p = ''): string[] =>
      Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' && v ? keys(v as object, `${p}${k}.`) : [`${p}${k}`])).sort();
    expect(keys(ubEn)).toEqual(keys(ubRu));
  });

  it('все ключи bcUb из исходников есть в ru', () => {
    const mods = import.meta.glob(['./**/*.ts', './**/*.tsx', '../studios/ublocks/*.tsx', '!./**/*.test.*'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const keys = (o: object, p = ''): string[] =>
      Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' && v ? keys(v as object, `${p}${k}.`) : [`${p}${k}`]));
    const ru = new Set(keys(ubRu).map((k) => k.replace(/_(one|few|many|other)$/, '')));
    const missing: string[] = [];
    for (const [file, src] of Object.entries(mods)) {
      for (const m of src.matchAll(/'bcUb:([A-Za-z0-9_.]+)'/g)) if (!ru.has(m[1])) missing.push(`${file}: ${m[1]}`);
    }
    expect(missing).toEqual([]);
  });
});
