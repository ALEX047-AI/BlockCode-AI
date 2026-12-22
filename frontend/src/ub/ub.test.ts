// @vitest-environment node
/**
 * Ядро перегонки код ⇄ блоки: код → блоки → код без потерь на реальных файлах репозитория и на
 * примерах всех языков первой волны; правки (перенос, изменение текста) дают корректный код.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { fromCode } from './fromCode';
import { toCode } from './toCode';
import { langById, langForPath, kindOfType, type LangSpec } from './languages';
import { setWasmLocator } from './parser';
import { bodiesOf, headline, walk, type UBlock, type UDocument } from './model';
import { insertBlock, locate, moveBlock, newStatement, removeBlock, setText } from './edit';

const NM = resolve(__dirname, '../../node_modules');
const REPO = resolve(__dirname, '../../..');

beforeAll(() => {
  setWasmLocator((file) =>
    file === 'tree-sitter.wasm' ? join(NM, 'web-tree-sitter', file) : join(NM, 'tree-sitter-wasms', 'out', file),
  );
});

function spec(id: string): LangSpec {
  const s = langById(id);
  if (!s) throw new Error(id);
  return s;
}

/** Вывод без «быстрого пути»: каждый блок собирается из своего исходного текста и разделителей. */
function emitAll(doc: UDocument): string {
  return toCode(doc, { fast: false });
}

/** Пометить все блоки изменёнными: вывод полностью из частей (форматирование языка). */
function allDirty(doc: UDocument): UDocument {
  const mark = (b: UBlock): UBlock => ({
    ...b,
    dirty: true,
    parts: b.parts.map((p) => (typeof p === 'string' ? p : { ...p, blocks: p.blocks.map(mark) })),
  });
  return { ...doc, dirty: true, root: { ...doc.root, blocks: doc.root.blocks.map(mark) } };
}

function files(dir: string, ext: RegExp, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files(p, ext, out);
    else if (ext.test(name)) out.push(p);
  }
  return out;
}

const PY = `import os
from math import sqrt  # корень


def area(r):
    """Площадь круга."""
    if r < 0:
        raise ValueError("r")
    elif r == 0:
        return 0
    else:
        return 3.14 * r ** 2


class Shape:
    def __init__(self, name):
        self.name = name

    @property
    def title(self):
        # заголовок
        return self.name.upper()


for i in range(3):
    print(area(i))
while False:
    pass
try:
    x = 1
except Exception as e:
    print(e)
finally:
    pass
`;

const JS = `import fs from 'node:fs';

// Сумма
function sum(a, b) {
  return a + b;
}

class Counter {
  constructor() {
    this.n = 0;
  }
  inc() {
    this.n += 1; // шаг
  }
}

const items = [1, 2, 3].map((x) => {
  return x * 2;
});

switch (items.length) {
  case 0:
    console.log('пусто');
    break;
  default:
    console.log('есть');
}

if (sum(1, 2) > 2) {
  console.log('да');
} else {
  console.log('нет');
}
`;

const SAMPLES: Record<string, string> = {
  python: PY,
  javascript: JS,
  typescript: `interface P {\n  x: number;\n}\n\nexport function f(p: P): number {\n  for (let i = 0; i < 3; i++) {\n    p.x += i;\n  }\n  return p.x;\n}\n`,
  cpp: `#include <vector>\n\nnamespace geo {\n    struct Point {\n        double x;\n        double y;\n    };\n\n    int main() {\n        std::vector<int> v{1, 2};\n        for (int i : v) {\n            if (i > 1) {\n                return i;\n            }\n        }\n        return 0;\n    }\n}\n`,
  java: `package demo;\n\nimport java.util.List;\n\npublic class App {\n    private int n = 0;\n\n    public App() {\n        n = 1;\n    }\n\n    public static void main(String[] args) {\n        switch (args.length) {\n            case 0:\n                System.out.println("0");\n                break;\n            default:\n                System.out.println("n");\n        }\n    }\n}\n`,
  csharp: `using System;\n\nnamespace Demo\n{\n    class Program\n    {\n        static void Main()\n        {\n            foreach (var a in new[] { 1, 2 })\n            {\n                Console.WriteLine(a);\n            }\n        }\n    }\n}\n`,
  go: `package main\n\nimport "fmt"\n\nfunc main() {\n\tfor i := 0; i < 3; i++ {\n\t\tif i%2 == 0 {\n\t\t\tfmt.Println(i)\n\t\t}\n\t}\n\tswitch x := 1; x {\n\tcase 1:\n\t\tfmt.Println("one")\n\tdefault:\n\t}\n}\n`,
  rust: `use std::io;\n\nfn main() {\n    let x = 5;\n    if x > 3 {\n        println!("big");\n    }\n    loop {\n        break;\n    }\n}\n`,
};

