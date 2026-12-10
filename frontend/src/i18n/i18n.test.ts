/** BC-TC-070: локализация RU/EN — паритет ключей, покрытие ключей из кода, переключение на лету. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from '@testing-library/react';
import { ru, type Dict } from './ru';
import { en } from './en';
import { i18n } from './index';
import { useUiStore } from '../state/ui';

const PLURAL = /_(zero|one|two|few|many|other)$/;

function flatten(d: Dict, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(d)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') out.set(key, v);
    else for (const [kk, vv] of flatten(v, key)) out.set(kk, vv);
  }
  return out;
}

/** Ключи без суффиксов множественного числа. */
function baseKeys(d: Dict): Set<string> {
  return new Set([...flatten(d).keys()].map((k) => k.replace(PLURAL, '')));
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) sourceFiles(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) && !p.includes(`${path.sep}i18n${path.sep}`)) out.push(p);
  }
  return out;
}

describe('i18n (BC-TC-070)', () => {
  afterEach(() => {
    act(() => useUiStore.getState().setLanguage('ru'));
  });

  it('словари RU и EN содержат одинаковые ключи', () => {
    const r = baseKeys(ru);
    const e = baseKeys(en);
    expect([...r].filter((k) => !e.has(k))).toEqual([]);
    expect([...e].filter((k) => !r.has(k))).toEqual([]);
  });

  it('нет пустых строк, плейсхолдеры совпадают', () => {
    const fr = flatten(ru);
    const fe = flatten(en);
    for (const [k, v] of fr) expect(v.trim(), k).not.toBe('');
    const vars = (s: string) => [...s.matchAll(/{{(\w+)}}/g)].map((m) => m[1]).sort().join(',');
    for (const [k, v] of fe) {
      const ruValue = fr.get(k) ?? fr.get(k.replace(PLURAL, '_other'));
      if (ruValue !== undefined) expect(vars(v), k).toBe(vars(ruValue));
    }
  });

  it('каждый статический ключ из кода есть в словаре', () => {
    const keys = baseKeys(ru);
    const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const re = /\bt\(\s*'([a-z][a-zA-Z0-9_]*\.[a-zA-Z0-9_.]+)'|(?:labelKey|titleKey): '([a-z][a-zA-Z0-9_]*\.[a-zA-Z0-9_.]+)'|title: '([a-z]+\.[a-zA-Z0-9_.]+)', titleKey: true/g;
    const missing: string[] = [];
    let checked = 0;
    for (const f of sourceFiles(src)) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(re)) {
        const key = m[1] ?? m[2] ?? m[3];
        if (!key) continue;
        checked++;
        if (!keys.has(key)) missing.push(`${path.relative(src, f)}: ${key}`);
      }
    }
    expect(checked).toBeGreaterThan(300);
    expect(missing).toEqual([]);
  });

  it('язык переключается на лету из UI-стора, множественное число работает', () => {
    expect(i18n.t('hub.actions.new')).toBe('Новый проект');
    expect(i18n.t('hub.templates.files', { count: 5 })).toBe('5 файлов');
    expect(i18n.t('hub.templates.files', { count: 2 })).toBe('2 файла');
    act(() => useUiStore.getState().setLanguage('en'));
    expect(i18n.language).toBe('en');
    expect(i18n.t('hub.actions.new')).toBe('New project');
    expect(i18n.t('hub.templates.files', { count: 1 })).toBe('1 file');
  });
});
