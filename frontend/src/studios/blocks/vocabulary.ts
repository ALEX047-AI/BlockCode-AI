/**
 * Словарь блоков (снимок backend/blockcode/blocks/vocabulary.json, версия bc-blocks/1). Совпадение со
 * словарём backend проверяет vitest (`blockly.test.ts`), поэтому снимок не расходится молча.
 */
import raw from './vocabulary.json';

export interface VocabField {
  name: string;
  kind: string;
  options?: [string, string][];
}

export interface VocabInput {
  name: string;
  kind: 'value' | 'statement';
  optional: boolean;
}

export interface BlockSpec {
  type: string;
  category: string;
  standard: boolean;
  shape: 'value' | 'statement' | 'top';
  title: string;
  fields: VocabField[];
  inputs: VocabInput[];
  extra_state: Record<string, string> | null;
  python: string;
  executable: boolean;
  executable_reason: string;
  from_python: boolean;
  python_ast: string[];
  read_only: boolean;
}

export interface Vocabulary {
  version: string;
  categories: string[];
  blocks: BlockSpec[];
}

export const VOCABULARY = raw as unknown as Vocabulary;

const byType = new Map(VOCABULARY.blocks.map((b) => [b.type, b]));

export function specOf(type: string): BlockSpec | undefined {
  return byType.get(type);
}

/** Имя стиля Blockly для категории словаря. */
export function styleOf(category: string): string {
  return `bc_${category.toLowerCase().replace(/[^a-z]+/g, '_')}`;
}

/** Цветовой токен дизайн-системы категории (--b-*). AI и API — не AI-происхождение, поэтому не --ai. */
export const CATEGORY_TOKEN: Record<string, string> = {
  Variables: 'b-var',
  Logic: 'b-logic',
  Mathematics: 'b-math',
  Text: 'b-io',
  Lists: 'b-var',
  Collections: 'b-var',
  Loops: 'b-loop',
  Conditions: 'b-logic',
  Functions: 'b-fn',
  'Input/Output': 'b-io',
  Exceptions: 'b-exc',
  Classes: 'b-cls',
  Modules: 'b-cls',
  AI: 'b-fn',
  API: 'b-io',
};
