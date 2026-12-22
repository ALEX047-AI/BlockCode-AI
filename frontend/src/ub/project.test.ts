// @vitest-environment node
/** Проект целиком: указатель определений по языкам, поиск, обновление по версиям. */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { fromCode } from './fromCode';
import { setWasmLocator } from './parser';
import { langForPath } from './languages';
import { findDefinitions, searchProject, symbolsOf, updateIndex, indexStats } from './project';

const NM = resolve(__dirname, '../../node_modules');
beforeAll(() => {
  setWasmLocator((f) => (f === 'tree-sitter.wasm' ? join(NM, 'web-tree-sitter', f) : join(NM, 'tree-sitter-wasms', 'out', f)));
});
const fx = (f: string) => readFileSync(join(__dirname, 'fixtures', f), 'utf8');
const names = async (file: string, src: string) => (await symbolsOf(await fromCode(src, langForPath(file)!), file)).map((s) => `${s.owner ? `${s.owner}.` : ''}${s.name}:${s.kind[0]}`);

describe('указатель определений', () => {
  it('Python: классы, методы, функции', async () => {
    expect(await names('a.py', 'class Shape:\n    def area(self):\n        return 0\n\ndef main():\n    pass\n')).toEqual(['Shape:t', 'Shape.area:f', 'main:f']);
  });

  it('JS/TS: функции, стрелочные функции, классы и методы', async () => {
    const r = await names('a.ts', 'export class Box<T> {\n  get(): T { return this.v; }\n}\nexport const make = (n: number) => new Box();\nfunction helper(x) { return x; }\n');
    expect(r).toEqual(['Box:t', 'Box.get:f', 'make:f', 'helper:f']);
  });

  it('языки первой волны: имена из реальных программ', async () => {
    const go = await names('server.go', fx('server.go'));
    expect(go).toContain('Runner:t');
    expect(go.some((n) => /^[A-Z]\w*:f$/.test(n) || /:f$/.test(n))).toBe(true);
    const cpp = await names('geometry.cpp', fx('geometry.cpp'));
    expect(cpp.filter((n) => n.endsWith(':t')).length).toBeGreaterThan(0);
    const java = await names('Library.java', fx('Library.java'));
    expect(java).toContain('Library:t');
    const cs = await names('Inventory.cs', fx('Inventory.cs'));
    expect(cs.some((n) => n.endsWith(':t'))).toBe(true);
    for (const list of [go, cpp, java, cs]) expect(list.every((n) => !/^(if|for|while|switch|return)[.:]/.test(n))).toBe(true);
  });

  it('проект: обновление по версиям, переход к определению, поиск', async () => {
    const files: Record<string, string> = {
      'geo/shapes.py': 'class Circle:\n    def area(self):\n        return 3.14 * self.r ** 2\n',
      'main.py': 'from geo.shapes import Circle\nprint(Circle().area())\n',
      'README.md': '# не код',
    };
    let reads = 0;
    const read = async (p: string) => {
      reads++;
      return files[p];
    };
    const list = Object.keys(files).map((path) => ({ path, version: 'v1' }));
    const idx = await updateIndex(null, list, read);
    expect(indexStats(idx)).toMatchObject({ files: 2, symbols: 2 });
    expect(findDefinitions(idx, 'Circle').map((s) => `${s.file}:${s.line}`)).toEqual(['geo/shapes.py:1']);
    const res = searchProject(idx, 'circle');
    expect(res.symbols.map((s) => s.name)).toEqual(['Circle']);
    expect(res.hits.map((h) => `${h.file}:${h.line}`)).toEqual(['geo/shapes.py:1', 'main.py:1', 'main.py:2']);
    files['main.py'] += 'def run():\n    pass\n';
    reads = 0;
    const idx2 = await updateIndex(idx, list.map((f) => (f.path === 'main.py' ? { ...f, version: 'v2' } : f)), read);
    expect(reads).toBe(1);
    expect(findDefinitions(idx2, 'run')[0]).toMatchObject({ file: 'main.py', line: 3 });
  });
});