describe('универсальные блоки: языки', () => {
  it('язык по расширению файла', () => {
    expect(langForPath('src/app.py')?.id).toBe('python');
    expect(langForPath('A.JAVA')?.id).toBe('java');
    expect(langForPath('main.go')?.id).toBe('go');
    expect(langForPath('x.tsx')?.id).toBe('tsx');
    expect(langForPath('README')).toBeNull();
  });

  it('вид блока по типу узла', () => {
    expect(kindOfType('function_definition')).toBe('function');
    expect(kindOfType('class_declaration')).toBe('type');
    expect(kindOfType('if_statement')).toBe('branch');
    expect(kindOfType('for_in_statement')).toBe('loop');
    expect(kindOfType('return_statement')).toBe('jump');
    expect(kindOfType('import_from_statement')).toBe('import');
    expect(kindOfType('lexical_declaration')).toBe('assign');
    expect(kindOfType('comment')).toBe('comment');
  });
});

describe('код → блоки → код', () => {
  for (const [id, src] of Object.entries(SAMPLES)) {
    it(`${id}: без потерь (дословно и по разделителям)`, async () => {
      const doc = await fromCode(src, spec(id));
      expect(toCode(doc)).toBe(src);
      expect(emitAll(doc)).toBe(src);
      expect([...walk(doc.root)].some((w) => w.block.error)).toBe(false);
    });

    it(`${id}: вывод из частей сохраняет оформленный код`, async () => {
      const doc = await fromCode(src, spec(id));
      expect(toCode(allDirty(doc))).toBe(src);
    });
  }

  it('python: структура блоков', async () => {
    const doc = await fromCode(PY, spec('python'));
    const top = doc.root.blocks.map((b) => [b.kind, headline(b)]);
    expect(top[0]).toEqual(['import', 'import os']);
    expect(top[1]).toEqual(['import', 'from math import sqrt  # корень']);
    expect(top).toContainEqual(['function', 'def area(r):']);
    expect(top).toContainEqual(['type', 'class Shape:']);
    expect(top).toContainEqual(['loop', 'for i in range(3):']);
    const area = doc.root.blocks.find((b) => headline(b) === 'def area(r):')!;
    const ifBlock = bodiesOf(area)[0].blocks[1];
    expect(ifBlock.kind).toBe('branch');
    expect(ifBlock.parts.filter((p) => typeof p === 'string')).toEqual(['if r < 0:', 'elif r == 0:', 'else:', '']);
    expect(bodiesOf(ifBlock)).toHaveLength(3);
    const shape = doc.root.blocks.find((b) => headline(b) === 'class Shape:')!;
    const title = bodiesOf(shape)[0].blocks[1];
    expect(title.kind).toBe('function');
    expect(headline(title)).toBe('@property');
  });

  it('javascript: тело стрелочной функции внутри вызова — вложенные блоки', async () => {
    const doc = await fromCode(JS, spec('javascript'));
    const items = doc.root.blocks.find((b) => headline(b).startsWith('const items'))!;
    expect(items.kind).toBe('assign');
    expect(bodiesOf(items)).toHaveLength(1);
    expect(bodiesOf(items)[0].blocks[0].parts[0]).toBe('return x * 2;');
    const sw = doc.root.blocks.find((b) => headline(b).startsWith('switch'))!;
    const cases = bodiesOf(sw)[0].blocks;
    expect(cases.map((c) => headline(c))).toEqual(['case 0:', 'default:']);
    expect(bodiesOf(cases[0])[0].blocks).toHaveLength(2);
  });

  it('CRLF сохраняется', async () => {
    const src = 'x = 1\r\nif x:\r\n    y = 2\r\n';
    const doc = await fromCode(src, spec('python'));
    expect(doc.eol).toBe('\r\n');
    expect(toCode(doc)).toBe(src);
    expect(emitAll(doc)).toBe(src);
  });

  it('файл без перевода строки в конце и с пустыми строками в начале', async () => {
    const src = '\n\nx = 1\nprint(x)';
    const doc = await fromCode(src, spec('python'));
    expect(emitAll(doc)).toBe(src);
  });

  it('ошибка разбора не теряет текст', async () => {
    const src = 'def f(:\n    return 1\nx = 2\n';
    const doc = await fromCode(src, spec('python'));
    expect(emitAll(doc)).toBe(src);
    expect([...walk(doc.root)].some((w) => w.block.error)).toBe(true);
  });
});

