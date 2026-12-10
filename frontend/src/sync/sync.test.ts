/**
 * Модель согласования блоков и кода: BC-TC-010 (ручная правка после генерации), BC-TC-011 (конфликт),
 * BC-TC-012 (карта строк), хеш версии, построчный diff, «Оставить код-блоком».
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { blocksToPython, iterBlocks, type BlockJson, type WorkspaceJson } from '../studios/blocks/python/generator';
import { classify, formatLineRanges, isSuspended, marksAfterGeneration, nextBlockState, planWrite, textEquivalent } from './model';
import { fileVersion } from './hash';
import { changedLines, mergeBoth } from './lineDiff';
import { keepAsCodeBlocks } from './keepCodeBlock';

const FIX = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../backend/tests/fixtures/blocks');
const wsOf = (stem: string) => JSON.parse(readFileSync(path.join(FIX, `${stem}.json`), 'utf8')) as WorkspaceJson;
const pyOf = (stem: string) => readFileSync(path.join(FIX, `${stem}.py`), 'utf8');

/** Версия «14:31»: код, сгенерированный из блоков. «14:52» — ручная правка строк 13–14 (DEMO_DATA, D10). */
const V1431 = pyOf('calc_evaluator');
const V1452 = (() => {
  const lines = V1431.split('\n');
  lines.splice(12, 0, '        if node.op == "/" and right == 0:', '            raise CalcError("деление на ноль")');
  return lines.join('\n');
})();

function editBlocks(ws: WorkspaceJson): WorkspaceJson {
  const copy = JSON.parse(JSON.stringify(ws)) as WorkspaceJson;
  for (const [b] of iterBlocks(copy)) {
    if (b.type === 'text' && (b.fields as Record<string, unknown>).TEXT === 'num') {
      (b.fields as Record<string, unknown>).TEXT = 'number';
      return copy;
    }
  }
  throw new Error('text block not found');
}

async function input(code: string, ws: WorkspaceJson, marksFrom: { code: string; ws: WorkspaceJson }, baseCode?: string) {
  const generated = blocksToPython(ws).code;
  return {
    hasWorkspace: true,
    code,
    codeVersion: await fileVersion(code),
    generated,
    generatedHash: await fileVersion(generated),
    marks: {
      code_version: await fileVersion(marksFrom.code),
      generated_hash: await fileVersion(blocksToPython(marksFrom.ws).code),
      last_source: 'blocks' as const,
    },
    baseCode,
  };
}

describe('хеш версии (формат file_version backend)', () => {
  it('sha256: + 16 hex', async () => {
    // hashlib.sha256(b"").hexdigest()[:16] == "e3b0c44298fc1c14"
    expect(await fileVersion('')).toBe('sha256:e3b0c44298fc1c14');
    expect(await fileVersion('x = 1\n')).toMatch(/^sha256:[0-9a-f]{16}$/);
  });
});

