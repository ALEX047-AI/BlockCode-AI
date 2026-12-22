// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { identifiersIn, renameInCode } from './rename';

describe('переименование имени в файле', () => {
  it('Python: целые имена, не в строках и комментариях', () => {
    const r = renameInCode('a = 0\nb = c = a  # a — счётчик\nprint("a", ab, a)\n', 'python', 'a', 'total');
    expect(r.code).toBe('total = 0\nb = c = total  # a — счётчик\nprint("a", ab, total)\n');
    expect(r.count).toBe(3);
  });
  it('JS: комментарии, строки и шаблоны не меняются', () => {
    const r = renameInCode('let n = 1; // n\nconst s = `n=${n}`;\nf(n, "n");\n', 'javascript', 'n', 'count');
    expect(r.code).toBe('let count = 1; // n\nconst s = `n=${n}`;\nf(count, "n");\n');
  });
  it('кириллические имена и список имён блока', () => {
    expect(renameInCode('сумма = 1\nprint(сумма)\n', 'python', 'сумма', 'итог').count).toBe(2);
    expect(identifiersIn('total = price * 2  # x', 'python')).toEqual(['total', 'price']);
  });
});