describe('правки блоков', () => {
  it('перенос блока в другое тело пересчитывает отступ, остальное дословно', async () => {
    const src = 'def f():\n    a = 1  # один\n    if a:\n        b = 2\n\n\nc = 3\n';
    const doc = await fromCode(src, spec('python'));
    const f = doc.root.blocks[0];
    const ifBody = bodiesOf(bodiesOf(f)[0].blocks[1])[0];
    const c = doc.root.blocks[1];
    const moved = moveBlock(doc, c.id, ifBody.id, 1);
    expect(toCode(moved)).toBe('def f():\n    a = 1  # один\n    if a:\n        b = 2\n        c = 3\n');
  });

  it('перенос составного блока на уровень выше', async () => {
    const src = 'def f():\n    for i in x:\n        print(i)\n    return 1\n';
    const doc = await fromCode(src, spec('python'));
    const loop = bodiesOf(doc.root.blocks[0])[0].blocks[0];
    const moved = moveBlock(doc, loop.id, doc.root.id, 1);
    expect(toCode(moved)).toBe('def f():\n    return 1\nfor i in x:\n    print(i)\n');
  });

  it('изменение текста и вставка в JavaScript', async () => {
    const src = 'function f(a) {\n  return a;\n}\n';
    const doc = await fromCode(src, spec('javascript'));
    const ret = bodiesOf(doc.root.blocks[0])[0].blocks[0];
    let next = setText(doc, ret.id, 0, 'return a * 2;');
    const at = locate(next, ret.id)!;
    next = insertBlock(next, at.bodyId, 0, newStatement("console.log('f');", 'call'));
    expect(toCode(next)).toBe("function f(a) {\n  console.log('f');\n  return a * 2;\n}\n");
  });

  it('удаление последней инструкции из тела Python даёт pass', async () => {
    const src = 'if x:\n    y()\nz()\n';
    const doc = await fromCode(src, spec('python'));
    const y = bodiesOf(doc.root.blocks[0])[0].blocks[0];
    expect(toCode(removeBlock(doc, y.id).doc)).toBe('if x:\n    pass\nz()\n');
  });

  it('Go: switch — ветки case с вложенными блоками', async () => {
    const doc = await fromCode(SAMPLES.go, spec('go'));
    const main = doc.root.blocks.find((b) => headline(b).startsWith('func main'))!;
    const sw = bodiesOf(main)[0].blocks[1];
    expect(sw.kind).toBe('branch');
    expect(bodiesOf(sw)[0].blocks.map((c) => headline(c))).toEqual(['case 1:', 'default:']);
  });

  it('Go: отступ табуляцией у новых блоков', async () => {
    const src = SAMPLES.go;
    const doc = await fromCode(src, spec('go'));
    expect(doc.indentUnit).toBe('\t');
    const main = doc.root.blocks.find((b) => headline(b).startsWith('func main'))!;
    const body = bodiesOf(main)[0];
    const next = insertBlock(doc, body.id, 1, newStatement('fmt.Println("end")', 'call'));
    expect(toCode(next)).toContain('\t\t}\n\t}\n\tfmt.Println("end")\n\tswitch');
  });
});

