// @vitest-environment node
/** Набор «ИИ и агенты»: шаблоны разбираются, узнаются в обычном коде без изменения текста, схема агента. */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { fromCode } from '../fromCode';
import { toCode } from '../toCode';
import { setWasmLocator } from '../parser';
import { langById } from '../languages';
import { applyCustomBlocks, compileDefs, insertCode } from '../custom';
import { walk } from '../model';
import { AI_PACK } from './ai';
import { agentSchemeFromDoc, hasAgentScheme, literal } from './agentScheme';

const NM = resolve(__dirname, '../../../node_modules');
beforeAll(() => {
  setWasmLocator((f) => (f === 'tree-sitter.wasm' ? join(NM, 'web-tree-sitter', f) : join(NM, 'tree-sitter-wasms', 'out', f)));
});
const PY = langById('python')!;
const load = async (code: string) => applyCustomBlocks(await fromCode(code, PY), await compileDefs(AI_PACK, 'python'));
const customIds = (doc: Awaited<ReturnType<typeof load>>) => [...walk(doc.root)].filter((w) => w.block.custom).map((w) => w.block.custom!.defId);

describe('набор «ИИ и агенты»', () => {
  it('каждый шаблон разбирается как Python, вставленный код узнаётся своим блоком', async () => {
    const compiled = await compileDefs(AI_PACK, 'python');
    expect(compiled.length).toBe(AI_PACK.length);
    for (const def of AI_PACK) {
      const code = `${insertCode(def)}\n`;
      const doc = await load(code);
      expect(doc.root.blocks.map((b) => b.custom?.defId), def.id).toEqual([def.id]);
      expect(toCode(doc, { fast: false })).toBe(code);
    }
  });

  it('обычный скрипт обучения: блоки узнаются, код не меняется', async () => {
    const code = readFileSync(join(__dirname, '../fixtures/train_iris.py'), 'utf8');
    const doc = await load(code);
    expect(toCode(doc, { fast: false })).toBe(code);
    expect(customIds(doc)).toEqual([
      'ai.sk.import', 'ai.data.csv', 'ai.data.xy', 'ai.data.split', 'ai.model.forest', 'ai.train.fit', 'ai.eval.predict', 'ai.eval.accuracy',
      'ai.torch.import', 'ai.torch.mlp', 'ai.torch.optim', 'ai.torch.loss', 'ai.torch.loop', 'ai.torch.save',
    ]);
    const mlp = [...walk(doc.root)].find((w) => w.block.custom?.defId === 'ai.torch.mlp')!.block.custom!.values;
    expect(mlp).toEqual({ сеть: 'net', входов: '4', нейронов: '16', выходов: '3' });
  });

  it('схема агента из блоков: цепочка узлов Agent Studio и разрешения', async () => {
    const code = [
      'agent = Agent("Справка по проекту")',
      'agent.input("question")',
      'agent.prompt("Ответь кратко: {{input}}")',
      'agent.llm(system="Ты вежливый помощник")',
      'agent.tool("text_stats")',
      'agent.approve("Отправить ответ?")',
      'agent.output("answer")',
      '',
    ].join('\n');
    const doc = await load(code);
    expect(hasAgentScheme(doc)).toBe(true);
    const wf = agentSchemeFromDoc(doc, 'agent.py');
    expect(wf.name).toBe('Справка по проекту');
    expect(wf.nodes.map((n) => n.type)).toEqual(['Trigger', 'Input', 'Prompt', 'LLM', 'Tool', 'Human Approval', 'Output']);
    expect(wf.nodes[2].config).toEqual({ template: 'Ответь кратко: {{input}}' });
    expect(wf.edges.length).toBe(6);
    expect(wf.edges[5]).toMatchObject({ source: 'n6', source_port: 'approved', target: 'n7' });
    expect(wf.permissions).toMatchObject({ tools: ['text_stats'], allow_llm: true });
  });

  it('без блока «Агент» схемы нет; литералы Python', async () => {
    expect(hasAgentScheme(await load('x = 1\n'))).toBe(false);
    expect(literal('"a\\"b"')).toBe('a"b');
    expect(literal("'x'")).toBe('x');
    expect(literal('name')).toBe('name');
  });
});
