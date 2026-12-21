import { describe, expect, it } from 'vitest';
import { renameInPython } from './renameInRaw';

describe('renameInPython (дефект U1: переименование переменной в код-блоках)', () => {
  it('переименовывает имена в выражениях и присваиваниях', () => {
    const r = renameInPython('a = b = 5\nprint(a + 1)', 'a', 'x');
    expect(r.code).toBe('x = b = 5\nprint(x + 1)');
    expect(r.count).toBe(2);
  });

  it('не трогает части других имён, атрибуты, строки и комментарии', () => {
    const src = "ab = a.a + a  # a\ns = 'a' + \"a\" + '''a\na''' + r'a' + f'{a}'";
    expect(renameInPython(src, 'a', 'z').code).toBe("ab = z.a + z  # a\ns = 'a' + \"a\" + '''a\na''' + r'a' + f'{a}'");
  });

  it('не трогает имена ключевых аргументов, но меняет значения и сравнения', () => {
    expect(renameInPython('f(a=a, b=a == 1)', 'a', 'n').code).toBe('f(a=n, b=n == 1)');
    expect(renameInPython('if a == 2:\n    a = 3', 'a', 'n').code).toBe('if n == 2:\n    n = 3');
  });

  it('ничего не делает для некорректного нового имени или совпадающих имён', () => {
    expect(renameInPython('a = 1', 'a', '1x').count).toBe(0);
    expect(renameInPython('a = 1', 'a', 'a').count).toBe(0);
  });

  it('экранированные кавычки внутри строк не ломают разбор', () => {
    expect(renameInPython("s = 'it\\'s a'\nt = a", 'a', 'q').code).toBe("s = 'it\\'s a'\nt = q");
  });
});
