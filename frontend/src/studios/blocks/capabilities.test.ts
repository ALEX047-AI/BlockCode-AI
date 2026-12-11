/**
 * Аудит Block Studio (OPE-005): каждый из 60 типов блоков в Blockly 13 headless.
 * Фикстура — backend/tests/fixtures/block_capabilities.json (генерирует scripts/blocks_capabilities.py):
 * рабочие пространства и эталонный код backend для плоского и вложенного примера каждого типа.
 *
 * Проверки: определение в Blockly; сохранение/восстановление (load → save без изменений, повторный цикл
 * стабилен); генератор frontend даёт тот же код и ту же карту строк, что backend (редакторы не расходятся).
 * С переменной окружения BC_CAPS_REPORT=<файл> результаты пишутся в JSON для таблицы BLOCKLY_CAPABILITIES.md.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import * as Blockly from 'blockly/core';
import { createHeadlessWorkspace } from './blockly/setup';
import { blocksToPython, type GenSourceMapEntry, type WorkspaceJson } from './python/generator';
import { VOCABULARY } from './vocabulary';

interface Variant {
  workspace: WorkspaceJson;
  code: string;
  source_map: GenSourceMapEntry[];
}
interface Entry {
  type: string;
  flat: Variant;
  nested: Variant;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const ENTRIES = JSON.parse(readFileSync(path.join(ROOT, 'backend/tests/fixtures/block_capabilities.json'), 'utf8')) as Entry[];
const results: Record<string, Record<string, boolean>> = {};

function roundTrip(json: WorkspaceJson): WorkspaceJson {
  const ws = createHeadlessWorkspace();
  Blockly.serialization.workspaces.load(json as object, ws);
  const saved = Blockly.serialization.workspaces.save(ws) as WorkspaceJson;
  ws.dispose();
  return JSON.parse(JSON.stringify(saved)) as WorkspaceJson;
}

/** Blockly не сохраняет пустой список переменных; backend пишет `variables: []` — это одно и то же состояние. */
function norm(json: WorkspaceJson): WorkspaceJson {
  const copy = JSON.parse(JSON.stringify(json)) as WorkspaceJson & { variables?: unknown[] };
  if (Array.isArray(copy.variables) && copy.variables.length === 0) delete copy.variables;
  return copy;
}

function record(type: string, check: string, ok: boolean): void {
  (results[type] ??= {})[check] = ok;
}

afterAll(() => {
  const out = process.env.BC_CAPS_REPORT;
  if (out) writeFileSync(out, JSON.stringify(results, null, 1));
});

describe('аудит 60 типов блоков (frontend)', () => {
  it('фикстура покрывает весь словарь', () => {
    expect(ENTRIES.map((e) => e.type).sort()).toEqual(VOCABULARY.blocks.map((b) => b.type).sort());
    expect(ENTRIES).toHaveLength(60);
  });

  it.each(ENTRIES.map((e) => [e.type, e] as const))('%s', (type, entry) => {
    createHeadlessWorkspace().dispose();
    const defined = !!Blockly.Blocks[type];
    record(type, 'blockly_definition', defined);
    expect(defined).toBe(true);
    for (const [name, v] of [['flat', entry.flat], ['nested', entry.nested]] as const) {
      const saved = roundTrip(v.workspace);
      const restored = isDeepStrictEqual(saved, norm(v.workspace)) && isDeepStrictEqual(roundTrip(saved), saved);
      record(type, `save_restore_${name}`, restored);
      expect(saved).toEqual(norm(v.workspace));
      const gen = blocksToPython(saved);
      const same = gen.code === v.code && gen.warnings.length === 0;
      record(type, `generator_${name}`, same);
      expect(gen.code).toBe(v.code);
      expect(gen.warnings).toEqual([]);
      const smap = isDeepStrictEqual(gen.source_map, v.source_map);
      record(type, `source_map_${name}`, smap);
      expect(gen.source_map).toEqual(v.source_map);
    }
  });
});
