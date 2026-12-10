/**
 * Клиентский генератор Python vs эталонные пары backend (docs/OPE/BLOCK_CODE_SYNC.md §2):
 * backend/tests/fixtures/blocks/*.json → *.py должны совпадать побайтно.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { blocksToPython, formatNumber, pyFloatRepr, pyStrLiteral, docstringLiteral, commentLine, type BlockJson, type WorkspaceJson } from './generator';

const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../backend/tests/fixtures/blocks');
const PAIRS = readdirSync(FIXTURES).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();

function load(stem: string): { ws: WorkspaceJson; py: string } {
  return {
    ws: JSON.parse(readFileSync(path.join(FIXTURES, `${stem}.json`), 'utf8')) as WorkspaceJson,
    py: readFileSync(path.join(FIXTURES, `${stem}.py`), 'utf8'),
  };
}

const ws = (...tops: object[]): WorkspaceJson => ({ blocks: { languageVersion: 0, blocks: tops as BlockJson[] }, variables: [{ name: 'x', id: 'v-x' }] });
const num = (v: unknown, id = 'n') => ({ type: 'math_number', id, fields: { NUM: v } });
const arith = (op: string, a: object, b: object, id = 'op') => ({ type: 'math_arithmetic', id, fields: { OP: op }, inputs: { A: { block: a }, B: { block: b } } });
const setX = (block: object) => ({ type: 'variables_set', id: 's0', fields: { VAR: { id: 'v-x' } }, inputs: { VALUE: { block } } });

describe('генератор блоки → Python: эталонные пары backend', () => {
  it('найдено не меньше 12 эталонных пар', () => {
    expect(PAIRS.length).toBeGreaterThanOrEqual(12);
  });

  it.each(PAIRS)('%s.json → %s.py побайтно', (stem) => {
    const { ws: w, py } = load(stem);
    const r = blocksToPython(w);
    expect(r.code).toBe(py);
    expect(r.warnings).toEqual([]);
  });

  it('карта строк: calc_evaluator — b-11-8-0 (left = …) на строке 11', () => {
    const { ws: w, py } = load('calc_evaluator');
    const r = blocksToPython(w);
    const e = r.source_map.find((s) => s.block_id === 'b-11-8-0');
    expect(e).toEqual({ block_id: 'b-11-8-0', line: 11, end_line: 11 });
    expect(py.split('\n')[10].trim()).toBe('left = self.evaluate(node.left)');
  });

  it('карта строк: инструкции покрывают тело (вложенность), выражения — свою строку', () => {
    const { ws: w } = load('calc_evaluator');
    const r = blocksToPython(w);
    const cls = r.source_map.find((s) => s.block_id === 'b-7-0-0');
    const method = r.source_map.find((s) => s.block_id === 'b-8-4-0');
    expect(cls).toBeDefined();
    expect(method).toBeDefined();
    expect(cls!.line).toBeLessThanOrEqual(method!.line);
    expect(cls!.end_line).toBeGreaterThanOrEqual(method!.end_line);
    for (const e of r.source_map) expect(e.end_line).toBeGreaterThanOrEqual(e.line);
  });

  it('requires: import math/httpx/os вставляются после docstring модуля', () => {
    const { ws: w } = load('generator_only');
    const r = blocksToPython(w);
    expect(r.requires).toEqual(['httpx', 'math', 'os']);
    expect(r.code.split('\n').slice(2, 5)).toEqual(['import httpx', 'import math', 'import os']);
  });
});

describe('генератор: правила оформления', () => {
  it('скобки по приоритетам Python', () => {
    const cases: [object, string][] = [
      [arith('MULTIPLY', arith('ADD', num(1), num(2)), num(3)), '(1 + 2) * 3'],
      [arith('MINUS', num(1), arith('MINUS', num(2), num(3))), '1 - (2 - 3)'],
      [arith('MINUS', arith('MINUS', num(1), num(2)), num(3)), '1 - 2 - 3'],
      [arith('POWER', arith('POWER', num(2), num(3)), num(2)), '(2 ** 3) ** 2'],
      [arith('POWER', num(2), arith('POWER', num(3), num(2))), '2 ** 3 ** 2'],
      [{ type: 'math_single', id: 's', fields: { OP: 'NEG' }, inputs: { NUM: { block: arith('ADD', num(1), num(2)) } } }, '-(1 + 2)'],
      [arith('POWER', num(-2), num(2)), '(-2) ** 2'],
    ];
    for (const [block, expected] of cases) expect(blocksToPython(ws(setX(block))).code).toBe(`x = ${expected}\n`);
  });

  it('строковые литералы и docstring', () => {
    expect(pyStrLiteral('abc')).toBe('"abc"');
    expect(pyStrLiteral('say "hi"')).toBe(`'say "hi"'`);
    expect(pyStrLiteral(`it's "x"`)).toBe(`"it's \\"x\\""`);
    expect(pyStrLiteral('a\nb\t\x01')).toBe('"a\\nb\\t\\x01"');
    expect(pyStrLiteral('​')).toBe('"\\u200b"');
    expect(docstringLiteral('многострочный\nтекст')).toBe('"""многострочный\nтекст"""');
    expect(docstringLiteral('ends with "')).toBe(`'ends with "'`);
  });

  it('числа: целые без .0, дробные — repr Python', () => {
    expect(formatNumber(3)).toBe('3');
    expect(formatNumber(3.0)).toBe('3');
    expect(formatNumber(0.1)).toBe('0.1');
    expect(formatNumber('2.50')).toBe('2.5');
    expect(pyFloatRepr(1e-5)).toBe('1e-05');
    expect(pyFloatRepr(0.0001)).toBe('0.0001');
    expect(pyFloatRepr(1.5e300)).toBe('1.5e+300');
    expect(pyFloatRepr(123.456)).toBe('123.456');
    expect(formatNumber(Number.NaN)).toBe('float("nan")');
  });

  it('комментарии: # текст, но #! и #: без пробела', () => {
    expect(commentLine('hello')).toBe('# hello');
    expect(commentLine('!/usr/bin/env python')).toBe('#!/usr/bin/env python');
    expect(commentLine('')).toBe('#');
  });

  it('пустое тело — pass; пустой вход — подстановка и предупреждение', () => {
    const r = blocksToPython(ws({ type: 'controls_whileUntil', id: 'w', fields: { MODE: 'WHILE' } }));
    expect(r.code).toBe('while False:\n    pass\n');
    expect(r.warnings.map((w) => w.code)).toEqual(['empty_input']);
  });

  it('пустое рабочее пространство даёт пустой код', () => {
    expect(blocksToPython(null).code).toBe('');
    expect(blocksToPython({ blocks: { languageVersion: 0, blocks: [] } }).code).toBe('');
  });
});
