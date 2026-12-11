/**
 * SEC-10: открытое перенаправление после входа через управляющие символы в ?next=.
 * Браузер удаляет TAB/CR/LF из URL, поэтому «/\t/evil.example» превращался в «//evil.example».
 */
import { describe, expect, it } from 'vitest';
import { safeNext } from './auth';

describe('safeNext (SEC-10)', () => {
  it.each([
    '/\t/evil.example',
    '/\n/evil.example',
    '/\r/evil.example',
    '/\u0000/evil.example',
    '/\\evil.example',
    '//evil.example',
    '/%09/evil.example'.replace('%09', '\t'),
    'https://evil.example',
    'javascript:alert(1)',
  ])('отклоняет %j', (value) => {
    expect(safeNext(value)).toBe('/');
  });

  it('сохраняет внутренний путь', () => {
    expect(safeNext('/projects/p1?tab=code#x')).toBe('/projects/p1?tab=code#x');
  });

  it('результат при разборе браузером остаётся на своём источнике', () => {
    for (const v of ['/\t/evil.example', '/ /evil.example', '/projects/a']) {
      const url = new URL(safeNext(v), 'https://ide.example');
      expect(url.origin).toBe('https://ide.example');
    }
  });
});
