// @vitest-environment node
/** Свои блоки: шаблоны, распознавание без изменения кода, правка полей, пакеты. */
import { join, resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { fromCode } from './fromCode';
import { toCode } from './toCode';
import { setWasmLocator } from './parser';
import { langById } from './languages';
import { applyCustomBlocks, compileDefs, fillTemplate, makePack, parsePack, placeholders, suggestTemplate, type CustomBlockDef } from './custom';
import { bodiesOf, walk } from './model';
import { moveBlock, setText } from './edit';

const NM = resolve(__dirname, '../../node_modules');
beforeAll(() => {
  setWasmLocator((f) => (f === 'tree-sitter.wasm' ? join(NM, 'web-tree-sitter', f) : join(NM, 'tree-sitter-wasms', 'out', f)));
});

const LOG: CustomBlockDef = { id: 'log', name: 'Записать в журнал', lang: 'python', template: 'print("[{{уровень}}]", {{сообщение}})' };
const RETRY: CustomBlockDef = {
  id: 'retry', name: 'Повторять до успеха', lang: 'python',
  template: 'for attempt in range({{попытки}}):\n    if {{условие}}:\n        break',
};

async function load(code: string, defs: CustomBlockDef[], lang = 'python') {
  const spec = langById(lang)!;
  const doc = await fromCode(code, spec);
  return applyCustomBlocks(doc, await compileDefs(defs, lang));
}

describe('свои блоки', () => {
  it('места подстановки и заполнение', () => {
    expect(placeholders(RETRY.template)).toEqual(['попытки', 'условие']);
    expect(fillTemplate(LOG.template, { уровень: 'INFO', сообщение: 'x' })).toBe('print("[INFO]", x)');
  });

  it('распознаются в любом месте файла, код не меняется', async () => {
    const code = 'x = 1\nprint("[INFO]", x + 1)\ndef f():\n    print("[WARN]",   "медленно")\n    return 2\n';
    const doc = await load(code, [LOG]);
    const customs = [...walk(doc.root)].filter((w) => w.block.kind === 'custom').map((w) => w.block.custom!.values);
    expect(customs).toEqual([{ уровень: 'INFO', сообщение: 'x + 1' }, { уровень: 'WARN', сообщение: '"медленно"' }]);
    expect(toCode(doc)).toBe(code);
    expect(toCode(doc, { fast: false })).toBe(code);
  });

  it('шаблон из нескольких инструкций занимает их подряд', async () => {
    const code = 'for attempt in range(3):\n    if ok():\n        break\nprint("end")\n';
    const doc = await load(code, [RETRY, LOG]);
    expect(doc.root.blocks.map((b) => b.kind)).toEqual(['custom', 'call']);
    expect(doc.root.blocks[0].custom?.values).toEqual({ попытки: '3', условие: 'ok()' });
    expect(toCode(doc, { fast: false })).toBe(code);
  });

  it('правка поля пересобирает код, перенос сохраняет текст', async () => {
    const code = 'def f():\n    pass\nprint("[INFO]", 1)\n';
    const doc = await load(code, [LOG]);
    const custom = doc.root.blocks[1];
    const edited = setText(doc, custom.id, 0, fillTemplate(LOG.template, { ...custom.custom!.values, сообщение: '42' }));
    expect(toCode(edited)).toBe('def f():\n    pass\nprint("[INFO]", 42)\n');
    const body = bodiesOf(doc.root.blocks[0])[0];
    expect(toCode(moveBlock(doc, custom.id, body.id, 1))).toBe('def f():\n    pass\n    print("[INFO]", 1)\n');
  });

  it('многострочный свой блок внутри функции: правка поля сохраняет отступы', async () => {
    const code = 'def f():\n    for attempt in range(3):\n        if ok():\n            break\n    return 1\n';
    const doc = await load(code, [RETRY]);
    expect(toCode(doc, { fast: false })).toBe(code);
    const inner = bodiesOf(doc.root.blocks[0])[0].blocks[0];
    expect(inner.kind).toBe('custom');
    const edited = setText(doc, inner.id, 0, fillTemplate(RETRY.template, { ...inner.custom!.values, попытки: '5' }));
    expect(toCode(edited)).toBe(code.replace('range(3)', 'range(5)'));
  });

  it('JavaScript: шаблон с фигурными скобками', async () => {
    const def: CustomBlockDef = { id: 'g', name: 'Охрана', lang: 'javascript', template: 'if (!{{x}}) {\n  return null;\n}' };
    const code = 'function a(u) {\n  if (!u) {\n    return null;\n  }\n  return u.name;\n}\n';
    const doc = await load(code, [def], 'javascript');
    const found = [...walk(doc.root)].filter((w) => w.block.kind === 'custom');
    expect(found.map((w) => w.block.custom!.values)).toEqual([{ x: 'u' }]);
    expect(toCode(doc, { fast: false })).toBe(code);
  });

  it('чужой язык и несовпадение не распознаются', async () => {
    const doc = await load('console.log("[INFO]", 1);\n', [LOG], 'javascript');
    expect(doc.root.blocks[0].kind).toBe('call');
    const doc2 = await load('print("INFO", 1)\n', [LOG]);
    expect(doc2.root.blocks[0].kind).toBe('call');
  });

  it('шаблон предлагается из кода: строки и числа — места подстановки', () => {
    expect(suggestTemplate('send("a@b.ru", 3)', 'python')).toBe('send({{текст1}}, {{число1}})');
  });

  it('пакет: экспорт и импорт, плохой файл — ошибка', () => {
    const pack = parsePack(JSON.stringify(makePack('Мои', [LOG, RETRY])));
    expect(pack.blocks.map((b) => b.id)).toEqual(['log', 'retry']);
    expect(() => parsePack('{"format":"x"}')).toThrow();
    expect(() => parsePack('не json')).toThrow();
  });
});
