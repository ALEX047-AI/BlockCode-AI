/**
 * Клиентская модель согласования блоков и кода (docs/OPE/BLOCK_CODE_SYNC.md §4).
 *
 * Отметки BlockState: `last_source`, `workspace_version`, `code_version` (версия файла в момент согласования),
 * `generated_hash` (версия текста, который генератор даёт для сохранённого workspace).
 *
 * Авторитетное состояние даёт backend (`POST …/blocks/check`, сравнение AST). Клиент повторяет таблицу
 * решений без AST (эквивалентность — по нормализованному тексту), чтобы мгновенно решать, можно ли писать
 * сгенерированный код в файл, не дожидаясь сети.
 *
 * Отличие от `details.generation_suspended` backend (≠ in_sync): состояние `blocks_edited` — обычная
 * ситуация «блоки изменены, код ещё не перегенерирован», генерация в ней разрешена. Приостановка —
 * только когда файл правили вручную после последней генерации (`code_edited`, `unsupported`, `conflict`).
 */
import type { BlockState } from '../api/types';
import type { CheckResult, DivergenceAction, SyncState } from './api';
import { changedLines } from './lineDiff';

export interface SyncMarks {
  code_version?: string | null;
  generated_hash?: string | null;
  last_source: 'blocks' | 'code' | null;
}

export interface LocalInput {
  /** Есть ли сохранённое рабочее пространство. */
  hasWorkspace: boolean;
  /** Текущий текст файла и его версия. */
  code: string;
  codeVersion: string;
  /** Код, сгенерированный из текущего workspace, и его хеш. */
  generated: string;
  generatedHash: string;
  marks: SyncMarks;
  /** Текст файла версии code_version (из истории), если известен — для ✎-строк. */
  baseCode?: string | null;
}

export interface LocalVerdict {
  state: SyncState;
  codeChanged: boolean | null;
  blocksChanged: boolean | null;
  equivalent: boolean;
  manualEditLines: number[];
  generationSuspended: boolean;
  actions: DivergenceAction[];
}

export const DIVERGENCE_ACTIONS: DivergenceAction[] = ['import_to_blocks', 'keep_code_block', 'revert_code', 'ai_suggest_blocks'];

/** Нормализация для сравнения без AST: переводы строк, хвостовые пробелы, пустые строки в конце. */
export function normalizeCode(code: string): string {
  return code
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n+$/, '');
}

export function textEquivalent(a: string, b: string): boolean {
  return normalizeCode(a) === normalizeCode(b);
}

/** Генерация из блоков приостановлена, пока файл правлен вручную и расхождение не разрешено. */
export function isSuspended(state: SyncState | null | undefined): boolean {
  return state === 'code_edited' || state === 'unsupported' || state === 'conflict';
}

/** Таблица решений detect_divergence (без AST и без поиска неподдерживаемых конструкций). */
export function classify(input: LocalInput): LocalVerdict {
  const { marks } = input;
  if (!input.hasWorkspace) {
    const has = input.code.trim() !== '';
    const lines = has ? input.code.replace(/\n$/, '').split('\n').map((_, i) => i + 1) : [];
    return {
      state: has ? 'code_edited' : 'in_sync', codeChanged: null, blocksChanged: null, equivalent: !has,
      manualEditLines: lines, generationSuspended: has, actions: has ? ['import_to_blocks'] : [],
    };
  }
  const codeChanged = marks.code_version == null ? null : input.codeVersion !== marks.code_version;
  const blocksChanged = marks.generated_hash == null ? null : input.generatedHash !== marks.generated_hash;
  const equivalent = input.codeVersion === input.generatedHash || textEquivalent(input.code, input.generated);
  let state: SyncState;
  if (equivalent) state = 'in_sync';
  else if (codeChanged === null || blocksChanged === null) {
    state = marks.last_source === 'blocks' ? 'blocks_edited' : marks.last_source === 'code' ? 'code_edited' : 'conflict';
  } else if (codeChanged && blocksChanged) state = 'conflict';
  else if (blocksChanged) state = 'blocks_edited';
  else state = 'code_edited';
  const manualEditLines = state === 'code_edited' || state === 'conflict'
    ? changedLines(input.baseCode ?? input.generated, input.code)
    : [];
  return {
    state, codeChanged, blocksChanged, equivalent, manualEditLines,
    generationSuspended: isSuspended(state),
    actions: state === 'in_sync' ? [] : DIVERGENCE_ACTIONS,
  };
}

/** Отметки после записи сгенерированного кода в файл (frontend пишет их в BlockState). */
export function marksAfterGeneration(writtenVersion: string, generatedHash: string): SyncMarks & { code_version: string; generated_hash: string } {
  return { code_version: writtenVersion, generated_hash: generatedHash, last_source: 'blocks' };
}

export type WritePlan =
  | { kind: 'noop'; reason: 'same' }
  | { kind: 'suspended'; state: SyncState }
  | { kind: 'write'; preview: boolean };

/**
 * Решение перед записью сгенерированного кода в файл.
 * - расхождение из-за ручной правки → запись приостановлена (DivergenceBanner);
 * - текст уже совпадает → только обновить отметки;
 * - иначе запись: с предпросмотром замены (ручной режим) или сразу (авто-синхронизация в согласованном состоянии).
 */
export function planWrite(state: SyncState, code: string, generated: string, auto: boolean): WritePlan {
  if (isSuspended(state)) return { kind: 'suspended', state };
  if (code === generated) return { kind: 'noop', reason: 'same' };
  return { kind: 'write', preview: !auto };
}

/** Тело PUT BlockState: новое рабочее пространство со старыми или новыми отметками. */
export function nextBlockState(
  prev: Pick<BlockState, 'workspace_version' | 'code_version' | 'generated_hash' | 'last_source' | 'source_map'>,
  workspace: BlockState['workspace'],
  patch: Partial<Omit<BlockState, 'path' | 'workspace'>> = {},
): Omit<BlockState, 'path'> {
  return {
    workspace,
    workspace_version: prev.workspace_version,
    code_version: prev.code_version,
    generated_hash: prev.generated_hash,
    source_map: prev.source_map ?? [],
    last_source: prev.last_source ?? null,
    ...patch,
  };
}

/** Сводка для баннера: какие строки правлены вручную, как «13–14, 20». */
export function formatLineRanges(lines: number[]): string {
  const sorted = [...new Set(lines)].sort((a, b) => a - b);
  const parts: string[] = [];
  let start: number | null = null;
  let prev = 0;
  for (const ln of sorted) {
    if (start === null) start = ln;
    else if (ln !== prev + 1) {
      parts.push(start === prev ? `${start}` : `${start}–${prev}`);
      start = ln;
    }
    prev = ln;
  }
  if (start !== null) parts.push(start === prev ? `${start}` : `${start}–${prev}`);
  return parts.join(', ');
}

/** Состояние из ответа backend, приведённое к клиентскому смыслу приостановки. */
export function fromCheck(r: CheckResult): LocalVerdict {
  return {
    state: r.state,
    codeChanged: r.details.code_changed ?? null,
    blocksChanged: r.details.blocks_changed ?? null,
    equivalent: r.details.ast_equivalent ?? r.state === 'in_sync',
    manualEditLines: r.manual_edit_lines,
    generationSuspended: isSuspended(r.state),
    actions: r.details.actions,
  };
}