describe('файлы репозитория: код → блоки → код без потерь', () => {
  const sets: [string, string[]][] = [
    ['python', files(join(REPO, 'backend/blockcode'), /\.py$/)],
    ['javascript', files(join(REPO, 'frontend/e2e'), /\.mjs$/)],
    ['typescript', files(join(REPO, 'frontend/src/ub'), /\.ts$/).concat(files(join(REPO, 'frontend/src/api'), /\.ts$/))],
  ];
  for (const [lang, list] of sets) {
    it(`${lang}: ${list.length} файлов`, async () => {
      expect(list.length).toBeGreaterThan(0);
      const failed: string[] = [];
      for (const path of list) {
        const src = readFileSync(path, 'utf8');
        const doc = await fromCode(src, spec(lang));
        if (toCode(doc) !== src || emitAll(doc) !== src) failed.push(path);
      }
      expect(failed).toEqual([]);
    }, 120_000);
  }
});

describe('языки первой волны: реальные программы', () => {
  const cases: [string, string][] = [
    ['typescript', 'shapes.ts.txt'],
    ['cpp', 'geometry.cpp'],
    ['java', 'Library.java'],
    ['csharp', 'Inventory.cs'],
    ['go', 'server.go'],
  ];
  for (const [lang, file] of cases) {
    it(`${lang}: ${file} — без потерь, без ошибок разбора, вывод из частей совпадает`, async () => {
      const src = readFileSync(join(__dirname, 'fixtures', file), 'utf8');
      const doc = await fromCode(src, spec(lang));
      expect(toCode(doc)).toBe(src);
      expect(emitAll(doc)).toBe(src);
      const errors = [...walk(doc.root)].filter((w) => w.block.error).map((w) => headline(w.block));
      expect(errors).toEqual([]);
      expect(toCode(allDirty(doc))).toBe(src);
      // Тела интерфейсов разобраны на блоки (в Go — без узла-тела, между { и }).
      if (lang === 'go') {
        const runner = doc.root.blocks.find((b) => headline(b).startsWith('type Runner interface'))!;
        expect(bodiesOf(runner)[0].blocks.map((b) => headline(b))).toEqual(['Run(t Task) error']);
      }
      // Есть вложенные блоки: функции/классы разобраны на инструкции.
      expect([...walk(doc.root)].some((w) => w.depth >= 2)).toBe(true);
    });
  }
});

describe('тела в одну строку', () => {
  it('Python: в однострочное тело добавлен блок — тело раскрывается по строкам', async () => {
    const doc = await fromCode('if x: y()\nz()\n', spec('python'));
    const body = bodiesOf(doc.root.blocks[0])[0];
    expect(body.inline).toBe(true);
    const z = doc.root.blocks[1];
    expect(toCode(moveBlock(doc, z.id, body.id, 1))).toBe('if x: y()\nz()\n'.replace('if x: y()\nz()', 'if x:\n    y()\n    z()'));
  });

  it('C-подобные: пустое `{}` остаётся `{}`, вставка раскрывает тело', async () => {
    const doc = await fromCode('class A {\n  m() {}\n}\n', spec('javascript'));
    const m = bodiesOf(doc.root.blocks[0])[0].blocks[0];
    expect(toCode(setText(doc, m.id, 0, 'run() {'))).toBe('class A {\n  run() {}\n}\n');
    const body = bodiesOf(m)[0];
    expect(toCode(insertBlock(doc, body.id, 0, newStatement('go();')))).toBe('class A {\n  m() {\n    go();\n  }\n}\n');
  });
});