describe('модель согласования', () => {
  const ws = wsOf('calc_evaluator');

  it('сразу после генерации — in_sync, генерация разрешена', async () => {
    const v = classify(await input(V1431, ws, { code: V1431, ws }));
    expect(v.state).toBe('in_sync');
    expect(v.generationSuspended).toBe(false);
    expect(v.manualEditLines).toEqual([]);
  });

  it('BC-TC-010: ручная правка строк 13–14 после генерации → code_edited, генерация приостановлена', async () => {
    const v = classify(await input(V1452, ws, { code: V1431, ws }, V1431));
    expect(v.state).toBe('code_edited');
    expect(v.codeChanged).toBe(true);
    expect(v.blocksChanged).toBe(false);
    expect(v.manualEditLines).toEqual([13, 14]);
    expect(v.generationSuspended).toBe(true);
    expect(v.actions).toEqual(['import_to_blocks', 'keep_code_block', 'revert_code', 'ai_suggest_blocks']);
    // без текста базовой версии — сравнение со сгенерированным кодом, результат тот же
    expect(classify(await input(V1452, ws, { code: V1431, ws })).manualEditLines).toEqual([13, 14]);
    expect(planWrite(v.state, V1452, blocksToPython(ws).code, false)).toEqual({ kind: 'suspended', state: 'code_edited' });
  });

  it('BC-TC-011: правлены и код, и блоки → conflict', async () => {
    const edited = editBlocks(ws);
    const v = classify(await input(V1452, edited, { code: V1431, ws }, V1431));
    expect(v.state).toBe('conflict');
    expect(v.codeChanged && v.blocksChanged).toBe(true);
    expect(v.manualEditLines).toEqual([13, 14]);
    expect(isSuspended(v.state)).toBe(true);
  });

  it('только блоки изменены → blocks_edited, запись в файл разрешена (с предпросмотром)', async () => {
    const edited = editBlocks(ws);
    const v = classify(await input(V1431, edited, { code: V1431, ws }));
    expect(v.state).toBe('blocks_edited');
    expect(v.generationSuspended).toBe(false);
    const gen = blocksToPython(edited).code;
    expect(planWrite(v.state, V1431, gen, false)).toEqual({ kind: 'write', preview: true });
    expect(planWrite(v.state, V1431, gen, true)).toEqual({ kind: 'write', preview: false });
    expect(planWrite('in_sync', gen, gen, false)).toEqual({ kind: 'noop', reason: 'same' });
  });

  it('только оформление (хвостовые пробелы) — in_sync', async () => {
    const v = classify(await input(V1431.replace('return result', 'return result   '), ws, { code: V1431, ws }));
    expect(v.state).toBe('in_sync');
    expect(textEquivalent('a = 1\r\n', 'a = 1\n\n')).toBe(true);
  });

  it('без отметок — по last_source; без workspace — code_edited', async () => {
    const base = await input(V1452, ws, { code: V1431, ws });
    expect(classify({ ...base, marks: { last_source: 'blocks' } }).state).toBe('blocks_edited');
    expect(classify({ ...base, marks: { last_source: 'code' } }).state).toBe('code_edited');
    expect(classify({ ...base, marks: { last_source: null } }).state).toBe('conflict');
    const none = classify({ ...base, hasWorkspace: false });
    expect(none.state).toBe('code_edited');
    expect(none.actions).toEqual(['import_to_blocks']);
    expect(classify({ ...base, hasWorkspace: false, code: '' }).state).toBe('in_sync');
  });

  it('отметки после генерации и тело PUT BlockState', async () => {
    const m = marksAfterGeneration('sha256:aaaa', 'sha256:bbbb');
    expect(m).toEqual({ code_version: 'sha256:aaaa', generated_hash: 'sha256:bbbb', last_source: 'blocks' });
    const prev = { workspace_version: 3, code_version: 'sha256:1', generated_hash: 'sha256:2', last_source: 'code' as const, source_map: [] };
    const body = nextBlockState(prev, { blocks: {} }, {});
    expect(body.workspace_version).toBe(3);
    expect(body.code_version).toBe('sha256:1'); // правка блоков без генерации — старые отметки
    expect(nextBlockState(prev, null, m).last_source).toBe('blocks');
  });

  it('диапазоны строк для баннера', () => {
    expect(formatLineRanges([14, 13, 20])).toBe('13–14, 20');
    expect(formatLineRanges([])).toBe('');
  });
});

describe('построчный diff', () => {
  it('changedLines как sync.changed_lines', () => {
    expect(changedLines('a\nb\nc\n', 'a\nB\nc\nd\n')).toEqual([2, 4]);
    expect(changedLines('a\n', 'a\n')).toEqual([]);
    expect(changedLines(V1431, V1452)).toEqual([13, 14]);
  });

  it('слияние «обе»: общие строки один раз, различия — их, затем мои', () => {
    expect(mergeBoth('a\nX\nc\n', 'a\nY\nc\n')).toBe('a\nX\nY\nc\n');
    expect(mergeBoth('a\n', 'a\n')).toBe('a\n');
  });
});

describe('BC-TC-012: карта строк генератора', () => {
  it.each(['calc_evaluator', 'classes', 'loops', 'exceptions', 'functions'])('%s: каждая инструкция указывает на свой текст', (stem) => {
    const ws = wsOf(stem);
    const r = blocksToPython(ws);
    const lines = r.code.split('\n');
    const smap = new Map(r.source_map.map((e) => [e.block_id, e]));
    let statements = 0;
    for (const [b, , isStmt] of iterBlocks(ws)) {
      const e = smap.get(b.id as string);
      expect(e, String(b.id)).toBeDefined();
      expect(e!.line).toBeGreaterThanOrEqual(1);
      expect(e!.end_line).toBeLessThanOrEqual(lines.length);
      if (isStmt && b.type !== 'bc_comment' && b.type !== 'bc_docstring') {
        statements++;
        expect(lines[e!.line - 1].trim(), String(b.id)).not.toBe('');
      }
    }
    expect(statements).toBeGreaterThan(0);
  });
});

describe('«Оставить код-блоком»', () => {
  it('изменённые инструкции становятся bc_raw_python, код генерируется как в файле', () => {
    // имитация /blocks/from-python: блоки версии 14:31 + карта строк сгенерированного кода;
    // для простоты берём workspace правленого кода, где строка 15 изменена вручную.
    const ws = wsOf('calc_evaluator');
    const gen = blocksToPython(ws);
    const code = gen.code.replace('result = apply_op(node.op, left, right)', 'result = apply_op(node.op, left, right)  # ручная');
    const changed = changedLines(gen.code, code);
    expect(changed).toEqual([15]);
    const kept = keepAsCodeBlocks(ws, gen.source_map, code, changed);
    expect(kept.replaced).toHaveLength(1);
    const raw = iterBlocks(kept.workspace).map(([b]) => b).find((b: BlockJson) => b.type === 'bc_raw_python');
    expect(raw?.fields).toEqual({ CODE: 'result = apply_op(node.op, left, right)  # ручная' });
    expect(blocksToPython(kept.workspace).code).toBe(code);
  });
});
